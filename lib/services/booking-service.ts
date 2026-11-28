import { addMinutes } from "date-fns";
import { revalidatePath } from "next/cache";
import * as Sentry from "@sentry/nextjs";
import { getStripe } from "@/lib/stripe";
import { sanitizeError } from "@/lib/error-sanitizer";
import {
  requiresOnlinePayment as requiresOnlinePaymentForMode,
  resolvePaymentMode,
} from "@/lib/rules/policies/payment-mode";
import {
  calculateRefundInCents,
  isCancelledByStaff,
  refundableBalanceInCents,
} from "@/lib/rules/policies/refund";
import {
  claimStripeEvent,
  markStripeEventFailed,
  markStripeEventProcessed,
} from "@/lib/services/stripe-event-service";
import { db } from "@/lib/db";
import { getAvailableSlots } from "@/lib/scheduling/availability";
import { requireTenantId, runWithPlatformScope } from "@/lib/tenant-context";
import { getOrganizationById } from "@/lib/services/organization-service";
import { formatDateInTenantTz, overlaps } from "@/lib/dates";
import type { Booking } from "@/generated/prisma/client";
import {
  findOrCreateCustomerForUser,
  findOrCreateGuestCustomer,
} from "@/lib/services/customer-service";
import { getResolvedRules } from "@/lib/services/settings-service";
import { validateCoupon } from "@/lib/services/coupon-service";
import {
  enqueueBookingNotification,
  enqueueBookingReminder,
  removeBookingNotification,
} from "@/lib/notifications";
import { checkCancellation } from "@/lib/rules/policies/cancellation";
import {
  checkReschedule,
  MAX_RESCHEDULES,
  type RescheduleCheck,
} from "@/lib/rules/policies/reschedule";
import { logger } from "@/lib/logger";
import { logAuditEvent } from "@/lib/services/audit-service";
import { assertOwned } from "@/lib/authz";
import { claimRefundApplication } from "@/lib/services/stripe-event-service";
import { notifyMatchingWaitlistEntries } from "@/lib/services/waitlist-service";

export type CreateBookingInput = {
  serviceId: string;
  staffId: string;
  startAt: Date;
  source?: "WEB" | "DASHBOARD" | "WAITLIST";
  couponCode?: string;
} & (
  | {
      customer: {
        name: string;
        email?: string;
        phone?: string;
        locale?: string;
      };
      customerUser?: undefined;
    }
  // Cliente logado na área de conta (app/t/[slug]/account) — identidade vem
  // da sessão (ctx.user, resolvido pelo customerActionClient), nunca de
  // input do cliente, o que descarta o risco de spoofing que
  // findOrCreateGuestCustomer precisa guardar contra no wizard sem login.
  | {
      customerUser: {
        id: string;
        name: string;
        email: string;
        emailVerified: boolean;
      };
      customer?: undefined;
    }
);

const SLOT_TAKEN_MESSAGE = "Este horário não está mais disponível.";

/**
 * Invalidação de cache do dashboard é best-effort: fora do lifecycle de uma
 * request Next real (Server Action/Route Handler) — como nos testes de
 * integração, que chamam createBooking()/confirmBookingFromCheckoutSession()
 * diretamente — revalidatePath lança "static generation store missing".
 * Nunca deixamos isso derrubar a criação/confirmação do booking em si.
 */
function revalidateBookingCaches() {
  try {
    revalidatePath("/dashboard");
    revalidatePath("/dashboard/agenda");
  } catch {
    // sem request store ativo (ex.: chamada direta em teste/script) — ok, ignora.
  }
}

/**
 * O insert perdeu a corrida pelo slot (booking_no_overlap). Nem sempre chega
 * como violação da exclusion constraint: dois inserts concorrentes que se
 * sobrepõem inserem as duas tuplas e cada um espera a transação do outro na
 * checagem da constraint, e o Postgres aborta um com "deadlock detected"
 * (40P01). O insert é uma transação de um comando só (set_config + insert),
 * então o único ciclo possível é esse. Checagem estrutural do código
 * (DriverAdapterError.cause), não instanceof, pelo mesmo motivo de
 * claimStripeEvent.
 */
function isSlotConflictError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (/exclusion constraint/i.test(error.message)) return true;
  const cause = (error as { cause?: { originalCode?: unknown; code?: unknown } }).cause;
  return cause?.originalCode === "40P01" || cause?.code === "40P01";
}

/** Server-only booking boundary used by the public wizard and dashboard. */
export async function createBooking(input: CreateBookingInput) {
  const organizationId = requireTenantId();
  const [service, staff, rules, organization] = await Promise.all([
    db.service.findUnique({ where: { id: input.serviceId } }),
    db.staff.findUnique({ where: { id: input.staffId } }),
    getResolvedRules(),
    getOrganizationById(organizationId),
  ]);
  if (
    !service?.isActive ||
    !staff?.isActive ||
    (staff.locationId !== service.locationId && service.locationId)
  ) {
    throw new Error("Serviço ou profissional indisponível.");
  }
  if (!organization) throw new Error("Organização não encontrada.");
  const link = await db.staffService.findUnique({
    where: { staffId_serviceId: { staffId: staff.id, serviceId: service.id } },
  });
  if (!link) throw new Error("Profissional não executa este serviço.");

  // Data CIVIL no timezone do tenant, não a data em UTC do instante —
  // America/Sao_Paulo (default desde a migração de mercado BR) é UTC-3,
  // então qualquer horário entre 21:00-23:59 local já virou o dia
  // seguinte em UTC. `.toISOString().slice(0, 10)` pegava a data errada
  // nesses casos e getAvailableSlots(dateISO: dia errado) nunca batia
  // com o slot escolhido — toda reserva legítima nesse horário era
  // rejeitada como "indisponível". Achado real via E2E (Sprint 8),
  // reproduzido em tests/integration/booking-flow.test.ts.
  const slots = await getAvailableSlots({
    serviceId: service.id,
    staffId: staff.id,
    dateISO: formatDateInTenantTz(input.startAt, organization.timezone),
  });
  if (
    !slots.some((slot) => slot.startAt.getTime() === input.startAt.getTime())
  ) {
    throw new Error(SLOT_TAKEN_MESSAGE);
  }

  const isDashboardBooking = input.source === "DASHBOARD";
  const paymentMode = resolvePaymentMode(service.paymentMode, rules.paymentMode);
  const requiresOnlinePayment =
    !isDashboardBooking && requiresOnlinePaymentForMode(service.paymentMode, rules.paymentMode);
  const customer = input.customerUser
    ? await findOrCreateCustomerForUser(input.customerUser)
    : await findOrCreateGuestCustomer(input.customer);
  const totalMinutes =
    service.bufferBeforeMinutes +
    service.durationMinutes +
    service.bufferAfterMinutes;
  const priceInCents = service.priceInCents;

  // couponId/discountInCents validados aqui (não no wizard): o preview do
  // cliente (validate-coupon action) é só UX, a autoridade sobre o desconto
  // aplicado de fato é sempre esta revalidação no momento da criação —
  // mesmo padrão de defesa em profundidade da checagem de slot em
  // getAvailableSlots (preview) + exclusion constraint (autoridade).
  let couponId: string | undefined;
  let discountInCents = 0;
  if (input.couponCode) {
    const result = await validateCoupon(
      input.couponCode,
      service.id,
      priceInCents,
    );
    if (!result.valid) throw new Error(result.reason);
    couponId = result.couponId;
    discountInCents = result.discountInCents;
  }
  const finalPriceInCents = priceInCents - discountInCents;
  const chargeAmount =
    paymentMode === "DEPOSIT"
      ? Math.round((finalPriceInCents * (service.depositPercent ?? 0)) / 100)
      : finalPriceInCents;

  let booking;
  try {
    booking = await db.booking.create({
      data: {
        organizationId,
        locationId: staff.locationId,
        staffId: staff.id,
        serviceId: service.id,
        customerId: customer.id,
        startAt: input.startAt,
        endAt: addMinutes(input.startAt, totalMinutes),
        status: requiresOnlinePayment ? "PENDING_PAYMENT" : "CONFIRMED",
        source: input.source ?? "WEB",
        priceInCents,
        currency: service.currency,
        paymentMode,
        couponId,
        discountInCents,
        paymentStatus: requiresOnlinePayment ? "PENDING" : "NONE",
        paymentReceivedInCents: 0,
        onlinePaymentAmountInCents: requiresOnlinePayment ? chargeAmount : 0,
        expiresAt: requiresOnlinePayment ? addMinutes(new Date(), 30) : null,
        notes:
          chargeAmount === priceInCents
            ? null
            : `online_amount=${chargeAmount}`,
      },
    });
  } catch (error) {
    // A pré-checagem via getAvailableSlots não é atômica com o insert — se
    // duas requisições passarem por ela para o mesmo slot, a constraint GIST
    // do banco (booking_no_overlap) rejeita a segunda. Sem este catch, a
    // mensagem crua do Postgres vazaria pro cliente final.
    if (isSlotConflictError(error)) {
      throw new Error(SLOT_TAKEN_MESSAGE);
    }
    throw error;
  }
  if (!requiresOnlinePayment) {
    await enqueueBookingNotification({
      bookingId: booking.id,
      type: "confirmation",
    });
    await enqueueBookingReminder(booking);
  }
  logger({ organizationId, bookingId: booking.id }).info(
    { status: booking.status },
    "booking.created",
  );
  await logAuditEvent({
    entity: "Booking",
    action: "BOOKING_CREATED",
    entityId: booking.id,
  });
  revalidateBookingCaches();
  return booking;
}

/** Aplica a política de cancelamento (lib/rules/policies/cancellation.ts):
 * rejeita se fora da janela permitida, senão calcula a taxa (se houver) e
 * grava junto com o cancelamento — não é um simples update de status.
 *
 * PRIMITIVA INTERNA — assume que quem chama já autorizou este cancelamento
 * (checagem de posse do cliente, ou RBAC de staff + assertOwnBookingAccess).
 * Não chame direto a partir de uma nova action voltada ao cliente final; use
 * cancelBookingForCustomer, que faz a checagem de posse aqui mesmo. */
export async function cancelBooking(
  id: string,
  cancelledBy?: string,
  cancellationReason?: string,
) {
  const [existing, rules] = await Promise.all([
    db.booking.findUniqueOrThrow({ where: { id } }),
    getResolvedRules(),
  ]);
  // Idempotente: cancelar de novo não reenvia notificação nem reembolsa de novo.
  if (existing.status === "CANCELLED") return existing;
  const now = new Date();
  const check = checkCancellation(existing, rules, now);
  if (!check.allowed) {
    throw new Error(
      "Reserva já iniciada, não pode ser cancelada.",
    );
  }
  // Cancelado pela barbearia: o cliente não deve taxa (e recebe 100% de volta).
  const customer = await db.customer.findUnique({
    where: { id: existing.customerId },
    select: { userId: true },
  });
  const cancelledByStaff = isCancelledByStaff(cancelledBy, customer?.userId);
  // updateMany guardado por status: dois cancelamentos concorrentes, só um
  // vence (count=1) e segue para reembolso/notificação.
  const { count } = await db.booking.updateMany({
    where: { id, status: { not: "CANCELLED" } },
    data: {
      status: "CANCELLED",
      cancelledAt: now,
      cancelledBy,
      cancellationReason,
      cancellationFeeInCents: cancelledByStaff ? 0 : check.feeInCents,
    },
  });
  const booking = await db.booking.findUniqueOrThrow({ where: { id } });
  if (!count) return booking;

  const refundInCents = calculateRefundInCents(booking, {
    cancelledByStaff,
    lateCancellation: check.lateCancellation,
  });
  // Depois do update de status e antes das notificações. requestRefund
  // nunca lança (Stripe ou banco): o cancelamento já está efetivado e
  // notificação, waitlist e BOOKING_CANCELLED precisam rodar.
  if (refundInCents > 0) {
    await requestRefund(booking.id, refundInCents, cancelledBy);
  }

  await enqueueBookingNotification({
    bookingId: booking.id,
    type: "cancellation",
  });
  // Avisa quem está esperando um horário compatível — depois da
  // notificação de cancelamento pro próprio cliente, nunca antes (o
  // cancelamento em si é a prioridade). Falha aqui não deve reverter o
  // cancelamento já efetivado; ver notifyMatchingWaitlistEntries.
  await notifyMatchingWaitlistEntries(booking);
  logger({
    organizationId: booking.organizationId,
    bookingId: booking.id,
  }).info(
    {
      feeInCents: cancelledByStaff ? 0 : check.feeInCents,
      lateCancellation: check.lateCancellation,
      refundInCents,
    },
    "booking.cancelled",
  );
  await logAuditEvent({
    entity: "Booking",
    action: "BOOKING_CANCELLED",
    entityId: booking.id,
    actorId: cancelledBy,
  });
  return booking;
}

/** Único ponto sancionado para um cliente cancelar sua própria reserva — a
 * posse é revalidada aqui (não só na action que chama), pra que um futuro
 * caller não reintroduza IDOR ao pular a pré-checagem. */
export async function cancelBookingForCustomer(
  bookingId: string,
  expectedCustomerId: string,
  cancelledByUserId?: string,
) {
  const booking = await db.booking.findUnique({ where: { id: bookingId } });
  assertOwned(booking, "customerId", expectedCustomerId, "Reserva não encontrada.");
  return cancelBooking(bookingId, cancelledByUserId);
}

/** Erro de negócio da remarcação, com mensagem segura para exibir. */
export class BookingRescheduleError extends Error {}

const RESCHEDULE_NOT_FOUND = "Reserva não encontrada.";
const RESCHEDULE_DENIED: Record<Extract<RescheduleCheck, { allowed: false }>["reason"], string> = {
  invalid_status: "Esta reserva não pode mais ser remarcada.",
  already_started: "Reserva já iniciada, não pode ser remarcada.",
  limit_reached: `Você atingiu o limite de ${MAX_RESCHEDULES} remarcações para esta reserva.`,
  outside_window:
    "Fora do prazo para remarcar pela conta. Fale com o estabelecimento.",
};

export type RescheduleBookingInput = {
  bookingId: string;
  newStartAt: Date;
  actor: "customer" | "staff";
  actorUserId: string;
};

/**
 * Remarca a reserva para `newStartAt`, com o mesmo serviço e profissional.
 *
 * PRIMITIVA INTERNA: assume a autorização já feita (posse do cliente via
 * rescheduleBookingForCustomer, ou RBAC de staff + assertOwnBookingAccess).
 *
 * - Política: checkReschedule (cliente só na janela grátis e até
 *   MAX_RESCHEDULES vezes; staff ignora janela e limite).
 * - Slot: getAvailableSlots ignorando a própria reserva (pode ir para um
 *   horário que sobrepõe o antigo). Também cobre passado, lead time e
 *   maxAdvanceDays.
 * - Gravação: updateMany guardado por id + status + startAt + rescheduleCount
 *   lidos. count 0 = outra mudança venceu a corrida (remarcação concorrente,
 *   cancelamento): SLOT_TAKEN_MESSAGE. A exclusion constraint continua sendo
 *   a autoridade contra sobreposição com OUTRA reserva (isSlotConflictError).
 * - originalStartAt é write-once (só na primeira remarcação).
 * - Pagamento fica como está: sem reembolso, sem taxa, sem nova cobrança.
 * - Depois de gravar, nada derruba a remarcação: lembrete, aviso e lista de
 *   espera são best-effort (log + Sentry).
 */
export async function rescheduleBooking(input: RescheduleBookingInput): Promise<Booking> {
  const organizationId = requireTenantId();
  const [existing, rules, organization] = await Promise.all([
    db.booking.findUnique({ where: { id: input.bookingId }, include: { service: true } }),
    getResolvedRules(),
    getOrganizationById(organizationId),
  ]);
  if (!existing || !organization) throw new BookingRescheduleError(RESCHEDULE_NOT_FOUND);

  const now = new Date();
  const check = checkReschedule(existing, rules, now, input.actor);
  if (!check.allowed) throw new BookingRescheduleError(RESCHEDULE_DENIED[check.reason]);
  if (input.newStartAt.getTime() === existing.startAt.getTime()) {
    throw new BookingRescheduleError("Escolha um horário diferente do atual.");
  }

  const slots = await getAvailableSlots({
    serviceId: existing.serviceId,
    staffId: existing.staffId,
    dateISO: formatDateInTenantTz(input.newStartAt, organization.timezone),
    excludeBookingId: existing.id,
    now,
  });
  if (!slots.some((slot) => slot.startAt.getTime() === input.newStartAt.getTime())) {
    throw new BookingRescheduleError(SLOT_TAKEN_MESSAGE);
  }

  // Mesma fórmula de createBooking: o bloco inteiro ocupa buffers + duração.
  const { service } = existing;
  const totalMinutes =
    service.bufferBeforeMinutes + service.durationMinutes + service.bufferAfterMinutes;
  let count: number;
  try {
    ({ count } = await db.booking.updateMany({
      where: {
        id: existing.id,
        status: existing.status,
        startAt: existing.startAt,
        rescheduleCount: existing.rescheduleCount,
      },
      data: {
        startAt: input.newStartAt,
        endAt: addMinutes(input.newStartAt, totalMinutes),
        rescheduleCount: { increment: 1 },
        ...(existing.originalStartAt ? {} : { originalStartAt: existing.startAt }),
      },
    }));
  } catch (error) {
    if (isSlotConflictError(error)) throw new BookingRescheduleError(SLOT_TAKEN_MESSAGE);
    throw error;
  }
  if (!count) throw new BookingRescheduleError(SLOT_TAKEN_MESSAGE);

  const booking = await db.booking.findUniqueOrThrow({ where: { id: existing.id } });
  const log = logger({ organizationId, bookingId: booking.id });
  const sideEffect = async (step: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (error) {
      const sanitized = sanitizeError(toError(error));
      log.error({ err: sanitized, step }, "booking.reschedule_side_effect_failed");
      Sentry.captureException(sanitized, {
        tags: { area: "booking.reschedule", step },
        extra: { bookingId: booking.id, organizationId },
      });
    }
  };

  // O lembrete antigo sai da fila; se não sair (job já em execução, Redis),
  // o worker o descarta porque o startAt do job não bate mais.
  await sideEffect("remove_old_reminder", () =>
    removeBookingNotification({
      bookingId: booking.id,
      type: "reminder",
      revision: existing.rescheduleCount,
    }),
  );
  await sideEffect("enqueue_reminder", () => enqueueBookingReminder(booking));
  await sideEffect("enqueue_rescheduled", () =>
    enqueueBookingNotification({
      bookingId: booking.id,
      type: "rescheduled",
      startAt: booking.startAt.toISOString(),
      revision: booking.rescheduleCount,
    }),
  );
  // Só oferece o horário antigo se ele ficou livre de fato: se o novo
  // sobrepõe o antigo (10:00 -> 10:15), sobra menos que um slot inteiro.
  if (!overlaps(existing.startAt, existing.endAt, booking.startAt, booking.endAt)) {
    await sideEffect("notify_waitlist", () =>
      notifyMatchingWaitlistEntries({
        id: existing.id,
        serviceId: existing.serviceId,
        staffId: existing.staffId,
        startAt: existing.startAt,
        endAt: existing.endAt,
      }),
    );
  }

  log.info({ actor: input.actor, rescheduleCount: booking.rescheduleCount }, "booking.rescheduled");
  await logAuditEvent({
    entity: "Booking",
    action: "BOOKING_RESCHEDULED",
    entityId: booking.id,
    actorId: input.actorUserId,
    organizationId,
    metadata: { from: existing.startAt.toISOString(), to: booking.startAt.toISOString() },
  });
  revalidateBookingCaches();
  return booking;
}

/** Único ponto sancionado para um cliente remarcar a própria reserva: a posse
 * é revalidada aqui, com o `db` do tenant (reserva de outra org vira null). */
export async function rescheduleBookingForCustomer(
  bookingId: string,
  expectedCustomerId: string,
  newStartAt: Date,
  actorUserId: string,
): Promise<Booking> {
  const booking = await db.booking.findUnique({
    where: { id: bookingId },
    select: { customerId: true },
  });
  assertOwned(booking, "customerId", expectedCustomerId, RESCHEDULE_NOT_FOUND, BookingRescheduleError);
  return rescheduleBooking({ bookingId, newStartAt, actor: "customer", actorUserId });
}

/** Erro de negócio do reembolso, com mensagem segura para exibir. */
export class BookingRefundError extends Error {}

type RefundOutcome = "refunded" | "duplicate" | "skipped" | "failed";

/**
 * Pede o reembolso ao Stripe (conta conectada da própria org) e registra a
 * trilha de auditoria. NÃO grava refundedAmountInCents/paymentStatus: o
 * webhook Connect (applyRefundToBooking) continua sendo o único escritor,
 * evitando contagem dupla.
 *
 * Idempotência em duas camadas, ambas com a chave
 * `refund-booking-<bookingId>-<amount>`:
 * - Stripe idempotencyKey: com uma chave só por booking, um segundo
 *   reembolso de valor DIFERENTE (ex.: saldo depois de um parcial manual)
 *   seria respondido com o replay do primeiro (ou erro de parâmetros
 *   divergentes). Como amount = pago - já reembolsado e o pago é fixo, o
 *   par (booking, amount) identifica um único estado de saldo.
 * - claim local na tabela StripeEvent (`refund-request:<chave>`): o
 *   webhook pode demorar, então o saldo lido do banco ainda é o antigo; sem
 *   o claim, um segundo clique chamaria o Stripe de novo (a chave do
 *   Stripe expira em 24h). Falha libera o claim (FAILED) para nova
 *   tentativa; claim PROCESSING abandonado é retomável após 5min.
 *
 * O valor é sempre revalidado contra o saldo do banco (escopado por
 * tenant): nunca acima do saldo, nunca vindo de input do cliente.
 */
async function requestRefund(
  bookingId: string,
  amountInCents: number,
  actorId?: string,
): Promise<RefundOutcome> {
  const ctx: RefundContext = {
    organizationId: requireTenantId(),
    bookingId,
    amountInCents,
    actorId,
  };
  // Nunca lança: qualquer erro fora da chamada ao Stripe (leitura da org,
  // claim, banco) também vira REFUND_FAILED + Sentry, pra que o
  // cancelamento siga com notificação, waitlist e BOOKING_CANCELLED.
  try {
    return await requestRefundUnguarded(ctx);
  } catch (error) {
    return reportRefundFailure(ctx, error, "internal_error");
  }
}

type RefundContext = {
  organizationId: string;
  bookingId: string;
  amountInCents: number;
  actorId?: string;
};

async function requestRefundUnguarded(ctx: RefundContext): Promise<RefundOutcome> {
  const { organizationId, amountInCents } = ctx;
  const log = logger({ organizationId, bookingId: ctx.bookingId });
  const booking = await db.booking.findUnique({ where: { id: ctx.bookingId } });
  if (!booking) return "skipped";
  const balance = refundableBalanceInCents(booking);
  if (
    !Number.isInteger(amountInCents) ||
    amountInCents <= 0 ||
    amountInCents > balance ||
    !booking.stripePaymentIntentId
  ) {
    log.warn({ amountInCents, balance }, "booking.refund_skipped");
    return "skipped";
  }

  const organization = await getOrganizationById(organizationId);
  const stripeAccount = organization?.stripeConnectAccountId;
  if (!stripeAccount) {
    return reportRefundFailure(
      ctx,
      new Error("Organização sem conta Stripe Connect."),
      "no_connect_account",
    );
  }
  const idempotencyKey = `refund-booking-${booking.id}-${amountInCents}`;
  const claimId = `refund-request:${idempotencyKey}`;
  const claim = await claimStripeEvent({
    id: claimId,
    type: "refund.requested",
    accountId: stripeAccount,
  });
  if (claim !== "claimed") {
    log.info({ amountInCents, claim }, "booking.refund_duplicate_skipped");
    return "duplicate";
  }

  let refund: { id: string; status: string | null };
  try {
    refund = await getStripe().refunds.create(
      { payment_intent: booking.stripePaymentIntentId, amount: amountInCents },
      { stripeAccount, idempotencyKey },
    );
  } catch (error) {
    await bestEffort(ctx, "mark_claim_failed", () =>
      markStripeEventFailed(claimId, sanitizeError(toError(error))),
    );
    const code = (error as { code?: string } | null)?.code;
    return reportRefundFailure(ctx, error, code ? `stripe_${code}` : "stripe_error");
  }

  // O dinheiro já saiu: daqui pra frente nada pode virar REFUND_FAILED nem
  // lançar. Cada passo de bookkeeping é isolado. Se marcar o claim falhar,
  // ele fica PROCESSING e é retomável após 5min com a MESMA chave do
  // Stripe (replay, sem segundo reembolso dentro de 24h).
  log.info({ amountInCents, refundStatus: refund.status }, "booking.refund_requested");
  await bestEffort(ctx, "audit_refund_requested", () =>
    logAuditEvent({
      entity: "Booking",
      action: "REFUND_REQUESTED",
      entityId: booking.id,
      actorId: ctx.actorId,
      organizationId,
      metadata: { amountInCents, refundId: refund.id, refundStatus: refund.status },
    }),
  );
  await bestEffort(ctx, "mark_claim_processed", () => markStripeEventProcessed(claimId));
  return "refunded";
}

function captureRefundError(ctx: RefundContext, error: unknown, reason: string) {
  const sanitized = sanitizeError(toError(error));
  logger({ organizationId: ctx.organizationId, bookingId: ctx.bookingId }).error(
    { err: sanitized, reason },
    "booking.refund_failed",
  );
  Sentry.captureException(sanitized, {
    tags: { area: "booking.refund", reason },
    extra: { bookingId: ctx.bookingId, organizationId: ctx.organizationId },
  });
}

/** Loga + Sentry + audit REFUND_FAILED (o próprio audit é best-effort). */
async function reportRefundFailure(
  ctx: RefundContext,
  error: unknown,
  reason: string,
): Promise<"failed"> {
  captureRefundError(ctx, error, reason);
  try {
    await logAuditEvent({
      entity: "Booking",
      action: "REFUND_FAILED",
      entityId: ctx.bookingId,
      actorId: ctx.actorId,
      organizationId: ctx.organizationId,
      metadata: { amountInCents: ctx.amountInCents, reason },
    });
  } catch (auditError) {
    logger({ organizationId: ctx.organizationId, bookingId: ctx.bookingId }).error(
      { err: sanitizeError(toError(auditError)) },
      "booking.refund_failed_audit_error",
    );
  }
  return "failed";
}

/** Passo de bookkeeping que não pode derrubar o fluxo: falha vira log + Sentry. */
async function bestEffort(ctx: RefundContext, step: string, fn: () => Promise<unknown>) {
  try {
    await fn();
  } catch (error) {
    captureRefundError(ctx, error, step);
  }
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

/**
 * Reembolsa `amountInCents` do pagamento online da reserva (tenant atual).
 * Nunca lança (nem por falha do Stripe, nem por erro de banco no passo de
 * reembolso): registra REFUND_FAILED + Sentry e
 * devolve `{ refunded: false }`. Valor fora do saldo reembolsável, reserva
 * de outro tenant ou pedido duplicado também devolvem `{ refunded: false }`
 * sem chamar o Stripe.
 */
export async function refundBookingPayment(
  bookingId: string,
  amountInCents: number,
  actorId?: string,
): Promise<{ refunded: boolean }> {
  const outcome = await requestRefund(bookingId, amountInCents, actorId);
  return { refunded: outcome === "refunded" };
}

const SETTLE_NOT_FOUND = "Reserva não encontrada.";
const SETTLEABLE_PAYMENT_STATUSES = new Set(["PAID", "PARTIALLY_REFUNDED", "REFUNDED"]);

/**
 * Decisão do dono sobre o sinal retido num cancelamento TARDIO feito pelo
 * CLIENTE (o único caso em que cancelBooking não reembolsa sozinho).
 * "keep" só registra DEPOSIT_RETAINED; "refund" devolve o saldo
 * reembolsável, recalculado do banco. Pode ser chamado de novo (mudar de
 * ideia de "keep" para "refund"); um "refund" repetido não duplica.
 *
 * Qualquer reserva fora desse caso responde "Reserva não encontrada." (não
 * confirma a existência nem o estado de reserva alheia). Autorização de
 * staff (RBAC + próprio profissional) fica na action.
 */
export async function settleLateCancelledDeposit(
  bookingId: string,
  decision: "refund" | "keep",
  actorId?: string,
): Promise<{ refundedInCents: number }> {
  const organizationId = requireTenantId();
  const booking = await db.booking.findUnique({ where: { id: bookingId } });
  if (
    !booking ||
    booking.status !== "CANCELLED" ||
    !booking.cancelledAt ||
    booking.onlinePaymentAmountInCents <= 0 ||
    !SETTLEABLE_PAYMENT_STATUSES.has(booking.paymentStatus)
  ) {
    throw new BookingRefundError(SETTLE_NOT_FOUND);
  }
  const [customer, rules] = await Promise.all([
    db.customer.findUnique({ where: { id: booking.customerId }, select: { userId: true } }),
    getResolvedRules(),
  ]);
  if (isCancelledByStaff(booking.cancelledBy, customer?.userId)) {
    throw new BookingRefundError(SETTLE_NOT_FOUND);
  }
  // Tardio = no momento do cancelamento (cancelledAt), com as regras atuais.
  const check = checkCancellation(booking, rules, booking.cancelledAt);
  if (!check.allowed || !check.lateCancellation) {
    throw new BookingRefundError(SETTLE_NOT_FOUND);
  }

  const balance = refundableBalanceInCents(booking);
  if (decision === "keep") {
    if (balance > 0) {
      await logAuditEvent({
        entity: "Booking",
        action: "DEPOSIT_RETAINED",
        entityId: booking.id,
        actorId,
        organizationId,
        metadata: { retainedInCents: balance },
      });
    }
    return { refundedInCents: 0 };
  }

  if (balance <= 0) return { refundedInCents: 0 };
  const outcome = await requestRefund(booking.id, balance, actorId);
  if (outcome === "failed") {
    throw new BookingRefundError(
      "Não foi possível reembolsar agora. Tente novamente em instantes.",
    );
  }
  return { refundedInCents: outcome === "refunded" ? balance : 0 };
}

export function listBookings(range?: { from: Date; to: Date }) {
  return db.booking.findMany({
    where: range ? { startAt: { gte: range.from, lt: range.to } } : undefined,
    include: { service: true, customer: true, staff: true },
    orderBy: { startAt: "asc" },
  });
}

/** Reservas do cliente logado na área de conta — sempre filtradas pelo
 * customerId já resolvido da sessão (ver customerActionClient), nunca por
 * um id vindo do cliente. */
export function listBookingsForCustomer(customerId: string) {
  return db.booking.findMany({
    where: { customerId },
    include: { service: true, staff: true },
    orderBy: { startAt: "desc" },
  });
}

/**
 * Chamado pelo webhook Connect (sem contexto de tenant — a organização só é
 * conhecida via o próprio booking). `updateMany` guardado por
 * status=PENDING_PAYMENT defende contra replay/race do webhook.
 */
export async function confirmBookingFromCheckoutSession(input: {
  bookingId: string;
  sessionId: string;
  paymentIntentId: string | null;
}) {
  return runWithPlatformScope(async () => {
    const result = await db.booking.updateMany({
      where: {
        id: input.bookingId,
        stripeCheckoutSessionId: input.sessionId,
        status: "PENDING_PAYMENT",
      },
      data: {
        status: "CONFIRMED",
        paymentStatus: "PAID",
        paidAt: new Date(),
        stripePaymentIntentId: input.paymentIntentId,
        expiresAt: null,
      },
    });
    if (!result.count) return null;
    const booking = await db.booking.findUnique({
      where: { id: input.bookingId },
    });
    if (booking) {
      await db.booking.update({
        where: { id: booking.id },
        data: { paymentReceivedInCents: booking.onlinePaymentAmountInCents },
      });
    }
    if (booking) {
      logger({
        organizationId: booking.organizationId,
        bookingId: booking.id,
      }).info({}, "booking.confirmed");
      await logAuditEvent({
        entity: "Booking",
        action: "PAYMENT_CAPTURED",
        entityId: booking.id,
        organizationId: booking.organizationId,
      });
      revalidateBookingCaches();
    }
    return booking;
  });
}

/**
 * Cancela um booking PENDING_PAYMENT ainda pendente para o mesmo checkout
 * session — usado por checkout.session.expired/async_payment_failed.
 */
export async function cancelPendingBookingByCheckoutSession(sessionId: string) {
  return runWithPlatformScope(async () => {
    const result = await db.booking.updateMany({
      where: { stripeCheckoutSessionId: sessionId, status: "PENDING_PAYMENT" },
      data: { status: "CANCELLED", cancelledAt: new Date() },
    });
    if (!result.count) return null;
    return db.booking.findFirst({
      where: { stripeCheckoutSessionId: sessionId },
    });
  });
}

/** Varredura de holds expirados — chamada pelo job repetível do worker. */
export async function expireStaleHolds(now = new Date()) {
  return runWithPlatformScope(async () => {
    const stale = await db.booking.findMany({
      where: { status: "PENDING_PAYMENT", expiresAt: { lt: now } },
      select: { id: true },
    });
    if (!stale.length) return [];
    await db.booking.updateMany({
      where: { id: { in: stale.map((b) => b.id) } },
      data: { status: "CANCELLED", cancelledAt: now },
    });
    for (const b of stale) {
      logger({ bookingId: b.id }).info({}, "booking.expired");
    }
    return stale.map((b) => b.id);
  });
}

/** Customer overview stats: total bookings, completed count, total spent, and next 5 upcoming. */
export async function getCustomerOverviewStats(customerId: string) {
  const now = new Date();
  const bookings = await db.booking.findMany({
    where: { customerId },
    include: { service: true },
    orderBy: { startAt: "desc" },
  });

  const totalBookings = bookings.filter((b) => b.status !== "CANCELLED").length;
  const completedCount = bookings.filter(
    (b) => b.status === "COMPLETED",
  ).length;
  const totalSpentInCents = bookings.reduce((sum, b) => {
    if (b.status === "CANCELLED") return sum;
    return sum + (b.paymentReceivedInCents - b.refundedAmountInCents);
  }, 0);

  const upcomingBookings = bookings
    .filter((b) => b.status !== "CANCELLED" && b.startAt >= now)
    .sort((a, b) => a.startAt.getTime() - b.startAt.getTime())
    .slice(0, 5);

  return {
    totalBookings,
    completedCount,
    totalSpentInCents,
    upcomingBookings,
  };
}

/** Aplica um refund (parcial ou total) via payment intent — webhook Connect. */
/**
 * refund.amount (Stripe) é o valor de UM Refund object, nunca cumulativo
 * por charge/payment_intent — uma reserva pode receber mais de um
 * reembolso parcial ao longo do tempo (Dashboard, manual). SOMA no total
 * já registrado em vez de sobrescrever, e só conta reembolsos com
 * status "succeeded" (pending/failed/canceled ainda não são dinheiro que
 * voltou de verdade pro cliente). claimRefundApplication garante que o
 * MESMO refund.id nunca é somado duas vezes, mesmo que
 * charge.refund.updated dispare de novo pra ele (event.id novo a cada
 * disparo, então o dedup de nível de evento em claimStripeEvent não
 * cobre este caso). O clamp final é defensivo — Stripe já impede
 * reembolsar mais do que foi cobrado do lado dele.
 */
export async function applyRefundToBooking(
  paymentIntentId: string,
  refund: { id: string; status: string; amountInCents: number },
) {
  if (refund.status !== "succeeded") return null;
  return runWithPlatformScope(async () => {
    const booking = await db.booking.findFirst({
      where: { stripePaymentIntentId: paymentIntentId },
    });
    if (!booking) return null;

    const isNewRefund = await claimRefundApplication(refund.id);
    if (!isNewRefund) return booking;

    // Compara contra o que foi de fato cobrado (onlinePaymentAmountInCents),
    // não booking.priceInCents (preço cheio do serviço) — com deposit mode
    // ou cupom aplicado, o valor cobrado é menor que o preço, e comparar
    // contra o preço cheio classificava um reembolso 100% do cobrado como
    // PARTIALLY_REFUNDED por engano.
    const chargeAmount = booking.onlinePaymentAmountInCents;
    const refundedAmountInCents = Math.min(
      booking.refundedAmountInCents + refund.amountInCents,
      chargeAmount,
    );
    const paymentStatus =
      refundedAmountInCents >= chargeAmount ? "REFUNDED" : "PARTIALLY_REFUNDED";
    const updated = await db.booking.update({
      where: { id: booking.id },
      data: { paymentStatus, refundedAmountInCents },
    });
    await logAuditEvent({
      entity: "Booking",
      action: "PAYMENT_REFUNDED",
      entityId: booking.id,
      organizationId: booking.organizationId,
      metadata: { refundId: refund.id, amountRefundedInCents: refund.amountInCents, totalRefundedInCents: refundedAmountInCents },
    });
    return updated;
  });
}

/** Usado pelo worker de notificações — roda fora de contexto de tenant. */
export function getBookingForNotification(id: string) {
  return runWithPlatformScope(() =>
    db.booking.findUnique({
      where: { id },
      include: { customer: true, service: true, organization: true },
    }),
  );
}
