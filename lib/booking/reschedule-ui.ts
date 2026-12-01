import type { BookingStatus } from "@/generated/prisma/client";
import type { RescheduleCheck } from "@/lib/rules/policies/reschedule";

/**
 * Estado de UI do botão "Remarcar" (puro). Só traduz o resultado de
 * checkReschedule; a decisão de verdade continua no servidor (a action
 * revalida). Motivos que o cliente não pode corrigir (status, já iniciada)
 * escondem o botão; os que ele entende (janela, limite) mostram o botão
 * desabilitado com explicação em texto.
 */
export type RescheduleUiState =
  | { kind: "hidden" }
  | { kind: "enabled" }
  | { kind: "disabled"; reason: "outside_window" | "limit_reached" };

export function toRescheduleUiState(check: RescheduleCheck): RescheduleUiState {
  if (check.allowed) return { kind: "enabled" };
  if (check.reason === "outside_window" || check.reason === "limit_reached") {
    return { kind: "disabled", reason: check.reason };
  }
  return { kind: "hidden" };
}

const STAFF_ACTIONABLE: ReadonlySet<BookingStatus> = new Set(["CONFIRMED", "PENDING"]);

/** Staff só remarca/cancela reserva CONFIRMED/PENDING e ainda não iniciada
 * (mesmo recorte de checkReschedule para staff). Conveniência de UI. */
export function isStaffActionable(
  booking: { status: string; startAt: Date },
  now: Date,
): boolean {
  return STAFF_ACTIONABLE.has(booking.status as BookingStatus) && now < booking.startAt;
}

/** Chave i18n da nota de reembolso no diálogo de cancelamento do staff:
 * "pagamento" no pré-pagamento integral, "sinal" nos demais. */
export function staffCancelRefundNoteKey(
  paymentMode: string,
): "cancelBookingRefund" | "cancelBookingRefundFull" {
  return paymentMode === "FULL_PREPAYMENT" ? "cancelBookingRefundFull" : "cancelBookingRefund";
}
