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
 * Destino do saldo de uma reserva CANCELADA, pela regra de reembolso:
 * - "owed": o cliente tem direito ao saldo (barbearia cancelou, ou o cliente
 *   cancelou na janela grátis). Se ainda há saldo, o reembolso automático
 *   falhou ou está pendente no Stripe.
 * - "retained": o cliente cancelou tarde (no momento do cancelamento, com as
 *   regras atuais); o dono decide devolver ou ficar.
 * Sem cancelledAt (dado incompleto) conta como "owed": dinheiro capturado
 * numa reserva cancelada sem prova de cancelamento tardio é do cliente.
 */
export function classifyCancelledPayment(
  booking: { startAt: Date; cancelledAt: Date | null; cancelledBy: string | null },
  customerUserId: string | null | undefined,
  rules: ResolvedRules,
): "owed" | "retained" {
  if (isCancelledByStaff(booking.cancelledBy, customerUserId)) return "owed";
  if (!booking.cancelledAt) return "owed";
  const check = checkCancellation(
    { startAt: booking.startAt, priceInCents: 0, discountInCents: 0 },
    rules,
    booking.cancelledAt,
  );
  // !allowed = cancelado já no horário ou depois: tão tardio quanto possível.
  return !check.allowed || check.lateCancellation ? "retained" : "owed";
}

/**
 * Selos derivados da agenda (sem coluna nova), só para reserva CANCELADA
 * com saldo reembolsável (PAID ou PARTIALLY_REFUNDED):
 * - refund_pending: o saldo é devido ao cliente (classifyCancelledPayment
 *   "owed") e ainda não voltou; o dono pode tentar de novo;
 * - retained_decision: cancelamento tardio do cliente e o dono ainda não
 *   decidiu (depositDecided vem do audit DEPOSIT_RETAINED).
 * Só informativo: quem decide o valor é o servidor.
 */
export function deriveDepositNotice(
  booking: {
    status: BookingStatus;
    paymentStatus: PaymentStatus;
    onlinePaymentAmountInCents: number;
    refundedAmountInCents: number;
    startAt: Date;
    cancelledAt: Date | null;
    cancelledBy: string | null;
    customerUserId: string | null;
    depositDecided: boolean;
  },
  rules: ResolvedRules,
): DepositNotice | null {
  if (booking.status !== "CANCELLED" || refundableBalanceInCents(booking) <= 0) return null;
  if (classifyCancelledPayment(booking, booking.customerUserId, rules) === "owed") {
    return "refund_pending";
  }
  return booking.depositDecided ? null : "retained_decision";
}
