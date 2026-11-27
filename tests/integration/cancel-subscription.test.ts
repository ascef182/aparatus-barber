import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  host: "",
  sessionUserId: "",
  subscriptionsUpdate: vi.fn(),
  checkRateLimit: vi.fn(),
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: mocks.host }),
}));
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
// Stripe real (o webhook precisa de constructEvent), só subscriptions é espiado.
vi.mock("stripe", async (importOriginal) => {
  const mod = await importOriginal<typeof import("stripe")>();
  const Real = mod.default;
  class FakeStripe extends Real {
    constructor(...args: ConstructorParameters<typeof Real>) {
      super(...args);
      Object.defineProperty(this, "subscriptions", {
        value: { update: mocks.subscriptionsUpdate },
        configurable: true,
      });
    }
  }
  return { ...mod, default: FakeStripe };
});

import { prisma } from "@/lib/prisma";
import { db } from "@/lib/db";
import { getStripe } from "@/lib/stripe";
import { runWithPlatformScope } from "@/lib/tenant-context";
import { cancelSubscription, resumeSubscription } from "@/app/_actions/cancel-subscription";
import { POST as billingWebhook } from "@/app/api/stripe/billing/webhook/route";

const SECRET = "whsec_test_cancel_subscription";
process.env.STRIPE_SECRET_KEY ||= "sk_test_fake";
process.env.STRIPE_BILLING_WEBHOOK_SECRET = SECRET;

const suffix = randomUUID().slice(0, 8);
const org = { id: randomUUID(), slug: `cnc-${suffix}`, sub: `sub_${suffix}_main` };
const noSubOrg = { id: randomUUID(), slug: `cnc-nosub-${suffix}` };
const otherOrg = { id: randomUUID(), slug: `cnc-other-${suffix}` };
const users = {
  owner: randomUUID(),
  manager: randomUUID(),
  reception: randomUUID(),
  professional: randomUUID(),
  noSubOwner: randomUUID(),
  outsider: randomUUID(),
};
const rootDomain = process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "localhost:3000";
const eventIds: string[] = [];

beforeAll(async () => {
  await prisma.organization.createMany({
    data: [
      { id: org.id, slug: org.slug, name: "Cancel Org", stripeSubscriptionId: org.sub, subscriptionPlan: "EQUIPE", subscriptionStatus: "ACTIVE" },
      { id: noSubOrg.id, slug: noSubOrg.slug, name: "NoSub Org" },
      { id: otherOrg.id, slug: otherOrg.slug, name: "Other Org", stripeSubscriptionId: `sub_${suffix}_other` },
    ],
  });
  await prisma.user.createMany({
    data: Object.values(users).map((id) => ({ id, name: "U", email: `${id}@example.com` })),
  });
  await prisma.member.createMany({
    data: [
      { id: randomUUID(), organizationId: org.id, userId: users.owner, role: "owner" },
      { id: randomUUID(), organizationId: org.id, userId: users.manager, role: "manager" },
      { id: randomUUID(), organizationId: org.id, userId: users.reception, role: "reception" },
      { id: randomUUID(), organizationId: org.id, userId: users.professional, role: "professional" },
      { id: randomUUID(), organizationId: noSubOrg.id, userId: users.noSubOwner, role: "owner" },
      { id: randomUUID(), organizationId: otherOrg.id, userId: users.outsider, role: "owner" },
    ],
  });
});

afterAll(async () => {
  const orgIds = [org.id, noSubOrg.id, otherOrg.id];
  // auditLog é append-only para app_runtime e sem FK para a org: limpeza via role owner.
  const owner = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
  });
  try {
    await owner.auditLog.deleteMany({ where: { organizationId: { in: orgIds } } });
    await owner.stripeEvent.deleteMany({ where: { id: { in: eventIds } } });
  } finally {
    await owner.$disconnect();
  }
  await prisma.member.deleteMany({ where: { organizationId: { in: orgIds } } });
  await prisma.user.deleteMany({ where: { id: { in: Object.values(users) } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
  await prisma.$disconnect();
});

beforeEach(() => {
  mocks.host = `${org.slug}.${rootDomain}`;
  mocks.sessionUserId = users.owner;
  mocks.subscriptionsUpdate.mockResolvedValue({ cancel_at_period_end: true });
  mocks.checkRateLimit.mockResolvedValue({ allowed: true, remaining: 4 });
});
afterEach(() => vi.clearAllMocks());

const audit = (action: string) =>
  runWithPlatformScope(() => db.auditLog.findMany({ where: { organizationId: org.id, action } }));

describe("cancelSubscription", () => {
  test("usa a stripeSubscriptionId da org do host, nunca do input, e não grava cancelAtPeriodEnd", async () => {
    const result = await cancelSubscription({ subscriptionId: "sub_attacker" } as never);
    expect(result?.serverError).toBeUndefined();
    expect(result?.data).toEqual({ cancelAtPeriodEnd: true });
    expect(mocks.subscriptionsUpdate).toHaveBeenCalledWith(org.sub, { cancel_at_period_end: true });
    const reloaded = await prisma.organization.findUniqueOrThrow({ where: { id: org.id } });
    expect(reloaded.cancelAtPeriodEnd).toBe(false);
  });

  test("grava audit SUBSCRIPTION_CANCEL_REQUESTED com organizationId", async () => {
    await cancelSubscription();
    const rows = await audit("SUBSCRIPTION_CANCEL_REQUESTED");
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0].organizationId).toBe(org.id);
  });

  test("chamada repetida é idempotente", async () => {
    const first = await cancelSubscription();
    const second = await cancelSubscription();
    expect(first?.serverError).toBeUndefined();
    expect(second?.serverError).toBeUndefined();
    expect(second?.data).toEqual({ cancelAtPeriodEnd: true });
  });

  test("rate limit por org: chave cancel-subscription:{orgId}, 5 por hora", async () => {
    await cancelSubscription();
    expect(mocks.checkRateLimit).toHaveBeenCalledWith(`cancel-subscription:${org.id}`, {
      windowSeconds: 3600,
      max: 5,
    });
  });

  test("rate limit estourado bloqueia sem chamar o Stripe", async () => {
    mocks.checkRateLimit.mockResolvedValue({ allowed: false, remaining: 0 });
    const result = await cancelSubscription();
    expect(result?.serverError).toBeTruthy();
    expect(mocks.subscriptionsUpdate).not.toHaveBeenCalled();
  });

  test("sem assinatura: Nenhuma assinatura encontrada.", async () => {
    mocks.host = `${noSubOrg.slug}.${rootDomain}`;
    mocks.sessionUserId = users.noSubOwner;
    const result = await cancelSubscription();
    expect(result?.serverError).toBe("Nenhuma assinatura encontrada.");
    expect(mocks.subscriptionsUpdate).not.toHaveBeenCalled();
  });

  test.each(["manager", "reception", "professional"] as const)("%s não tem permissão", async (role) => {
    mocks.sessionUserId = users[role];
    const result = await cancelSubscription();
    expect(result?.serverError).toBe("Sem permissão para esta ação.");
    expect(mocks.subscriptionsUpdate).not.toHaveBeenCalled();
  });

  test("owner de outro tenant não opera neste host", async () => {
    mocks.sessionUserId = users.outsider;
    const result = await cancelSubscription();
    expect(result?.serverError).toBe("Sem acesso a esta organização.");
    expect(mocks.subscriptionsUpdate).not.toHaveBeenCalled();
  });
});

describe("resumeSubscription", () => {
  test("envia cancel_at_period_end:false com a subscription da org e grava audit", async () => {
    mocks.subscriptionsUpdate.mockResolvedValue({ cancel_at_period_end: false });
    const result = await resumeSubscription();
    expect(result?.data).toEqual({ cancelAtPeriodEnd: false });
    expect(mocks.subscriptionsUpdate).toHaveBeenCalledWith(org.sub, { cancel_at_period_end: false });
    const rows = await audit("SUBSCRIPTION_RESUMED");
    expect(rows[0]?.organizationId).toBe(org.id);
  });

  test("manager e outsider são negados", async () => {
    mocks.sessionUserId = users.manager;
    expect((await resumeSubscription())?.serverError).toBe("Sem permissão para esta ação.");
    mocks.sessionUserId = users.outsider;
    expect((await resumeSubscription())?.serverError).toBe("Sem acesso a esta organização.");
    expect(mocks.subscriptionsUpdate).not.toHaveBeenCalled();
  });

  test("sem assinatura: Nenhuma assinatura encontrada.", async () => {
    mocks.host = `${noSubOrg.slug}.${rootDomain}`;
    mocks.sessionUserId = users.noSubOwner;
    expect((await resumeSubscription())?.serverError).toBe("Nenhuma assinatura encontrada.");
  });
});

describe("webhook espelha cancel_at_period_end", () => {
  async function send(cancelAtPeriodEnd: boolean) {
    const id = `evt_${randomUUID()}`;
    eventIds.push(id);
    const body = JSON.stringify({
      id,
      type: "customer.subscription.updated",
      data: {
        object: {
          id: org.sub,
          status: "active",
          cancel_at_period_end: cancelAtPeriodEnd,
          metadata: { organizationId: org.id, plan: "EQUIPE" },
          items: { data: [{ current_period_end: Math.floor(Date.now() / 1000) + 30 * 86400 }] },
        },
      },
    });
    const signature = getStripe().webhooks.generateTestHeaderString({ payload: body, secret: SECRET });
    return billingWebhook(
      new Request("http://localhost/api/stripe/billing/webhook", {
        method: "POST",
        body,
        headers: { "stripe-signature": signature },
      }),
    );
  }
  const flag = async () =>
    (await prisma.organization.findUniqueOrThrow({ where: { id: org.id } })).cancelAtPeriodEnd;

  test("true grava e false (retomada) desmarca", async () => {
    expect((await send(true)).status).toBe(200);
    expect(await flag()).toBe(true);
    expect((await send(false)).status).toBe(200);
    expect(await flag()).toBe(false);
  });
});
