import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { deleteRefundClaimsForOrgs } from "../helpers/db";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  host: "",
  sessionUserId: "",
  refundsCreate: vi.fn(),
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: mocks.host }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession: async () => ({
        user: { id: mocks.sessionUserId, name: "U", email: "u@example.com", twoFactorEnabled: true, role: "user" },
        session: { id: "s" },
      }),
    },
  },
}));
vi.mock("stripe", async (importOriginal) => {
  const mod = await importOriginal<typeof import("stripe")>();
  const Real = mod.default;
  class FakeStripe extends Real {
    constructor(...args: ConstructorParameters<typeof Real>) {
      super(...args);
      Object.defineProperty(this, "refunds", {
        value: { create: mocks.refundsCreate },
        configurable: true,
      });
    }
  }
  return { ...mod, default: FakeStripe };
});

import { prisma } from "@/lib/prisma";
import { db } from "@/lib/db";
import { runWithPlatformScope, runWithTenant } from "@/lib/tenant-context";
import { cancelBookingForCustomer } from "@/lib/services/booking-service";
import { settleLateCancelledDeposit } from "@/app/_actions/settle-deposit";

process.env.STRIPE_SECRET_KEY ||= "sk_test_fake";

const suffix = randomUUID().slice(0, 8);
const org = { id: randomUUID(), slug: `stl-${suffix}`, acct: `acct_stl_${suffix}` };
const otherOrg = { id: randomUUID(), slug: `stl-other-${suffix}`, acct: `acct_stl_o_${suffix}` };
const users = {
  owner: randomUUID(),
  manager: randomUUID(),
  reception: randomUUID(),
  proA: randomUUID(),
  proB: randomUUID(),
  customer: randomUUID(),
  otherOwner: randomUUID(),
};
const proAMemberId = randomUUID();
const proBMemberId = randomUUID();
let staffAId: string;
let customerId: string;
let otherBookingId: string;
let slot = 0;

async function seedOrgBase(organizationId: string) {
  return runWithPlatformScope(async () => {
    const location = await db.location.create({
      data: { organizationId, name: "Filial", addressLine1: "Rua 1", postalCode: "00000", city: "SP" },
    });
    const service = await db.service.create({
      data: { organizationId, name: "Corte", durationMinutes: 30, priceInCents: 6000, paymentMode: "DEPOSIT", depositPercent: 50 },
    });
    return { locationId: location.id, serviceId: service.id };
  });
}
let base: { locationId: string; serviceId: string };

beforeAll(async () => {
  await prisma.organization.createMany({
    data: [
      { id: org.id, slug: org.slug, name: "Settle Org", stripeConnectAccountId: org.acct },
      { id: otherOrg.id, slug: otherOrg.slug, name: "Settle Other", stripeConnectAccountId: otherOrg.acct },
    ],
  });
  await prisma.user.createMany({
    data: Object.values(users).map((id) => ({ id, name: "U", email: `${id}@example.com` })),
  });
  await prisma.member.createMany({
    data: [
      { id: randomUUID(), organizationId: org.id, userId: users.owner, role: "owner" },
      { id: randomUUID(), organizationId: org.id, userId: users.manager, role: "manager" },
      { id: randomUUID(), organizationId: org.id, userId: users.reception, role: "receptionist" },
      { id: proAMemberId, organizationId: org.id, userId: users.proA, role: "professional" },
      { id: proBMemberId, organizationId: org.id, userId: users.proB, role: "professional" },
      { id: randomUUID(), organizationId: otherOrg.id, userId: users.otherOwner, role: "owner" },
    ],
  });
  base = await seedOrgBase(org.id);
  await runWithPlatformScope(async () => {
    const staffA = await db.staff.create({
      data: { organizationId: org.id, locationId: base.locationId, displayName: "Pro A", memberId: proAMemberId },
    });
    staffAId = staffA.id;
    await db.staff.create({
      data: { organizationId: org.id, locationId: base.locationId, displayName: "Pro B", memberId: proBMemberId },
    });
    const customer = await db.customer.create({
      data: { organizationId: org.id, name: "Cliente", email: `${users.customer}@example.com`, userId: users.customer },
    });
    customerId = customer.id;
  });

  // Reserva de OUTRA org, cancelada tarde pelo cliente: nunca pode ser liquidada daqui.
  const otherBase = await seedOrgBase(otherOrg.id);
  otherBookingId = await runWithPlatformScope(async () => {
    const staff = await db.staff.create({
      data: { organizationId: otherOrg.id, locationId: otherBase.locationId, displayName: "X" },
    });
    const customer = await db.customer.create({
      data: { organizationId: otherOrg.id, name: "C", email: `o-${users.customer}@example.com`, userId: users.customer },
    });
    const startAt = new Date(Date.now() + 2 * 3_600_000);
    const booking = await db.booking.create({
      data: {
        organizationId: otherOrg.id,
        locationId: otherBase.locationId,
        staffId: staff.id,
        serviceId: otherBase.serviceId,
        customerId: customer.id,
        startAt,
        endAt: new Date(startAt.getTime() + 30 * 60_000),
        status: "CANCELLED",
        cancelledAt: new Date(),
        cancelledBy: users.customer,
        priceInCents: 6000,
        paymentMode: "DEPOSIT",
        paymentStatus: "PAID",
        onlinePaymentAmountInCents: 3000,
        paymentReceivedInCents: 3000,
        stripePaymentIntentId: `pi_${randomUUID().replaceAll("-", "")}`,
      },
    });
    return booking.id;
  });
});

afterAll(async () => {
  const orgIds = [org.id, otherOrg.id];
  const owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  try {
    await owner.auditLog.deleteMany({ where: { organizationId: { in: orgIds } } });
    await deleteRefundClaimsForOrgs(owner, orgIds);
  } finally {
    await owner.$disconnect();
  }
  await runWithPlatformScope(async () => {
    await db.booking.deleteMany({ where: { organizationId: { in: orgIds } } });
    await db.customer.deleteMany({ where: { organizationId: { in: orgIds } } });
    await db.service.deleteMany({ where: { organizationId: { in: orgIds } } });
    await db.staff.deleteMany({ where: { organizationId: { in: orgIds } } });
    await db.location.deleteMany({ where: { organizationId: { in: orgIds } } });
  });
  await prisma.member.deleteMany({ where: { organizationId: { in: orgIds } } });
  await prisma.user.deleteMany({ where: { id: { in: Object.values(users) } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
  await prisma.$disconnect();
});

beforeEach(() => {
  mocks.host = `${org.slug}.${process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "localhost:3000"}`;
  mocks.sessionUserId = users.owner;
  mocks.refundsCreate.mockImplementation(async (params: { amount: number }) => ({
    id: `re_${randomUUID().slice(0, 8)}`,
    status: "succeeded",
    amount: params.amount,
  }));
});
afterEach(() => vi.clearAllMocks());

/** Reserva do Pro A com sinal de 3000 pago, cancelada pelo cliente dentro da janela (sinal retido). */
async function lateCancelledByCustomer() {
  slot += 1;
  const startAt = new Date(Date.now() + 2 * 3_600_000 + slot * 31 * 60_000);
  const booking = await runWithPlatformScope(() =>
    db.booking.create({
      data: {
        organizationId: org.id,
        locationId: base.locationId,
        staffId: staffAId,
        serviceId: base.serviceId,
        customerId,
        startAt,
        endAt: new Date(startAt.getTime() + 30 * 60_000),
        status: "CONFIRMED",
        priceInCents: 6000,
        paymentMode: "DEPOSIT",
        paymentStatus: "PAID",
        onlinePaymentAmountInCents: 3000,
        paymentReceivedInCents: 3000,
        stripePaymentIntentId: `pi_${randomUUID().replaceAll("-", "")}`,
      },
    }),
  );
  await runWithTenant(org.id, () => cancelBookingForCustomer(booking.id, customerId, users.customer));
  vi.clearAllMocks();
  return booking;
}

const audits = (action: string, entityId: string) =>
  runWithPlatformScope(() => db.auditLog.findMany({ where: { action, entityId } }));

describe("action settleLateCancelledDeposit", () => {
  test('owner "refund": reembolsa o saldo recalculado no servidor, ignorando valor injetado', async () => {
    const booking = await lateCancelledByCustomer();
    const result = await settleLateCancelledDeposit({
      bookingId: booking.id,
      decision: "refund",
      amountInCents: 999_999,
    } as never);
    expect(result?.serverError).toBeUndefined();
    expect(result?.data).toEqual({ outcome: "refunded", refundedInCents: 3000 });
    expect(mocks.refundsCreate).toHaveBeenCalledTimes(1);
    expect(mocks.refundsCreate).toHaveBeenCalledWith(
      { payment_intent: booking.stripePaymentIntentId, amount: 3000 },
      { stripeAccount: org.acct, idempotencyKey: `refund-booking-${booking.id}-3000` },
    );
    const [requested] = await audits("REFUND_REQUESTED", booking.id);
    expect(requested.organizationId).toBe(org.id);
    expect(requested.actorId).toBe(users.owner);
  });

  test('"keep" grava DEPOSIT_RETAINED com actor e org, sem Stripe', async () => {
    const booking = await lateCancelledByCustomer();
    const result = await settleLateCancelledDeposit({ bookingId: booking.id, decision: "keep" });
    expect(result?.data).toEqual({ outcome: "kept", refundedInCents: 0 });
    expect(mocks.refundsCreate).not.toHaveBeenCalled();
    const [retained] = await audits("DEPOSIT_RETAINED", booking.id);
    expect(retained.organizationId).toBe(org.id);
    expect(retained.actorId).toBe(users.owner);
    expect(JSON.stringify(retained.metadata)).not.toMatch(/@|pi_/);
  });

  test('"refund" duas vezes: uma única chamada ao Stripe', async () => {
    const booking = await lateCancelledByCustomer();
    await settleLateCancelledDeposit({ bookingId: booking.id, decision: "refund" });
    const second = await settleLateCancelledDeposit({ bookingId: booking.id, decision: "refund" });
    expect(second?.data).toEqual({ outcome: "already_requested", refundedInCents: 0 });
    expect(mocks.refundsCreate).toHaveBeenCalledTimes(1);
  });

  test("owner é permitido", async () => {
    const booking = await lateCancelledByCustomer();
    mocks.sessionUserId = users.owner;
    const result = await settleLateCancelledDeposit({ bookingId: booking.id, decision: "refund" });
    expect(result?.serverError).toBeUndefined();
    expect(result?.data).toEqual({ outcome: "refunded", refundedInCents: 3000 });
    expect(mocks.refundsCreate).toHaveBeenCalledTimes(1);
  });

  test("manager é permitido", async () => {
    const booking = await lateCancelledByCustomer();
    mocks.sessionUserId = users.manager;
    const result = await settleLateCancelledDeposit({ bookingId: booking.id, decision: "refund" });
    expect(result?.serverError).toBeUndefined();
    expect(result?.data).toEqual({ outcome: "refunded", refundedInCents: 3000 });
    expect(mocks.refundsCreate).toHaveBeenCalledTimes(1);
    const [requested] = await audits("REFUND_REQUESTED", booking.id);
    expect(requested.actorId).toBe(users.manager);
  });

  test.each([
    ["receptionist", () => users.reception],
    ["professional dono da reserva", () => users.proA],
    ["professional de outro profissional", () => users.proB],
  ])("%s é recusado (refund e keep) e o Stripe não é chamado", async (_label, userOf) => {
    const booking = await lateCancelledByCustomer();
    mocks.sessionUserId = userOf();
    for (const decision of ["refund", "keep"] as const) {
      const result = await settleLateCancelledDeposit({ bookingId: booking.id, decision });
      expect(result?.serverError).toBe("Sem permissão para esta ação.");
    }
    expect(mocks.refundsCreate).not.toHaveBeenCalled();
    expect(await audits("REFUND_REQUESTED", booking.id)).toHaveLength(0);
    expect(await audits("DEPOSIT_RETAINED", booking.id)).toHaveLength(0);
  });

  test("reserva de outra org: Reserva não encontrada.", async () => {
    const result = await settleLateCancelledDeposit({ bookingId: otherBookingId, decision: "refund" });
    expect(result?.serverError).toBe("Reserva não encontrada.");
    expect(mocks.refundsCreate).not.toHaveBeenCalled();
  });

  test("usuário sem membership: Sem acesso", async () => {
    const booking = await lateCancelledByCustomer();
    mocks.sessionUserId = users.otherOwner;
    const result = await settleLateCancelledDeposit({ bookingId: booking.id, decision: "refund" });
    expect(result?.serverError).toBeDefined();
    expect(mocks.refundsCreate).not.toHaveBeenCalled();
  });

  test("input inválido é recusado pelo Zod", async () => {
    const booking = await lateCancelledByCustomer();
    const badId = await settleLateCancelledDeposit({ bookingId: "nope", decision: "refund" });
    expect(badId?.validationErrors).toBeDefined();
    const badDecision = await settleLateCancelledDeposit({ bookingId: booking.id, decision: "all" } as never);
    expect(badDecision?.validationErrors).toBeDefined();
    expect(mocks.refundsCreate).not.toHaveBeenCalled();
  });
});
