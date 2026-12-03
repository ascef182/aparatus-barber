import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { deleteRefundClaimsForOrgs } from "../helpers/db";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  host: "",
  sessionUserId: "",
  refundsCreate: vi.fn(),
  enqueueBookingNotification: vi.fn(),
  checkRateLimit: vi.fn(),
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
vi.mock("@/lib/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rate-limit")>()),
  checkRateLimit: mocks.checkRateLimit,
}));
vi.mock("@/lib/notifications", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/notifications")>();
  return { ...mod, enqueueBookingNotification: mocks.enqueueBookingNotification };
});
// Nunca Stripe real: só refunds.create é substituído (espião).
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
import { saveRules } from "@/lib/services/settings-service";
import { defaultRules } from "@/lib/rules/schemas";
import { cancelBookingForCustomer } from "@/lib/services/booking-service";
import { cancelBookingAsStaff } from "@/app/_actions/cancel-booking-as-staff";
import { settleLateCancelledDeposit } from "@/app/_actions/settle-deposit";

process.env.STRIPE_SECRET_KEY ||= "sk_test_fake";

const suffix = randomUUID().slice(0, 8);
const org = { id: randomUUID(), slug: `cbs-${suffix}`, acct: `acct_cbs_${suffix}` };
const otherOrg = { id: randomUUID(), slug: `cbs-other-${suffix}`, acct: `acct_cbs_o_${suffix}` };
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
let staffBId: string;
let customerId: string;
let otherBookingId: string;
let slot = 0;
let base: { locationId: string; serviceId: string };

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

function paidBookingData(opts: {
  organizationId: string;
  locationId: string;
  staffId: string;
  serviceId: string;
  customerId: string;
  startAt: Date;
  status?: "CONFIRMED" | "COMPLETED" | "NO_SHOW";
}) {
  return {
    organizationId: opts.organizationId,
    locationId: opts.locationId,
    staffId: opts.staffId,
    serviceId: opts.serviceId,
    customerId: opts.customerId,
    startAt: opts.startAt,
    endAt: new Date(opts.startAt.getTime() + 30 * 60_000),
    status: opts.status ?? "CONFIRMED",
    priceInCents: 6000,
    paymentMode: "DEPOSIT" as const,
    paymentStatus: "PAID" as const,
    onlinePaymentAmountInCents: 3000,
    paymentReceivedInCents: 3000,
    stripePaymentIntentId: `pi_${randomUUID().replaceAll("-", "")}`,
  };
}

/** Reserva paga do staff dado; por padrão começa em 2h (dentro da janela tardia). */
async function paidBooking(
  staffId = staffAId,
  extra: { status?: "CONFIRMED" | "COMPLETED" | "NO_SHOW"; startsInMs?: number } = {},
) {
  slot += 1;
  const offset = extra.startsInMs ?? 2 * 3_600_000;
  const startAt = new Date(Date.now() + offset + (offset < 0 ? -1 : 1) * slot * 31 * 60_000);
  return runWithPlatformScope(() =>
    db.booking.create({
      data: paidBookingData({ ...base, organizationId: org.id, staffId, customerId, startAt, status: extra.status }),
    }),
  );
}

beforeAll(async () => {
  await prisma.organization.createMany({
    data: [
      { id: org.id, slug: org.slug, name: "CBS Org", stripeConnectAccountId: org.acct },
      { id: otherOrg.id, slug: otherOrg.slug, name: "CBS Other", stripeConnectAccountId: otherOrg.acct },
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
  // Taxa NÃO zero (50%) para que as asserções sobre a taxa possam falhar.
  const rules = defaultRules();
  await runWithTenant(org.id, () =>
    saveRules({ ...rules, cancellation: { ...rules.cancellation, feeType: "PERCENT", feeValue: 50 } }, "test"),
  );
  await runWithPlatformScope(async () => {
    staffAId = (
      await db.staff.create({
        data: { organizationId: org.id, locationId: base.locationId, displayName: "Pro A", memberId: proAMemberId },
      })
    ).id;
    staffBId = (
      await db.staff.create({
        data: { organizationId: org.id, locationId: base.locationId, displayName: "Pro B", memberId: proBMemberId },
      })
    ).id;
    customerId = (
      await db.customer.create({
        data: { organizationId: org.id, name: "Cliente", email: `${users.customer}@example.com`, userId: users.customer },
      })
    ).id;
  });

  const otherBase = await seedOrgBase(otherOrg.id);
  otherBookingId = await runWithPlatformScope(async () => {
    const staff = await db.staff.create({
      data: { organizationId: otherOrg.id, locationId: otherBase.locationId, displayName: "X" },
    });
    const customer = await db.customer.create({
      data: { organizationId: otherOrg.id, name: "C", email: `o-${users.customer}@example.com` },
    });
    const booking = await db.booking.create({
      data: paidBookingData({
        organizationId: otherOrg.id,
        locationId: otherBase.locationId,
        staffId: staff.id,
        serviceId: otherBase.serviceId,
        customerId: customer.id,
        startAt: new Date(Date.now() + 2 * 3_600_000),
      }),
    });
    return booking.id;
  });
});

afterAll(async () => {
  const orgIds = [org.id, otherOrg.id];
  const owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  try {
    await owner.tenantSettings.deleteMany({ where: { organizationId: { in: orgIds } } });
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
  mocks.checkRateLimit.mockResolvedValue({ allowed: true, remaining: 29 });
  mocks.enqueueBookingNotification.mockResolvedValue(undefined);
  mocks.refundsCreate.mockImplementation(async (params: { amount: number }) => ({
    id: `re_${randomUUID().slice(0, 8)}`,
    status: "succeeded",
    amount: params.amount,
  }));
});
afterEach(() => vi.clearAllMocks());

const reload = (id: string) => runWithPlatformScope(() => db.booking.findUniqueOrThrow({ where: { id } }));
const audits = (action: string, entityId: string) =>
  runWithPlatformScope(() => db.auditLog.findMany({ where: { action, entityId } }));

describe("action cancelBookingAsStaff", () => {
  test.each([
    ["owner", () => users.owner],
    ["manager", () => users.manager],
    ["receptionist", () => users.reception],
  ])("%s cancela reserva paga dentro da janela tardia: 100%% de reembolso", async (_l, userOf) => {
    const booking = await paidBooking();
    mocks.sessionUserId = userOf();
    const result = await cancelBookingAsStaff({ bookingId: booking.id, reason: "Barbeiro doente" });
    expect(result?.serverError).toBeUndefined();
    const after = await reload(booking.id);
    expect(after.status).toBe("CANCELLED");
    expect(after.cancelledBy).toBe(userOf());
    expect(after.cancellationReason).toBe("Barbeiro doente");
    // Barbearia cancelou: o cliente não deve taxa, mesmo com regra de 50%.
    expect(after.cancellationFeeInCents).toBe(0);
    expect(mocks.refundsCreate).toHaveBeenCalledTimes(1);
    expect(mocks.refundsCreate).toHaveBeenCalledWith(
      { payment_intent: booking.stripePaymentIntentId, amount: 3000 },
      { stripeAccount: org.acct, idempotencyKey: `refund-booking-${booking.id}-3000` },
    );
    const [cancelled] = await audits("BOOKING_CANCELLED", booking.id);
    expect(cancelled.organizationId).toBe(org.id);
    expect(cancelled.actorId).toBe(userOf());
  });

  test("controle: cliente cancelando na janela tardia ainda registra a taxa da regra", async () => {
    const booking = await paidBooking();
    await runWithTenant(org.id, () => cancelBookingForCustomer(booking.id, customerId, users.customer));
    expect((await reload(booking.id)).cancellationFeeInCents).toBe(3000);
  });

  test("professional cancela a própria reserva", async () => {
    const booking = await paidBooking(staffAId);
    mocks.sessionUserId = users.proA;
    const result = await cancelBookingAsStaff({ bookingId: booking.id });
    expect(result?.serverError).toBeUndefined();
    expect((await reload(booking.id)).status).toBe("CANCELLED");
  });

  test("professional não cancela reserva de outro profissional", async () => {
    const booking = await paidBooking(staffBId);
    mocks.sessionUserId = users.proA;
    const result = await cancelBookingAsStaff({ bookingId: booking.id });
    expect(result?.serverError).toBe("Reserva não encontrada.");
    expect((await reload(booking.id)).status).toBe("CONFIRMED");
    expect(mocks.refundsCreate).not.toHaveBeenCalled();
    expect(await audits("BOOKING_CANCELLED", booking.id)).toHaveLength(0);
  });

  test("reserva de outra org: Reserva não encontrada. e nada muda", async () => {
    const result = await cancelBookingAsStaff({ bookingId: otherBookingId });
    expect(result?.serverError).toBe("Reserva não encontrada.");
    expect((await reload(otherBookingId)).status).toBe("CONFIRMED");
    expect(mocks.refundsCreate).not.toHaveBeenCalled();
  });

  test("usuário sem membership na org é recusado", async () => {
    const booking = await paidBooking();
    mocks.sessionUserId = users.otherOwner;
    const result = await cancelBookingAsStaff({ bookingId: booking.id });
    expect(result?.serverError).toBeDefined();
    expect((await reload(booking.id)).status).toBe("CONFIRMED");
    expect(mocks.refundsCreate).not.toHaveBeenCalled();
  });

  test("input inválido (uuid ruim, reason > 500) é recusado pelo Zod sem tocar no banco", async () => {
    const booking = await paidBooking();
    const badId = await cancelBookingAsStaff({ bookingId: "nope" });
    expect(badId?.validationErrors).toBeDefined();
    const longReason = await cancelBookingAsStaff({ bookingId: booking.id, reason: "x".repeat(501) });
    expect(longReason?.validationErrors).toBeDefined();
    expect((await reload(booking.id)).status).toBe("CONFIRMED");
    expect(mocks.refundsCreate).not.toHaveBeenCalled();
  });

  test.each(["COMPLETED", "NO_SHOW"] as const)("reserva %s é recusada", async (status) => {
    const booking = await paidBooking(staffAId, { status });
    const result = await cancelBookingAsStaff({ bookingId: booking.id });
    expect(result?.serverError).toBeDefined();
    expect((await reload(booking.id)).status).toBe(status);
    expect(mocks.refundsCreate).not.toHaveBeenCalled();
  });

  test("reserva já iniciada é recusada (política de cancelamento)", async () => {
    const booking = await paidBooking(staffAId, { startsInMs: -3_600_000 });
    const result = await cancelBookingAsStaff({ bookingId: booking.id });
    expect(result?.serverError).toBeDefined();
    expect((await reload(booking.id)).status).toBe("CONFIRMED");
    expect(mocks.refundsCreate).not.toHaveBeenCalled();
  });

  test("reserva já cancelada: no-op idempotente, sem novo reembolso", async () => {
    const booking = await paidBooking();
    await cancelBookingAsStaff({ bookingId: booking.id });
    vi.clearAllMocks();
    mocks.checkRateLimit.mockResolvedValue({ allowed: true, remaining: 28 });
    const again = await cancelBookingAsStaff({ bookingId: booking.id });
    expect(again?.serverError).toBeUndefined();
    expect(mocks.refundsCreate).not.toHaveBeenCalled();
    expect(mocks.enqueueBookingNotification).not.toHaveBeenCalled();
  });

  test("rate limit estourado: bloqueia antes de cancelar", async () => {
    const booking = await paidBooking();
    mocks.checkRateLimit.mockResolvedValue({ allowed: false, remaining: 0 });
    const result = await cancelBookingAsStaff({ bookingId: booking.id });
    expect(result?.serverError).toBe("Muitas tentativas. Aguarde um pouco e tente novamente.");
    expect(mocks.checkRateLimit).toHaveBeenCalledWith(`cancel-booking-staff:${users.owner}`, {
      windowSeconds: 60,
      max: 30,
    });
    expect((await reload(booking.id)).status).toBe("CONFIRMED");
    expect(mocks.refundsCreate).not.toHaveBeenCalled();
  });

  test("concorrência: dois cancelamentos simultâneos geram 1 reembolso, 1 auditoria, 1 notificação", async () => {
    const booking = await paidBooking();
    const [a, b] = await Promise.all([
      cancelBookingAsStaff({ bookingId: booking.id }),
      cancelBookingAsStaff({ bookingId: booking.id }),
    ]);
    expect(a?.serverError).toBeUndefined();
    expect(b?.serverError).toBeUndefined();
    expect(mocks.refundsCreate).toHaveBeenCalledTimes(1);
    expect(await audits("BOOKING_CANCELLED", booking.id)).toHaveLength(1);
    expect(await audits("REFUND_REQUESTED", booking.id)).toHaveLength(1);
    const cancellations = mocks.enqueueBookingNotification.mock.calls.filter(
      ([job]) => job.type === "cancellation" && job.bookingId === booking.id,
    );
    expect(cancellations).toHaveLength(1);
  });
});

describe("concorrência de settleLateCancelledDeposit", () => {
  test('dois "refund" simultâneos no mesmo sinal retido: um único refunds.create', async () => {
    const booking = await paidBooking();
    // Cancelamento tardio feito pelo próprio cliente: sinal retido.
    await runWithPlatformScope(() =>
      db.booking.update({
        where: { id: booking.id },
        data: { status: "CANCELLED", cancelledAt: new Date(), cancelledBy: users.customer },
      }),
    );
    const [a, b] = await Promise.all([
      settleLateCancelledDeposit({ bookingId: booking.id, decision: "refund" }),
      settleLateCancelledDeposit({ bookingId: booking.id, decision: "refund" }),
    ]);
    expect(a?.serverError).toBeUndefined();
    expect(b?.serverError).toBeUndefined();
    expect(mocks.refundsCreate).toHaveBeenCalledTimes(1);
    expect(await audits("REFUND_REQUESTED", booking.id)).toHaveLength(1);
  });
});
