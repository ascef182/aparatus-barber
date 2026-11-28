import { addMinutes } from "date-fns";
import * as Sentry from "@sentry/nextjs";
import { getStripe } from "@/lib/stripe";
import { sanitizeError } from "@/lib/error-sanitizer";
import type { BookingStatus } from "@/generated/prisma/client";
import {
  requiresOnlinePayment as requiresOnlinePaymentForMode,
  resolvePaymentMode,
} from "@/lib/rules/policies/payment-mode";
import { calculateRefundInCents, isCancelledByStaff } from "@/lib/rules/policies/refund";
import { db } from "@/lib/db";
import { getAvailableSlots } from "@/lib/scheduling/availability";
import { requireTenantId, runWithPlatformScope } from "@/lib/tenant-context";
import { getOrganizationById } from "@/lib/services/organization-service";
import { formatDateInTenantTz } from "@/lib/dates";
import {
  findOrCreateCustomerForUser,
  findOrCreateGuestCustomer,
} from "@/lib/services/customer-service";
import { getResolvedRules } from "@/lib/services/settings-service";
import { validateCoupon } from "@/lib/services/coupon-service";
import {
  enqueueBookingNotification,
  enqueueBookingReminder,
} from "@/lib/notifications";
import { checkCancellation } from "@/lib/rules/policies/cancellation";
import { logger } from "@/lib/logger";
import { logAuditEvent } from "@/lib/services/audit-service";
import { assertOwned } from "@/lib/authz";
import { claimRefundApplication } from "@/lib/services/stripe-event-service";
import { notifyMatchingWaitlistEntries } from "@/lib/services/waitlist-service";
import {
  BookingCancelError,
  isSlotConflictError,
  revalidateBookingCaches,
  SLOT_TAKEN_MESSAGE,
  toError,
} from "@/lib/services/booking-errors";
import { requestRefund } from "@/lib/services/booking-refund-service";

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

const CANCELLABLE_STATUSES: ReadonlySet<BookingStatus> = new Set([
  "PENDING_PAYMENT",
  "PENDING",
  "CONFIRMED",
]);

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
  // Allow-list: COMPLETED/NO_SHOW nunca voltam a ser canceladas (nem
  // reembolsadas), mesmo com startAt no futuro e chamada direta à action.
  if (!CANCELLABLE_STATUSES.has(existing.status)) {
    throw new BookingCancelError("Esta reserva não pode mais ser cancelada.");
  }
  const now = new Date();
  const check = checkCancellation(existing, rules, now);
  if (!check.allowed) {
    throw new BookingCancelError("Reserva já iniciada, não pode ser cancelada.");
  }
  // Cancelado pela barbearia: o cliente não deve taxa (e recebe 100% de volta).
  const customer = await db.customer.findUnique({
    where: { id: existing.customerId },
    select: { userId: true },
  });
  const cancelledByStaff = isCancelledByStaff(cancelledBy, customer?.userId);
  // updateMany guardado pelo status lido: dois cancelamentos concorrentes (ou
  // um COMPLETED no meio), só um vence (count=1) e segue para reembolso.
  const { count } = await db.booking.updateMany({
    where: { id, status: existing.status },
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
  // Hold com Checkout aberto: expira a sessão para o cliente não pagar uma
  // reserva já cancelada. Se o pagamento completar mesmo assim, o webhook
  // reembolsa (refundCheckoutCompletedAfterCancel).
  if (existing.status === "PENDING_PAYMENT" && existing.stripeCheckoutSessionId) {
    await expireCheckoutSessionBestEffort(existing.organizationId, existing.id, existing.stripeCheckoutSessionId);
  }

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

/** Nunca lança: falha vira log + Sentry, o cancelamento já está efetivado. */
async function expireCheckoutSessionBestEffort(organizationId: string, bookingId: string, sessionId: string) {
  try {
    const organization = await getOrganizationById(organizationId);
    const stripeAccount = organization?.stripeConnectAccountId;
    if (!stripeAccount) return;
    await getStripe().checkout.sessions.expire(sessionId, {}, { stripeAccount });
  } catch (error) {
    const sanitized = sanitizeError(toError(error));
    logger({ organizationId, bookingId }).warn({ err: sanitized }, "booking.checkout_expire_failed");
    Sentry.captureException(sanitized, {
      tags: { area: "booking.cancel", step: "expire_checkout" },
      extra: { bookingId, organizationId },
    });
  }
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
  assertOwned(booking, "customerId", expectedCustomerId, "Reserva não encontrada.", BookingCancelError);
  return cancelBooking(bookingId, cancelledByUserId);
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
