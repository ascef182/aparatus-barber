import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { deleteRefundClaimsForOrgs } from "../helpers/db";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

/**
 * Cliente cancela o hold PENDING_PAYMENT com o Checkout ainda aberto:
 * - o cancelamento expira a sessão na conta conectada (best effort);
 * - se o pagamento completar mesmo assim, o webhook registra o pagamento na
 *   reserva cancelada e pede o reembolso uma única vez.
 */

const mocks = vi.hoisted(() => ({
  refundsCreate: vi.fn(),
  sessionsExpire: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/notifications", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/notifications")>()),
  enqueueBookingNotification: vi.fn(async () => undefined),
  enqueueBookingReminder: vi.fn(async () => undefined),
}));
vi.mock("stripe", async (importOriginal) => {
  const mod = await importOriginal<typeof import("stripe")>();
  const Real = mod.default;
  class FakeStripe extends Real {
    constructor(...args: ConstructorParameters<typeof Real>) {
      super(...args);
      Object.defineProperty(this, "refunds", { value: { create: mocks.refundsCreate }, configurable: true });
      Object.defineProperty(this, "checkout", {
        value: { sessions: { expire: mocks.sessionsExpire } },
        configurable: true,
      });
    }
  }
  return { ...mod, default: FakeStripe };
});

import { prisma } from "@/lib/prisma";
import { db } from "@/lib/db";
import { getStripe } from "@/lib/stripe";
import { runWithPlatformScope, runWithTenant } from "@/lib/tenant-context";
import { cancelBookingForCustomer } from "@/lib/services/booking-service";
import { POST as connectWebhook } from "@/app/api/stripe/connect/webhook/route";

process.env.STRIPE_SECRET_KEY ||= "sk_test_fake";
const CONNECT_SECRET = "whsec_test_hold_cancel";
process.env.STRIPE_CONNECT_WEBHOOK_SECRET = CONNECT_SECRET;

const suffix = randomUUID().slice(0, 8);
const org = { id: randomUUID(), slug: `hold-${suffix}`, acct: `acct_hold_${suffix}` };
const customerUserId = randomUUID();
let base: { locationId: string; staffId: string; serviceId: string; customerId: string };
let slot = 0;

beforeAll(async () => {
  await prisma.organization.create({
    data: { id: org.id, slug: org.slug, name: "Hold Org", stripeConnectAccountId: org.acct },
  });
  await prisma.user.create({ data: { id: customerUserId, name: "C", email: `${customerUserId}@example.com` } });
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
    await deleteRefundClaimsForOrgs(owner, [org.id]);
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
  await prisma.user.deleteMany({ where: { id: customerUserId } });
  await prisma.organization.deleteMany({ where: { id: org.id } });
  await prisma.$disconnect();
});

beforeEach(() => {
  mocks.refundsCreate.mockImplementation(async (params: { amount: number }) => ({
    id: `re_${randomUUID().slice(0, 8)}`,
    status: "pending",
    amount: params.amount,
  }));
  mocks.sessionsExpire.mockResolvedValue({ id: "cs", status: "expired" });
});
afterEach(() => vi.clearAllMocks());

async function pendingHold() {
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
        status: "PENDING_PAYMENT",
        priceInCents: 6000,
        paymentMode: "DEPOSIT",
        paymentStatus: "PENDING",
        onlinePaymentAmountInCents: 3000,
        paymentReceivedInCents: 0,
        expiresAt: new Date(Date.now() + 30 * 60_000),
        stripeCheckoutSessionId: `cs_${randomUUID().replaceAll("-", "")}`,
      },
    }),
  );
}

function completedEvent(eventId: string, bookingId: string, sessionId: string, paymentIntentId: string) {
  const body = JSON.stringify({
    id: eventId,
    type: "checkout.session.completed",
    account: org.acct,
    data: { object: { id: sessionId, payment_intent: paymentIntentId, metadata: { bookingId } } },
  });
  const signature = getStripe().webhooks.generateTestHeaderString({ payload: body, secret: CONNECT_SECRET });
  return connectWebhook(
    new Request("http://localhost/api/stripe/connect/webhook", {
      method: "POST",
      body,
      headers: { "stripe-signature": signature },
    }),
  );
}

const reload = (id: string) => runWithPlatformScope(() => db.booking.findUniqueOrThrow({ where: { id } }));
const audits = (action: string, entityId: string) =>
  runWithPlatformScope(() => db.auditLog.findMany({ where: { action, entityId } }));

describe("cancelar hold PENDING_PAYMENT com Checkout aberto", () => {
  test("expira a sessão na conta conectada", async () => {
    const hold = await pendingHold();
    await runWithTenant(org.id, () => cancelBookingForCustomer(hold.id, base.customerId, customerUserId));
    expect(mocks.sessionsExpire).toHaveBeenCalledTimes(1);
    expect(mocks.sessionsExpire).toHaveBeenCalledWith(hold.stripeCheckoutSessionId, {}, { stripeAccount: org.acct });
    expect((await reload(hold.id)).status).toBe("CANCELLED");
  });

  test("falha ao expirar não derruba o cancelamento", async () => {
    mocks.sessionsExpire.mockRejectedValueOnce(new Error("session already complete"));
    const hold = await pendingHold();
    const cancelled = await runWithTenant(org.id, () =>
      cancelBookingForCustomer(hold.id, base.customerId, customerUserId),
    );
    expect(cancelled.status).toBe("CANCELLED");
    expect(await audits("BOOKING_CANCELLED", hold.id)).toHaveLength(1);
  });

  test("pagamento completa depois do cancelamento: registra e reembolsa uma vez, idempotente no retry", async () => {
    const hold = await pendingHold();
    await runWithTenant(org.id, () => cancelBookingForCustomer(hold.id, base.customerId, customerUserId));
    const pi = `pi_${randomUUID().replaceAll("-", "")}`;

    const first = await completedEvent(`evt_${randomUUID()}`, hold.id, hold.stripeCheckoutSessionId!, pi);
    expect(first.status).toBe(200);
    const after = await reload(hold.id);
    expect(after.status).toBe("CANCELLED");
    expect(after.paymentStatus).toBe("PAID");
    expect(after.stripePaymentIntentId).toBe(pi);
    expect(after.paymentReceivedInCents).toBe(3000);
    // O webhook de refund continua sendo o único escritor do total reembolsado.
    expect(after.refundedAmountInCents).toBe(0);
    expect(mocks.refundsCreate).toHaveBeenCalledTimes(1);
    expect(mocks.refundsCreate).toHaveBeenCalledWith(
      { payment_intent: pi, amount: 3000 },
      { stripeAccount: org.acct, idempotencyKey: `refund-booking-${hold.id}-3000` },
    );
    const [captured] = await audits("PAYMENT_CAPTURED", hold.id);
    expect(captured.organizationId).toBe(org.id);
    expect(await audits("REFUND_REQUESTED", hold.id)).toHaveLength(1);

    // Retry do Stripe com OUTRO event.id para a mesma sessão: nada novo.
    const retry = await completedEvent(`evt_${randomUUID()}`, hold.id, hold.stripeCheckoutSessionId!, pi);
    expect(retry.status).toBe(200);
    expect(mocks.refundsCreate).toHaveBeenCalledTimes(1);
    expect(await audits("PAYMENT_CAPTURED", hold.id)).toHaveLength(1);
  });

  test("sessão de outra reserva (sessionId não bate) não mexe na cancelada", async () => {
    const hold = await pendingHold();
    await runWithTenant(org.id, () => cancelBookingForCustomer(hold.id, base.customerId, customerUserId));
    await completedEvent(`evt_${randomUUID()}`, hold.id, `cs_other_${suffix}`, `pi_${randomUUID().replaceAll("-", "")}`);
    const after = await reload(hold.id);
    expect(after.paymentStatus).toBe("PENDING");
    expect(after.stripePaymentIntentId).toBeNull();
    expect(mocks.refundsCreate).not.toHaveBeenCalled();
  });
});
