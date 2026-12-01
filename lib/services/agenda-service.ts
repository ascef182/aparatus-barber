import { db } from "@/lib/db";
import { resolveOwnStaffBookingFilter } from "@/lib/authz";
import { agendaRangeSchema, type AgendaRange } from "@/lib/agenda/range";
import { loadDepositNotices } from "@/lib/services/agenda-deposit-service";
import type { DepositNotice } from "@/lib/rules/policies/refund";
import type { PaymentMode } from "@/generated/prisma/client";

export type AgendaBooking = {
  id: string;
  startAt: string;
  endAt: string;
  customer: string;
  service: string;
  staffId: string;
  staff: string;
  status: string;
  paymentReceivedInCents: number;
  priceInCents: number;
  discountInCents: number;
  referencePhotoUrls: string[];
  depositNotice: DepositNotice | null;
  hasOnlinePayment: boolean;
  paymentMode: PaymentMode;
};

/**
 * Reservas de uma janela da agenda. É o ÚNICO caminho de leitura da agenda
 * (SSR da página e polling/navegação do cliente passam por aqui), para que a
 * regra de acesso não possa divergir entre duas cópias.
 *
 * Garantias:
 * - Tenant: `db` é o client com escopo de tenant e falha fechado; chamar fora
 *   de `runWithTenant` lança em vez de ler dados de todos os tenants (e a RLS
 *   do Postgres repete o isolamento no banco).
 * - Papel: "professional" só enxerga o próprio staff (fail-closed se não tem
 *   staff vinculado); os demais papéis veem o tenant inteiro, por design.
 * - Intervalo: validado aqui (e não só na action) e limitado a
 *   MAX_AGENDA_RANGE_DAYS, para ninguém pedir o histórico inteiro.
 */
export async function listAgendaBookings(
  range: AgendaRange,
  membership: { id: string; role: string },
): Promise<AgendaBooking[]> {
  const { fromISO, toISO } = agendaRangeSchema.parse(range);
  const ownStaffFilter = await resolveOwnStaffBookingFilter(membership);
  const bookings = await db.booking.findMany({
    where: {
      startAt: { gte: new Date(fromISO), lt: new Date(toISO) },
      ...ownStaffFilter,
    },
    include: { customer: true, service: true, staff: true, attachments: true },
    orderBy: { startAt: "asc" },
  });
  const notices = await loadDepositNotices(bookings);
  return bookings.map((booking) => ({
    id: booking.id,
    startAt: booking.startAt.toISOString(),
    endAt: booking.endAt.toISOString(),
    customer: booking.customer.name,
    service: booking.service.name,
    staffId: booking.staffId,
    staff: booking.staff.displayName,
    status: booking.status,
    paymentReceivedInCents: booking.paymentReceivedInCents,
    priceInCents: booking.priceInCents,
    discountInCents: booking.discountInCents,
    referencePhotoUrls: booking.attachments.map((attachment) => attachment.url),
    depositNotice: notices.get(booking.id) ?? null,
    hasOnlinePayment: booking.paymentStatus === "PAID" && booking.onlinePaymentAmountInCents > 0,
    paymentMode: booking.paymentMode,
  }));
}
