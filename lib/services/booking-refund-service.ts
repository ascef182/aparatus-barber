import * as Sentry from "@sentry/nextjs";
import { getStripe } from "@/lib/stripe";
import { sanitizeError } from "@/lib/error-sanitizer";
import { classifyCancelledPayment, refundableBalanceInCents } from "@/lib/rules/policies/refund";
import {
  claimStripeEvent,
  markStripeEventFailed,
  markStripeEventProcessed,
} from "@/lib/services/stripe-event-service";
import { db } from "@/lib/db";
import { requireTenantId, runWithPlatformScope, runWithTenant } from "@/lib/tenant-context";
import { getOrganizationById } from "@/lib/services/organization-service";
import { getResolvedRules } from "@/lib/services/settings-service";
import { logger } from "@/lib/logger";
import { logAuditEvent } from "@/lib/services/audit-service";
import { toError } from "@/lib/services/booking-errors";

/** Erro de negócio do reembolso, com mensagem segura para exibir. */
export class BookingRefundError extends Error {}

/**
 * - refunded: o Stripe aceitou o pedido agora;
 * - already_requested: este mesmo valor já foi pedido (claim PROCESSED);
 * - in_progress: outro pedido do mesmo valor está rodando agora;
 * - skipped: nada a pedir (valor fora do saldo, sem PaymentIntent, outro tenant);
 * - failed: Stripe ou banco falhou (REFUND_FAILED + Sentry).
 */
export type RefundOutcome = "refunded" | "already_requested" | "in_progress" | "skipped" | "failed";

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
export async function requestRefund(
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
    return claim === "processed" ? "already_requested" : "in_progress";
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

/** Resultado explícito para a UI nunca mostrar sucesso falso. */
export type SettleOutcome =
  | "refunded"
  | "already_requested"
  | "in_progress"
  | "nothing_to_refund"
  | "kept";
export type SettleResult = { outcome: SettleOutcome; refundedInCents: number };

/**
 * Decisão do dono/gerente sobre o pagamento online de uma reserva CANCELADA:
 * - saldo RETIDO (cliente cancelou tarde): "keep" registra DEPOSIT_RETAINED,
 *   "refund" devolve o saldo;
 * - saldo DEVIDO (barbearia cancelou, ou cliente cancelou na janela grátis,
 *   e o reembolso automático falhou ou ainda não voltou): "refund" tenta de
 *   novo; "keep" é recusado, o dinheiro é do cliente.
 * O valor é sempre o saldo reembolsável recalculado do banco, nunca input.
 * Pedido repetido do mesmo saldo não chama o Stripe de novo (claim local +
 * idempotencyKey `refund-booking-<id>-<amount>`): volta already_requested
 * ou in_progress. O webhook Connect segue como único escritor de
 * refundedAmountInCents.
 *
 * Reserva não cancelada, sem pagamento online ou de outro tenant responde
 * "Reserva não encontrada.". Autorização de staff (RBAC + próprio
 * profissional) fica na action.
 */
export async function settleLateCancelledDeposit(
  bookingId: string,
  decision: "refund" | "keep",
  actorId?: string,
): Promise<SettleResult> {
  const organizationId = requireTenantId();
  const booking = await db.booking.findUnique({ where: { id: bookingId } });
  if (
    !booking ||
    booking.status !== "CANCELLED" ||
    booking.onlinePaymentAmountInCents <= 0 ||
    !SETTLEABLE_PAYMENT_STATUSES.has(booking.paymentStatus)
  ) {
    throw new BookingRefundError(SETTLE_NOT_FOUND);
  }
  const [customer, rules] = await Promise.all([
    db.customer.findUnique({ where: { id: booking.customerId }, select: { userId: true } }),
    getResolvedRules(),
  ]);
  const kind = classifyCancelledPayment(booking, customer?.userId, rules);
  const balance = refundableBalanceInCents(booking);

  if (decision === "keep") {
    if (kind === "owed") {
      throw new BookingRefundError("Este valor é devido ao cliente e não pode ser retido.");
    }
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
    return { outcome: "kept", refundedInCents: 0 };
  }

  if (balance <= 0) return { outcome: "nothing_to_refund", refundedInCents: 0 };
  if (!booking.stripePaymentIntentId) {
    throw new BookingRefundError(
      "Pagamento sem referência no Stripe. Faça o reembolso pelo painel do Stripe.",
    );
  }
  const outcome = await requestRefund(booking.id, balance, actorId);
  switch (outcome) {
    case "refunded":
      return { outcome, refundedInCents: balance };
    case "already_requested":
    case "in_progress":
      return { outcome, refundedInCents: 0 };
    case "skipped":
      return { outcome: "nothing_to_refund", refundedInCents: 0 };
    case "failed":
      throw new BookingRefundError(
        "Não foi possível reembolsar agora. Tente novamente em instantes.",
      );
  }
}

/**
 * Webhook Connect: checkout.session.completed de uma reserva que já estava
 * CANCELADA (o cliente cancelou o hold com o Checkout aberto). O dinheiro
 * foi capturado: registra o pagamento na reserva (PaymentIntent, PAID,
 * valor recebido) e pede o reembolso do saldo. updateMany guardado por
 * sessão + CANCELLED + sem PaymentIntent: retry do webhook não reembolsa de
 * novo. Se o reembolso falhar, a agenda mostra o saldo para o dono.
 */
export async function refundCheckoutCompletedAfterCancel(input: {
  bookingId: string;
  sessionId: string;
  paymentIntentId: string | null;
}): Promise<RefundOutcome | null> {
  const { paymentIntentId } = input;
  if (!paymentIntentId) return null;
  const booking = await runWithPlatformScope(async () => {
    const { count } = await db.booking.updateMany({
      where: {
        id: input.bookingId,
        stripeCheckoutSessionId: input.sessionId,
        status: "CANCELLED",
        stripePaymentIntentId: null,
      },
      data: { paymentStatus: "PAID", paidAt: new Date(), stripePaymentIntentId: paymentIntentId },
    });
    if (!count) return null;
    const row = await db.booking.findUniqueOrThrow({ where: { id: input.bookingId } });
    return db.booking.update({
      where: { id: row.id },
      data: { paymentReceivedInCents: row.onlinePaymentAmountInCents },
    });
  });
  if (!booking) return null;
  const { organizationId } = booking;
  logger({ organizationId, bookingId: booking.id }).warn({}, "booking.paid_after_cancel");
  await logAuditEvent({
    entity: "Booking",
    action: "PAYMENT_CAPTURED",
    entityId: booking.id,
    organizationId,
    metadata: { afterCancellation: true },
  });
  const balance = refundableBalanceInCents(booking);
  if (balance <= 0) return null;
  return runWithTenant(organizationId, () => requestRefund(booking.id, balance));
}
