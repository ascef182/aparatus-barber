import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getDashboardContext } from "@/lib/services/dashboard-context-service";
import { runWithTenant } from "@/lib/tenant-context";
import { db } from "@/lib/db";
import { listAgendaBookings } from "@/lib/services/agenda-service";
import { Agenda } from "../agenda";

export default async function AgendaPage() {
  const requestHeaders = await headers();
  const ctx = await getDashboardContext(requestHeaders);
  if (!ctx) redirect("/");
  const { organization, membership } = ctx;
  const now = new Date();
  // Mesmo padding de 1 dia usado pelo polling client-side (ver agenda.tsx)
  // ao redor da janela visível de 7 dias a partir de agora — sem isso a
  // query trazia TODAS as reservas já criadas, sem limite nenhum.
  const from = new Date(now.getTime() - 86400000);
  const to = new Date(now.getTime() + 8 * 86400000);
  const [bookings, services, staffList] = await runWithTenant(organization.id, async () => {
    return Promise.all([
      listAgendaBookings({ fromISO: from.toISOString(), toISO: to.toISOString() }, membership),
      db.service.findMany({ where: { isActive: true }, select: { id: true, name: true, durationMinutes: true, priceInCents: true, currency: true }, orderBy: { sortOrder: "asc" } }),
      db.staff.findMany({ where: { isActive: true }, select: { id: true, displayName: true, color: true, services: { select: { serviceId: true } } } }),
    ]);
  });
  return (
    <Agenda
      timezone={organization.timezone}
      locale={organization.defaultLocale}
      nowISO={now.toISOString()}
      role={membership.role}
      currency={organization.currency}
      bookings={bookings}
      services={services}
      staff={staffList.map((member) => ({ id: member.id, displayName: member.displayName, color: member.color, serviceIds: member.services.map((link) => link.serviceId) }))}
    />
  );
}
