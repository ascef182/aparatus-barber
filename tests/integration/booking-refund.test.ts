import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { deleteRefundClaimsForOrgs } from "../helpers/db";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  refundsCreate: vi.fn(),
  captureException: vi.fn(),
  // Falhas não-Stripe injetáveis no passo de reembolso (default: delega ao real).
  claimStripeEvent: vi.fn(),
  markStripeEventProcessed: vi.fn(),
  enqueueBookingNotification: vi.fn(),
}));

vi.mock("@/lib/services/stripe-event-service", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/services/stripe-event-service")>();
  mocks.claimStripeEvent.mockImplementation(mod.claimStripeEvent);
  mocks.markStripeEventProcessed.mockImplementation(mod.markStripeEventProcessed);
  return {
    ...mod,
    claimStripeEvent: (...args: Parameters<typeof mod.claimStripeEvent>) => mocks.claimStripeEvent(...args),
    markStripeEventProcessed: (...args: Parameters<typeof mod.markStripeEventProcessed>) =>
      mocks.markStripeEventProcessed(...args),
  };
});
vi.mock("@/lib/notifications", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/notifications")>();
  mocks.enqueueBookingNotification.mockImplementation(mod.enqueueBookingNotification);
  return {
    ...mod,
    enqueueBookingNotification: (...args: Parameters<typeof mod.enqueueBookingNotification>) =>
      mocks.enqueueBookingNotification(...args),
  };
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
vi.mock("@sentry/nextjs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sentry/nextjs")>()),
  captureException: mocks.captureException,
}));

import { prisma } from "@/lib/prisma";
import { db } from "@/lib/db";
import { runWithPlatformScope, runWithTenant } from "@/lib/tenant-context";
import {
  applyRefundToBooking,
  cancelBooking,
  cancelBookingForCustomer,
} from "@/lib/services/booking-service";
import {
  refundBookingPayment,
  settleLateCancelledDeposit,
} from "@/lib/services/booking-refund-service";
import { BookingCancelError } from "@/lib/services/booking-errors";

process.env.STRIPE_SECRET_KEY ||= "sk_test_fake";

const suffix = randomUUID().slice(0, 8);
const org = { id: randomUUID(), slug: `rfnd-${suffix}`, acct: `acct_rfnd_${suffix}` };
const otherOrg = { id: randomUUID(), slug: `rfnd-other-${suffix}` };
const customerUserId = randomUUID();
const staffUserId = randomUUID();
let locationId: string;
let staffId: string;
let serviceId: string;
let customerId: string;
let slot = 0;

beforeAll(async () => {
  await prisma.organization.createMany({
    data: [
      { id: org.id, slug: org.slug, name: "Refund Org", stripeConnectAccountId: org.acct },
      { id: otherOrg.id, slug: otherOrg.slug, name: "Other Refund Org" },
    ],
  });
  await prisma.user.createMany({
    data: [
      { id: customerUserId, name: "Cliente", email: `c-${customerUserId}@example.com` },
      { id: staffUserId, name: "Staff", email: `s-${staffUserId}@example.com` },
    ],
  });
  await runWithPlatformScope(async () => {
    const location = await db.location.create({
      data: { organizationId: org.id, name: "Filial", addressLine1: "Rua 1", postalCode: "00000", city: "SP" },
    });
    locationId = location.id;
    const staff = await db.staff.create({ data: { organizationId: org.id, locationId, displayName: "Ana" } });
    staffId = staff.id;
    const service = await db.service.create({
      data: { organizationId: org.id, name: "Corte", durationMinutes: 30, priceInCents: 6000, paymentMode: "DEPOSIT", depositPercent: 50 },
    });
    serviceId = service.id;
    const customer = await db.customer.create({
      data: { organizationId: org.id, name: "Cliente", email: `c-${customerUserId}@example.com`, userId: customerUserId },
    });
    customerId = customer.id;
  });
});

afterAll(async () => {
  const owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  try {
    await owner.auditLog.deleteMany({ where: { organizationId: { in: [org.id, otherOrg.id] } } });
    await deleteRefundClaimsForOrgs(owner, [org.id, otherOrg.id]);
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
  await prisma.organization.deleteMany({ where: { id: { in: [org.id, otherOrg.id] } } });
  await prisma.$disconnect();
});

beforeEach(() => {
  mocks.refundsCreate.mockImplementation(async (params: { amount: number }) => ({
    id: `re_${randomUUID().slice(0, 8)}`,
    status: "succeeded",
    amount: params.amount,
  }));
});
// clearAllMocks preserva as implementações (delegação ao real); só os
// mockXOnce de cada teste são consumidos/limpos.
afterEach(() => vi.clearAllMocks());

/** Booking pago online (sinal de 3000), começando `hoursAhead` horas a partir de agora. */
async function paidBooking(hoursAhead: number, overrides: Record<string, unknown> = {}) {
  slot += 1;
  // 31min por slot: nunca sobrepõe (booking_no_overlap) e ~20 slots ainda cabem em 2h+10h < 24h.
  const startAt = new Date(Date.now() + hoursAhead * 3_600_000 + slot * 31 * 60_000);
  return runWithPlatformScope(() =>
    db.booking.create({
      data: {
        organizationId: org.id,
        locationId,
        staffId,
        serviceId,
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
        ...overrides,
      },
    }),
  );
}

const audits = (action: string, entityId: string) =>
  runWithPlatformScope(() => db.auditLog.findMany({ where: { action, entityId } }));
const reload = (id: string) => runWithPlatformScope(() => db.booking.findUniqueOrThrow({ where: { id } }));

describe("cancelBooking -> reembolso automático", () => {
  test("staff cancela reserva PAID: refunds.create com PI, valor, conta conectada e chave idempotente", async () => {
    const booking = await paidBooking(2); // dentro da janela: staff devolve mesmo assim
    await runWithTenant(org.id, () => cancelBooking(booking.id, staffUserId));

    expect(mocks.refundsCreate).toHaveBeenCalledTimes(1);
    expect(mocks.refundsCreate).toHaveBeenCalledWith(
      { payment_intent: booking.stripePaymentIntentId, amount: 3000 },
      { stripeAccount: org.acct, idempotencyKey: `refund-booking-${booking.id}-3000` },
    );
    const [requested] = await audits("REFUND_REQUESTED", booking.id);
    expect(requested.organizationId).toBe(org.id);
    expect(requested.actorId).toBe(staffUserId);
    expect(requested.metadata).toMatchObject({ amountInCents: 3000 });
    // O webhook é o único escritor do total reembolsado.
    const after = await reload(booking.id);
    expect(after.status).toBe("CANCELLED");
    expect(after.refundedAmountInCents).toBe(0);
  });

  test("cancelar duas vezes não gera segundo refund", async () => {
    const booking = await paidBooking(48);
    await runWithTenant(org.id, () => cancelBooking(booking.id, staffUserId));
    await runWithTenant(org.id, () => cancelBooking(booking.id, staffUserId));
    expect(mocks.refundsCreate).toHaveBeenCalledTimes(1);
    expect(await audits("BOOKING_CANCELLED", booking.id)).toHaveLength(1);
  });

  test("cliente cancela fora da janela: reembolso automático de 100%", async () => {
    const booking = await paidBooking(48);
    await runWithTenant(org.id, () => cancelBookingForCustomer(booking.id, customerId, customerUserId));
    expect(mocks.refundsCreate).toHaveBeenCalledWith(
      { payment_intent: booking.stripePaymentIntentId, amount: 3000 },
      expect.objectContaining({ idempotencyKey: `refund-booking-${booking.id}-3000` }),
    );
  });

  test("cliente cancela dentro da janela: sinal retido mesmo com taxa 0 (default), sem Stripe", async () => {
    const booking = await paidBooking(2);
    const cancelled = await runWithTenant(org.id, () =>
      cancelBookingForCustomer(booking.id, customerId, customerUserId),
    );
    expect(mocks.refundsCreate).not.toHaveBeenCalled();
    expect(cancelled.status).toBe("CANCELLED");
    // feeValue default = 0: a retenção do sinal não depende da taxa.
    expect(cancelled.cancellationFeeInCents).toBe(0);
  });

  test("falha do Stripe: reserva continua CANCELLED, audit REFUND_FAILED, Sentry, sem lançar", async () => {
    mocks.refundsCreate.mockRejectedValueOnce(new Error("stripe down"));
    const booking = await paidBooking(48);
    await expect(runWithTenant(org.id, () => cancelBooking(booking.id, staffUserId))).resolves.toMatchObject({
      status: "CANCELLED",
    });
    expect((await reload(booking.id)).status).toBe("CANCELLED");
    const [failed] = await audits("REFUND_FAILED", booking.id);
    expect(failed.organizationId).toBe(org.id);
    expect(failed.actorId).toBe(staffUserId);
    expect(mocks.captureException).toHaveBeenCalledTimes(1);
    expect(await audits("REFUND_REQUESTED", booking.id)).toHaveLength(0);
  });

  test("claimStripeEvent lança (DB): cancelBooking resolve, CANCELLED, notificação e BOOKING_CANCELLED seguem", async () => {
    mocks.claimStripeEvent.mockRejectedValueOnce(new Error("db connection lost"));
    const booking = await paidBooking(48);
    await expect(runWithTenant(org.id, () => cancelBooking(booking.id, staffUserId))).resolves.toMatchObject({
      status: "CANCELLED",
    });
    expect(mocks.refundsCreate).not.toHaveBeenCalled();
    expect((await reload(booking.id)).status).toBe("CANCELLED");
    expect(mocks.enqueueBookingNotification).toHaveBeenCalledWith({ bookingId: booking.id, type: "cancellation" });
    expect(await audits("BOOKING_CANCELLED", booking.id)).toHaveLength(1);
    expect(await audits("REFUND_FAILED", booking.id)).toHaveLength(1);
    expect(mocks.captureException).toHaveBeenCalledTimes(1);
  });

  test("markStripeEventProcessed lança após refund OK: cancelBooking resolve e efeitos colaterais seguem", async () => {
    mocks.markStripeEventProcessed.mockRejectedValueOnce(new Error("db write failed"));
    const booking = await paidBooking(48);
    await expect(runWithTenant(org.id, () => cancelBooking(booking.id, staffUserId))).resolves.toMatchObject({
      status: "CANCELLED",
    });
    expect(mocks.refundsCreate).toHaveBeenCalledTimes(1);
    expect((await reload(booking.id)).status).toBe("CANCELLED");
    expect(mocks.enqueueBookingNotification).toHaveBeenCalledWith({ bookingId: booking.id, type: "cancellation" });
    expect(await audits("BOOKING_CANCELLED", booking.id)).toHaveLength(1);
    // O dinheiro saiu: a trilha registra REFUND_REQUESTED, não REFUND_FAILED.
    expect(await audits("REFUND_REQUESTED", booking.id)).toHaveLength(1);
    expect(await audits("REFUND_FAILED", booking.id)).toHaveLength(0);
    expect(mocks.captureException).toHaveBeenCalledTimes(1);
  });

  test("reserva sem pagamento online não chama o Stripe", async () => {
    const booking = await paidBooking(48, {
      paymentMode: "ON_SITE",
      paymentStatus: "NONE",
      onlinePaymentAmountInCents: 0,
      paymentReceivedInCents: 0,
      stripePaymentIntentId: null,
    });
    await runWithTenant(org.id, () => cancelBooking(booking.id, staffUserId));
    expect(mocks.refundsCreate).not.toHaveBeenCalled();
  });

  test("booking de outra org nunca é lido (isolamento de tenant)", async () => {
    const booking = await paidBooking(48);
    await expect(runWithTenant(otherOrg.id, () => cancelBooking(booking.id, staffUserId))).rejects.toThrow();
    await expect(runWithTenant(otherOrg.id, () => refundBookingPayment(booking.id, 3000))).resolves.toEqual({
      refunded: false,
    });
    expect(mocks.refundsCreate).not.toHaveBeenCalled();
    expect((await reload(booking.id)).status).toBe("CONFIRMED");
  });
});

describe("cancelBooking: allow-list de status", () => {
  test.each([
    ["PENDING_PAYMENT", { status: "PENDING_PAYMENT", paymentStatus: "PENDING", paymentReceivedInCents: 0, stripePaymentIntentId: null }],
    ["PENDING", { status: "PENDING" }],
    ["CONFIRMED", { status: "CONFIRMED" }],
  ])("%s futuro pode ser cancelado", async (_label, overrides) => {
    const booking = await paidBooking(48, overrides);
    const cancelled = await runWithTenant(org.id, () => cancelBooking(booking.id, staffUserId));
    expect(cancelled.status).toBe("CANCELLED");
  });

  test.each(["COMPLETED", "NO_SHOW"] as const)(
    "%s com início no futuro é recusado: sem cancelamento, sem reembolso",
    async (status) => {
      const booking = await paidBooking(48, { status });
      const attempt = runWithTenant(org.id, () => cancelBooking(booking.id, staffUserId));
      await expect(attempt).rejects.toBeInstanceOf(BookingCancelError);
      await expect(
        runWithTenant(org.id, () => cancelBooking(booking.id, staffUserId)),
      ).rejects.toThrow("Esta reserva não pode mais ser cancelada.");
      const after = await reload(booking.id);
      expect(after.status).toBe(status);
      expect(after.cancelledAt).toBeNull();
      expect(mocks.refundsCreate).not.toHaveBeenCalled();
      expect(await audits("BOOKING_CANCELLED", booking.id)).toHaveLength(0);
    },
  );

  test("CANCELLED continua no-op idempotente", async () => {
    const booking = await paidBooking(48, { status: "CANCELLED", cancelledAt: new Date(), cancelledBy: staffUserId });
    const again = await runWithTenant(org.id, () => cancelBooking(booking.id, staffUserId));
    expect(again.status).toBe("CANCELLED");
    expect(mocks.refundsCreate).not.toHaveBeenCalled();
    expect(await audits("BOOKING_CANCELLED", booking.id)).toHaveLength(0);
  });
});

describe("refundBookingPayment", () => {
  test("valor acima do saldo reembolsável é recusado (nunca confia no valor recebido)", async () => {
    const booking = await paidBooking(48, { status: "CANCELLED", cancelledAt: new Date() });
    await expect(runWithTenant(org.id, () => refundBookingPayment(booking.id, 3001))).resolves.toEqual({
      refunded: false,
    });
    await expect(runWithTenant(org.id, () => refundBookingPayment(booking.id, 0))).resolves.toEqual({
      refunded: false,
    });
    expect(mocks.refundsCreate).not.toHaveBeenCalled();
  });

  test("paymentStatus PENDING não reembolsa", async () => {
    const booking = await paidBooking(48, { paymentStatus: "PENDING", status: "CANCELLED" });
    await expect(runWithTenant(org.id, () => refundBookingPayment(booking.id, 3000))).resolves.toEqual({
      refunded: false,
    });
    expect(mocks.refundsCreate).not.toHaveBeenCalled();
  });

  test("após falha, nova tentativa do mesmo valor volta a chamar o Stripe", async () => {
    mocks.refundsCreate.mockRejectedValueOnce(new Error("timeout"));
    const booking = await paidBooking(48, { status: "CANCELLED", cancelledAt: new Date() });
    await expect(runWithTenant(org.id, () => refundBookingPayment(booking.id, 3000))).resolves.toEqual({
      refunded: false,
    });
    await expect(runWithTenant(org.id, () => refundBookingPayment(booking.id, 3000))).resolves.toEqual({
      refunded: true,
    });
    expect(mocks.refundsCreate).toHaveBeenCalledTimes(2);
  });
});

describe("settleLateCancelledDeposit (service)", () => {
  async function lateCustomerCancelled() {
    const booking = await paidBooking(2);
    await runWithTenant(org.id, () => cancelBookingForCustomer(booking.id, customerId, customerUserId));
    vi.clearAllMocks();
    return booking;
  }

  test('"refund" chama refunds.create com o saldo e chave idempotente', async () => {
    const booking = await lateCustomerCancelled();
    const result = await runWithTenant(org.id, () => settleLateCancelledDeposit(booking.id, "refund", staffUserId));
    expect(result).toEqual({ outcome: "refunded", refundedInCents: 3000 });
    expect(mocks.refundsCreate).toHaveBeenCalledWith(
      { payment_intent: booking.stripePaymentIntentId, amount: 3000 },
      { stripeAccount: org.acct, idempotencyKey: `refund-booking-${booking.id}-3000` },
    );
  });

  test('"keep" não chama o Stripe e grava DEPOSIT_RETAINED; depois "refund" ainda funciona', async () => {
    const booking = await lateCustomerCancelled();
    const kept = await runWithTenant(org.id, () => settleLateCancelledDeposit(booking.id, "keep", staffUserId));
    expect(kept).toEqual({ outcome: "kept", refundedInCents: 0 });
    expect(mocks.refundsCreate).not.toHaveBeenCalled();
    const [retained] = await audits("DEPOSIT_RETAINED", booking.id);
    expect(retained.organizationId).toBe(org.id);
    expect(retained.actorId).toBe(staffUserId);

    const refunded = await runWithTenant(org.id, () => settleLateCancelledDeposit(booking.id, "refund", staffUserId));
    expect(refunded).toEqual({ outcome: "refunded", refundedInCents: 3000 });
    expect(mocks.refundsCreate).toHaveBeenCalledTimes(1);
  });

  test('"refund" duas vezes não duplica (mesmo antes do webhook chegar)', async () => {
    const booking = await lateCustomerCancelled();
    await runWithTenant(org.id, () => settleLateCancelledDeposit(booking.id, "refund", staffUserId));
    const second = await runWithTenant(org.id, () => settleLateCancelledDeposit(booking.id, "refund", staffUserId));
    expect(second).toEqual({ outcome: "already_requested", refundedInCents: 0 });
    expect(mocks.refundsCreate).toHaveBeenCalledTimes(1);
  });

  test("depois que o webhook registra o reembolso total, não há saldo e não chama o Stripe", async () => {
    const booking = await lateCustomerCancelled();
    await applyRefundToBooking(booking.stripePaymentIntentId!, {
      id: `re_${randomUUID().slice(0, 8)}`,
      status: "succeeded",
      amountInCents: 1000,
    });
    // Saldo agora 2000: valor e chave mudam, total nunca passa do pago.
    const result = await runWithTenant(org.id, () => settleLateCancelledDeposit(booking.id, "refund", staffUserId));
    expect(result).toEqual({ outcome: "refunded", refundedInCents: 2000 });
    expect(mocks.refundsCreate).toHaveBeenCalledWith(
      { payment_intent: booking.stripePaymentIntentId, amount: 2000 },
      expect.objectContaining({ idempotencyKey: `refund-booking-${booking.id}-2000` }),
    );
    await applyRefundToBooking(booking.stripePaymentIntentId!, {
      id: `re_${randomUUID().slice(0, 8)}`,
      status: "succeeded",
      amountInCents: 2000,
    });
    vi.clearAllMocks();
    const again = await runWithTenant(org.id, () => settleLateCancelledDeposit(booking.id, "refund", staffUserId));
    expect(again).toEqual({ outcome: "nothing_to_refund", refundedInCents: 0 });
    expect(mocks.refundsCreate).not.toHaveBeenCalled();
    const after = await reload(booking.id);
    expect(after.refundedAmountInCents).toBe(3000);
    expect(after.paymentStatus).toBe("REFUNDED");
  });

  test("reserva não cancelada: Reserva não encontrada. (refund e keep)", async () => {
    const active = await paidBooking(2);
    for (const decision of ["refund", "keep"] as const) {
      await expect(runWithTenant(org.id, () => settleLateCancelledDeposit(active.id, decision, staffUserId))).rejects.toThrow(
        "Reserva não encontrada.",
      );
    }
    expect(mocks.refundsCreate).not.toHaveBeenCalled();
  });

  test("saldo devido (staff ou cliente na janela grátis) não pode ser retido; refund já pedido responde already_requested", async () => {
    const byStaff = await paidBooking(2);
    await runWithTenant(org.id, () => cancelBooking(byStaff.id, staffUserId));
    const early = await paidBooking(48);
    await runWithTenant(org.id, () => cancelBookingForCustomer(early.id, customerId, customerUserId));
    vi.clearAllMocks();

    for (const id of [byStaff.id, early.id]) {
      await expect(runWithTenant(org.id, () => settleLateCancelledDeposit(id, "keep", staffUserId))).rejects.toThrow(
        "Este valor é devido ao cliente e não pode ser retido.",
      );
      // O automático já pediu este valor: não chama o Stripe de novo nem finge sucesso.
      await expect(runWithTenant(org.id, () => settleLateCancelledDeposit(id, "refund", staffUserId))).resolves.toEqual({
        outcome: "already_requested",
        refundedInCents: 0,
      });
    }
    expect(mocks.refundsCreate).not.toHaveBeenCalled();
    expect(await audits("DEPOSIT_RETAINED", byStaff.id)).toHaveLength(0);
  });

  test.each([
    ["barbearia cancelou", () => staffUserId, 2],
    ["cliente cancelou na janela grátis", () => customerUserId, 48],
  ])("%s e o reembolso automático falhou: retry reembolsa o saldo uma vez só", async (_label, cancelledBy, hoursAhead) => {
    mocks.refundsCreate.mockRejectedValueOnce(new Error("stripe down"));
    const booking = await paidBooking(hoursAhead);
    await runWithTenant(org.id, () => cancelBooking(booking.id, cancelledBy()));
    expect(await audits("REFUND_FAILED", booking.id)).toHaveLength(1);
    vi.clearAllMocks();

    const retry = await runWithTenant(org.id, () => settleLateCancelledDeposit(booking.id, "refund", staffUserId));
    expect(retry).toEqual({ outcome: "refunded", refundedInCents: 3000 });
    expect(mocks.refundsCreate).toHaveBeenCalledTimes(1);
    expect(mocks.refundsCreate).toHaveBeenCalledWith(
      { payment_intent: booking.stripePaymentIntentId, amount: 3000 },
      { stripeAccount: org.acct, idempotencyKey: `refund-booking-${booking.id}-3000` },
    );
    const [requested] = await audits("REFUND_REQUESTED", booking.id);
    expect(requested.actorId).toBe(staffUserId);
    expect(requested.organizationId).toBe(org.id);

    const again = await runWithTenant(org.id, () => settleLateCancelledDeposit(booking.id, "refund", staffUserId));
    expect(again).toEqual({ outcome: "already_requested", refundedInCents: 0 });
    expect(mocks.refundsCreate).toHaveBeenCalledTimes(1);
    // O webhook continua sendo o único escritor do total reembolsado.
    expect((await reload(booking.id)).refundedAmountInCents).toBe(0);
  });

  test("retry de saldo devido com PARTIALLY_REFUNDED reembolsa só o saldo", async () => {
    mocks.refundsCreate.mockRejectedValueOnce(new Error("stripe down"));
    const booking = await paidBooking(2);
    await runWithTenant(org.id, () => cancelBooking(booking.id, staffUserId));
    await applyRefundToBooking(booking.stripePaymentIntentId!, {
      id: `re_${randomUUID().slice(0, 8)}`,
      status: "succeeded",
      amountInCents: 1000,
    });
    vi.clearAllMocks();
    const retry = await runWithTenant(org.id, () => settleLateCancelledDeposit(booking.id, "refund", staffUserId));
    expect(retry).toEqual({ outcome: "refunded", refundedInCents: 2000 });
    expect(mocks.refundsCreate).toHaveBeenCalledWith(
      { payment_intent: booking.stripePaymentIntentId, amount: 2000 },
      expect.objectContaining({ idempotencyKey: `refund-booking-${booking.id}-2000` }),
    );
  });

  test("claim em andamento (outro pedido do mesmo valor rodando): in_progress, sem Stripe", async () => {
    const booking = await lateCustomerCancelled();
    mocks.claimStripeEvent.mockResolvedValueOnce("in_progress");
    const result = await runWithTenant(org.id, () => settleLateCancelledDeposit(booking.id, "refund", staffUserId));
    expect(result).toEqual({ outcome: "in_progress", refundedInCents: 0 });
    expect(mocks.refundsCreate).not.toHaveBeenCalled();
  });

  test('"refund" com falha do Stripe avisa o dono (lança mensagem segura) e grava REFUND_FAILED', async () => {
    const booking = await lateCustomerCancelled();
    mocks.refundsCreate.mockRejectedValueOnce(Object.assign(new Error("card declined for x@y.com"), { code: "charge_disputed" }));
    await expect(
      runWithTenant(org.id, () => settleLateCancelledDeposit(booking.id, "refund", staffUserId)),
    ).rejects.toThrow("Não foi possível reembolsar agora. Tente novamente em instantes.");
    const [failed] = await audits("REFUND_FAILED", booking.id);
    expect(failed.metadata).toEqual({ amountInCents: 3000, reason: "stripe_charge_disputed" });
    const reported = mocks.captureException.mock.calls[0][0] as Error;
    expect(reported.message).not.toContain("x@y.com");
  });

  test("reserva de outra org: Reserva não encontrada.", async () => {
    const booking = await lateCustomerCancelled();
    await expect(
      runWithTenant(otherOrg.id, () => settleLateCancelledDeposit(booking.id, "refund", staffUserId)),
    ).rejects.toThrow("Reserva não encontrada.");
    expect(mocks.refundsCreate).not.toHaveBeenCalled();
  });
});
