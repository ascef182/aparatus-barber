import { db } from "@/lib/db";
import { getResolvedRules } from "@/lib/services/settings-service";
import {
  deriveDepositNotice,
  refundableBalanceInCents,
  type DepositNotice,
} from "@/lib/rules/policies/refund";
import type { BookingStatus, PaymentStatus } from "@/generated/prisma/client";

type AgendaBookingRow = {
  id: string;
  status: BookingStatus;
  paymentStatus: PaymentStatus;
  onlinePaymentAmountInCents: number;
  refundedAmountInCents: number;
  startAt: Date;
  cancelledAt: Date | null;
  cancelledBy: string | null;
  customer: { userId: string | null };
};

/**
 * Selo de sinal por reserva da agenda (id -> aviso), derivado sem coluna
 * nova. Precisa rodar dentro do escopo do tenant (db escopado). Só consulta
 * regras/audit se houver cancelada com saldo reembolsável na janela.
 */
export async function loadDepositNotices(
  bookings: readonly AgendaBookingRow[],
): Promise<Map<string, DepositNotice>> {
  const candidates = bookings.filter(
    (booking) => booking.status === "CANCELLED" && refundableBalanceInCents(booking) > 0,
  );
  if (candidates.length === 0) return new Map();
  const [rules, decisions] = await Promise.all([
    getResolvedRules(),
    db.auditLog.findMany({
      where: { entity: "Booking", action: "DEPOSIT_RETAINED", entityId: { in: candidates.map((b) => b.id) } },
      select: { entityId: true },
    }),
  ]);
  const decided = new Set(decisions.map((event) => event.entityId));
  return new Map(
    candidates.flatMap((booking) => {
      const notice = deriveDepositNotice(
        {
          ...booking,
          customerUserId: booking.customer.userId,
          depositDecided: decided.has(booking.id),
        },
        rules,
      );
      return notice ? [[booking.id, notice] as const] : [];
    }),
  );
}
