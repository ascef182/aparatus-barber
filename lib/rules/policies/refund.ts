import type { BookingStatus, PaymentStatus } from "@/generated/prisma/client";
import type { ResolvedRules } from "@/lib/rules/schemas";
import { checkCancellation } from "./cancellation";

/** Só dinheiro efetivamente capturado (e ainda não todo devolvido) reembolsa. */
const REFUNDABLE_STATUSES: ReadonlySet<PaymentStatus> = new Set(["PAID", "PARTIALLY_REFUNDED"]);

/**
 * Saldo pago online que ainda pode ser devolvido. Nunca negativo, mesmo se
 * refundedAmountInCents estiver inconsistente (ex.: reembolso manual que o
 * webhook ainda não refletiu no status).
 */
export function refundableBalanceInCents(booking: {
  onlinePaymentAmountInCents: number;
  refundedAmountInCents: number;
  paymentStatus: PaymentStatus;
}): number {
  if (!REFUNDABLE_STATUSES.has(booking.paymentStatus)) return 0;
  return Math.max(booking.onlinePaymentAmountInCents - booking.refundedAmountInCents, 0);
}

/**
 * Reembolso AUTOMÁTICO no cancelamento (regra do dono do produto, 27/11):
 * - barbearia cancela: devolve 100% do saldo, em qualquer horário;
 * - cliente cancela fora da janela grátis: devolve 100%;
 * - cliente cancela dentro da janela: 0 (sinal retido; o dono pode devolver
 *   depois via settleLateCancelledDeposit).
 * Independente de cancellationFeeInCents, que continua calculado à parte.
 */
export function calculateRefundInCents(
  booking: {
    onlinePaymentAmountInCents: number;
    refundedAmountInCents: number;
    paymentStatus: PaymentStatus;
  },
  cancellation: { cancelledByStaff: boolean; lateCancellation: boolean },
): number {
  if (!cancellation.cancelledByStaff && cancellation.lateCancellation) return 0;
  return refundableBalanceInCents(booking);
}

/** Dado puro para a UI formatar com i18n (sem strings aqui). */
export function describeRefundPolicy(rules: ResolvedRules): { freeUntilHoursBefore: number } {
  return { freeUntilHoursBefore: rules.cancellation.freeUntilHoursBefore };
}

/** Cancelado pela barbearia = quem cancelou existe e não é o usuário do
 * próprio Customer. Sem cancelledBy (chamada interna) conta como cliente,
 * o caso mais restritivo para o reembolso automático. */
export function isCancelledByStaff(
  cancelledBy: string | null | undefined,
  customerUserId: string | null | undefined,
): boolean {
  return Boolean(cancelledBy) && cancelledBy !== customerUserId;
}

export type DepositNotice = "refund_pending" | "retained_decision";

/**
 * Selos derivados da agenda (sem coluna nova):
 * - refund_pending: a barbearia cancelou e o dinheiro ainda está PAID
 *   (o reembolso automático falhou);
 * - retained_decision: o cliente cancelou dentro da janela (tardio no
 *   momento do cancelamento) e o dono ainda não decidiu (depositDecided
 *   vem do audit DEPOSIT_RETAINED) nem devolveu.
 * Só informativo: quem decide o valor é o servidor.
 */
export function deriveDepositNotice(
  booking: {
    status: BookingStatus;
    paymentStatus: PaymentStatus;
    onlinePaymentAmountInCents: number;
    startAt: Date;
    cancelledAt: Date | null;
    cancelledBy: string | null;
    customerUserId: string | null;
    depositDecided: boolean;
  },
  rules: ResolvedRules,
): DepositNotice | null {
  if (
    booking.status !== "CANCELLED" ||
    booking.paymentStatus !== "PAID" ||
    booking.onlinePaymentAmountInCents <= 0 ||
    !booking.cancelledAt
  ) {
    return null;
  }
  if (isCancelledByStaff(booking.cancelledBy, booking.customerUserId)) return "refund_pending";
  if (booking.depositDecided) return null;
  const check = checkCancellation(
    { startAt: booking.startAt, priceInCents: 0, discountInCents: 0 },
    rules,
    booking.cancelledAt,
  );
  return check.allowed && check.lateCancellation ? "retained_decision" : null;
}
