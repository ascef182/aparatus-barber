import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { prisma } from "@/lib/prisma";
import { db } from "@/lib/db";
import { runWithPlatformScope, runWithTenant } from "@/lib/tenant-context";
import { logAuditEvent } from "@/lib/services/audit-service";
import { loadDepositNotices } from "@/lib/services/agenda-deposit-service";

/**
 * Selos de sinal da agenda a partir de linhas reais do banco (mesmo include
 * da agenda): toda cancelada com saldo reembolsável aparece, inclusive
 * PARTIALLY_REFUNDED e cancelamento cedo do cliente cujo reembolso falhou.
 */

const suffix = randomUUID().slice(0, 8);
const org = { id: randomUUID(), slug: `adn-${suffix}` };
const customerUserId = randomUUID();
const staffUserId = randomUUID();
let base: { locationId: string; staffId: string; serviceId: string; customerId: string };
let slot = 0;

beforeAll(async () => {
  await prisma.organization.create({ data: { ...org, name: "Notices Org" } });
  await prisma.user.createMany({
    data: [
      { id: customerUserId, name: "C", email: `${customerUserId}@example.com` },
      { id: staffUserId, name: "S", email: `${staffUserId}@example.com` },
    ],
  });
  base = await runWithPlatformScope(async () => {
    const location = await db.location.create({
      data: { organizationId: org.id, name: "Filial", addressLine1: "Rua 1", postalCode: "00000", city: "SP" },
    });
    const staff = await db.staff.create({ data: { organizationId: org.id, locationId: location.id, displayName: "Ana" } });
    const service = await db.service.create({
      data: { organizationId: org.id, name: "Corte", durationMinutes: 30, priceInCents: 6000, paymentMode: "DEPOSIT", depositPercent: 50 },
    });
    const customer = await db.customer.create({
      data: { organizationId: org.id, name: "C", email: `${customerUserId}@example.com`, userId: customerUserId },
    });
    return { locationId: location.id, staffId: staff.id, serviceId: service.id, customerId: customer.id };
  });
});

afterAll(async () => {
  const owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  try {
    await owner.auditLog.deleteMany({ where: { organizationId: org.id } });
  } finally {
    await owner.$disconnect();
  }
  await runWithPlatformScope(async () => {
    await db.booking.deleteMany({ where: { organizationId: org.id } });
    await db.customer.deleteMany({ where: { organizationId: org.id } });
    await db.service.deleteMany({ where: { organizationId: org.id } });
    await db.staff.deleteMany({ where: { organizationId: org.id } });
    await db.location.deleteMany({ where: { organizationId: org.id } });
  });
  await prisma.user.deleteMany({ where: { id: { in: [customerUserId, staffUserId] } } });
  await prisma.organization.deleteMany({ where: { id: org.id } });
  await prisma.$disconnect();
});

/** Cancelada com sinal de 3000; `cancelledHoursBefore` = quanto antes do início foi cancelada. */
async function cancelledBooking(overrides: {
  cancelledBy: string | null;
  cancelledHoursBefore: number | null;
  paymentStatus?: "PAID" | "PARTIALLY_REFUNDED" | "REFUNDED";
  refundedAmountInCents?: number;
}) {
  slot += 1;
  const startAt = new Date(Date.now() + 72 * 3_600_000 + slot * 31 * 60_000);
  return runWithPlatformScope(() =>
    db.booking.create({
      data: {
        organizationId: org.id,
        locationId: base.locationId,
        staffId: base.staffId,
        serviceId: base.serviceId,
        customerId: base.customerId,
        startAt,
        endAt: new Date(startAt.getTime() + 30 * 60_000),
        status: "CANCELLED",
        cancelledAt:
          overrides.cancelledHoursBefore === null
            ? null
            : new Date(startAt.getTime() - overrides.cancelledHoursBefore * 3_600_000),
        cancelledBy: overrides.cancelledBy,
        priceInCents: 6000,
        paymentMode: "DEPOSIT",
        paymentStatus: overrides.paymentStatus ?? "PAID",
        onlinePaymentAmountInCents: 3000,
        paymentReceivedInCents: 3000,
        refundedAmountInCents: overrides.refundedAmountInCents ?? 0,
        stripePaymentIntentId: `pi_${randomUUID().replaceAll("-", "")}`,
      },
    }),
  );
}

describe("loadDepositNotices", () => {
  test("deriva os selos das linhas reais da agenda", async () => {
    const staffPaid = await cancelledBooking({ cancelledBy: staffUserId, cancelledHoursBefore: 2 });
    const staffPartial = await cancelledBooking({
      cancelledBy: staffUserId,
      cancelledHoursBefore: 2,
      paymentStatus: "PARTIALLY_REFUNDED",
      refundedAmountInCents: 1000,
    });
    const earlyFailed = await cancelledBooking({ cancelledBy: customerUserId, cancelledHoursBefore: 48 });
    const late = await cancelledBooking({ cancelledBy: customerUserId, cancelledHoursBefore: 2 });
    const lateDecided = await cancelledBooking({ cancelledBy: customerUserId, cancelledHoursBefore: 2 });
    const refunded = await cancelledBooking({
      cancelledBy: staffUserId,
      cancelledHoursBefore: 2,
      paymentStatus: "REFUNDED",
      refundedAmountInCents: 3000,
    });
    const noCancelledAt = await cancelledBooking({ cancelledBy: null, cancelledHoursBefore: null });

    const notices = await runWithTenant(org.id, async () => {
      await logAuditEvent({
        entity: "Booking",
        action: "DEPOSIT_RETAINED",
        entityId: lateDecided.id,
        actorId: staffUserId,
        organizationId: org.id,
      });
      const rows = await db.booking.findMany({
        where: { organizationId: org.id },
        include: { customer: true },
      });
      return loadDepositNotices(rows);
    });

    expect(notices.get(staffPaid.id)).toBe("refund_pending");
    expect(notices.get(staffPartial.id)).toBe("refund_pending");
    expect(notices.get(earlyFailed.id)).toBe("refund_pending");
    expect(notices.get(late.id)).toBe("retained_decision");
    expect(notices.has(lateDecided.id)).toBe(false);
    expect(notices.has(refunded.id)).toBe(false);
    expect(notices.get(noCancelledAt.id)).toBe("refund_pending");
  });

  test("sem cancelada com saldo: mapa vazio", async () => {
    const notices = await runWithTenant(org.id, () => loadDepositNotices([]));
    expect(notices.size).toBe(0);
  });
});
