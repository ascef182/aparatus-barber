import type { BookingStatus } from "@/generated/prisma/client";
import type { ResolvedRules } from "@/lib/rules/schemas";

/**
 * Máximo de remarcações feitas pelo cliente por reserva. Existe para evitar
 * acúmulo/açambarcamento de horários (OWASP A04): sem teto, um cliente poderia
 * empurrar a mesma reserva indefinidamente e bloquear slots. Staff ignora.
 */
export const MAX_RESCHEDULES = 2;

export type RescheduleCheck =
  | { allowed: true }
  | {
      allowed: false;
      reason:
        | "already_started"
        | "invalid_status"
        | "limit_reached"
        | "outside_window";
    };

const RESCHEDULABLE: ReadonlySet<BookingStatus> = new Set([
  "CONFIRMED",
  "PENDING",
]);

/**
 * Política de remarcação (pura). Só CONFIRMED/PENDING; reserva já iniciada
 * nunca (now >= startAt). O cliente só remarca dentro da janela grátis de
 * cancelamento (para remarcar não virar fuga da taxa; exatamente no limite
 * ainda é permitido, igual a checkCancellation) e no máximo MAX_RESCHEDULES
 * vezes. Staff ignora janela e limite, mas não status/iniciada.
 *
 * Ordem dos motivos quando vários se aplicam (do mais fundamental ao mais
 * contornável): invalid_status, already_started, limit_reached, outside_window.
 */
export function checkReschedule(
  booking: { startAt: Date; status: BookingStatus; rescheduleCount: number },
  rules: ResolvedRules,
  now: Date,
  actor: "customer" | "staff",
): RescheduleCheck {
  if (!RESCHEDULABLE.has(booking.status)) {
    return { allowed: false, reason: "invalid_status" };
  }
  if (now >= booking.startAt) {
    return { allowed: false, reason: "already_started" };
  }
  if (actor === "staff") return { allowed: true };

  if (booking.rescheduleCount >= MAX_RESCHEDULES) {
    return { allowed: false, reason: "limit_reached" };
  }
  const freeUntil = new Date(
    booking.startAt.getTime() -
      rules.cancellation.freeUntilHoursBefore * 3_600_000,
  );
  if (now > freeUntil) return { allowed: false, reason: "outside_window" };
  return { allowed: true };
}
