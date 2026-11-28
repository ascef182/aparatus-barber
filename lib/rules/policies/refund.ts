import type { PaymentStatus } from "@/generated/prisma/client";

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
