import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@/generated/prisma/client";
import { DEMO_CUSTOMERS, DEMO_DAYS_BACK, DEMO_NAME, DEMO_SERVICES, DEMO_SLUG, DEMO_STAFF, CLOSE_HOUR, OPEN_HOUR, generateDemoBookings } from "./demo-data";

const TZ = "America/Sao_Paulo";
const pad = (n: number) => String(n).padStart(2, "0");

/** Apaga o negócio de exemplo (se existir) e tudo que depende dele. Os usuários
 *  nunca são apagados aqui. Só deve ser usado com um client de role dona (sem RLS). */
export async function purgeDemoOrg(prisma: PrismaClient): Promise<void> {
  const org = await prisma.organization.findUnique({ where: { slug: DEMO_SLUG } });
  if (!org) return;
  const where = { organizationId: org.id };
  await prisma.booking.deleteMany({ where });
  await prisma.customer.deleteMany({ where });
  await prisma.staffService.deleteMany({ where });
  await prisma.staffWorkingHours.deleteMany({ where });
  await prisma.staff.deleteMany({ where });
  await prisma.service.deleteMany({ where });
  await prisma.location.deleteMany({ where });
  await prisma.member.deleteMany({ where });
  await prisma.organization.delete({ where: { id: org.id } });
}

/**
 * Cria o negócio de exemplo completo e coerente: configuração terminada (sem
 * aviso de "complete a configuração"), equipe com horário e serviços, clientes
 * e ~30 dias de reservas passadas e futuras. Para as capturas de tela da landing.
 */
export async function seedDemoOrg(
  prisma: PrismaClient,
  { locale, now = new Date() }: { locale: "pt" | "en"; now?: Date },
): Promise<{ organizationId: string; bookingCount: number }> {
  await purgeDemoOrg(prisma);
  const organizationId = randomUUID();
  await prisma.organization.create({
    data: { id: organizationId, name: DEMO_NAME, slug: DEMO_SLUG, timezone: TZ, defaultLocale: locale, subscriptionStatus: "ACTIVE", currency: "BRL" },
  });
  const location = await prisma.location.create({
    data: { organizationId, name: "Unidade Centro", addressLine1: "Rua das Flores, 100", postalCode: "01310-100", city: "São Paulo" },
  });

  const services: { id: string }[] = [];
  for (const [index, service] of DEMO_SERVICES.entries()) {
    services.push(
      await prisma.service.create({
        data: {
          organizationId,
          name: locale === "en" ? service.nameEn : service.name,
          durationMinutes: service.durationMinutes,
          priceInCents: service.priceInCents,
          currency: "BRL",
          sortOrder: index,
        },
      }),
    );
  }

  const staff: { id: string }[] = [];
  for (const name of DEMO_STAFF) {
    const member = await prisma.staff.create({ data: { organizationId, locationId: location.id, displayName: name } });
    staff.push(member);
    await prisma.staffWorkingHours.createMany({
      // 1 a 6 = segunda a sábado (0 = domingo, fechado).
      data: [1, 2, 3, 4, 5, 6].map((weekday) => ({ organizationId, staffId: member.id, weekday, startTime: `${pad(OPEN_HOUR)}:00`, endTime: `${pad(CLOSE_HOUR)}:00` })),
    });
    await prisma.staffService.createMany({ data: services.map((service) => ({ organizationId, staffId: member.id, serviceId: service.id })) });
  }

  await prisma.customer.createMany({ data: DEMO_CUSTOMERS.map((name) => ({ organizationId, name })) });
  const customers = await prisma.customer.findMany({ where: { organizationId } });
  // O gerador usa índices da lista original: mapeia pelo nome, sem depender da ordem do banco.
  const customerByName = new Map(customers.map((c) => [c.name, c.id]));

  const generated = generateDemoBookings({ now, timezone: TZ, daysBack: DEMO_DAYS_BACK });
  const rows = generated.map((b, i) => {
    const service = DEMO_SERVICES[b.serviceIndex]!;
    const base = {
      organizationId,
      locationId: location.id,
      staffId: staff[b.staffIndex]!.id,
      serviceId: services[b.serviceIndex]!.id,
      customerId: customerByName.get(DEMO_CUSTOMERS[b.customerIndex]!)!,
      startAt: b.startAt,
      endAt: b.endAt,
      status: b.status,
      priceInCents: service.priceInCents,
      currency: "BRL",
    };
    if (b.status === "COMPLETED") return { ...base, paymentMode: "ON_SITE" as const, paymentStatus: "PAID" as const, paymentReceivedInCents: service.priceInCents, completedAt: b.endAt, paidAt: b.endAt };
    if (b.status === "NO_SHOW") return { ...base, noShowAt: b.endAt };
    if (b.status === "CANCELLED") return { ...base, cancelledAt: b.startAt, cancelledBy: "customer" };
    // Metade das reservas futuras confirmadas já pagou o sinal (30%).
    if (b.status === "CONFIRMED" && i % 2 === 0) {
      const deposit = Math.round(service.priceInCents * 0.3);
      return { ...base, paymentMode: "DEPOSIT" as const, paymentStatus: "PAID" as const, paymentReceivedInCents: deposit, onlinePaymentAmountInCents: deposit, paidAt: new Date(b.startAt.getTime() - 3 * 86_400_000) };
    }
    return base;
  });
  for (let i = 0; i < rows.length; i += 200) await prisma.booking.createMany({ data: rows.slice(i, i + 200) });

  return { organizationId, bookingCount: rows.length };
}
