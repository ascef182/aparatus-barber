import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  host: "",
  sessionUserId: "",
  sessionsCreate: vi.fn(),
  customersCreate: vi.fn(),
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
vi.mock("stripe", () => {
  class StripeInvalidRequestError extends Error {}
  class Stripe {
    static errors = { StripeInvalidRequestError };
    checkout = { sessions: { create: mocks.sessionsCreate } };
    customers = { create: mocks.customersCreate };
  }
  return { default: Stripe };
});

import { prisma } from "@/lib/prisma";
import { db } from "@/lib/db";
import { runWithPlatformScope } from "@/lib/tenant-context";
import { createSubscriptionCheckout } from "@/app/_actions/create-subscription-checkout";

const suffix = randomUUID().slice(0, 8);
const org = { id: randomUUID(), slug: `chk-${suffix}` };
const otherOrg = { id: randomUUID(), slug: `chk-other-${suffix}` };
const ownerId = randomUUID();
const managerId = randomUUID();
const outsiderOwnerId = randomUUID();
const userIds = [ownerId, managerId, outsiderOwnerId];

beforeAll(async () => {
  process.env.STRIPE_SECRET_KEY = "sk_test_mock";
  await prisma.organization.createMany({
    data: [
      { ...org, name: "Checkout Org", stripeCustomerId: "cus_mock" },
      { ...otherOrg, name: "Other Org", stripeCustomerId: "cus_other" },
    ],
  });
  await prisma.user.createMany({
    data: userIds.map((id) => ({ id, name: "U", email: `${id}@example.com` })),
  });
  await prisma.member.createMany({
    data: [
      { id: randomUUID(), organizationId: org.id, userId: ownerId, role: "owner" },
      { id: randomUUID(), organizationId: org.id, userId: managerId, role: "manager" },
      { id: randomUUID(), organizationId: otherOrg.id, userId: outsiderOwnerId, role: "owner" },
    ],
  });
  await runWithPlatformScope(async () => {
    const location = await db.location.create({
      data: { organizationId: org.id, name: "Filial", addressLine1: "Str 1", postalCode: "10115", city: "Berlin" },
    });
    await db.staff.createMany({
      data: [
        { organizationId: org.id, locationId: location.id, displayName: "A" },
        { organizationId: org.id, locationId: location.id, displayName: "B" },
        { organizationId: org.id, locationId: location.id, displayName: "C" },
        // Inativo nao conta para a trava.
        { organizationId: org.id, locationId: location.id, displayName: "D", isActive: false },
      ],
    });
  });
});

afterAll(async () => {
  await prisma.staff.deleteMany({ where: { organizationId: org.id } });
  await prisma.location.deleteMany({ where: { organizationId: org.id } });
  await prisma.member.deleteMany({ where: { organizationId: { in: [org.id, otherOrg.id] } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.organization.deleteMany({ where: { id: { in: [org.id, otherOrg.id] } } });
  await prisma.$disconnect();
});

beforeEach(() => {
  mocks.host = `${org.slug}.${process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "localhost:3000"}`;
  mocks.sessionUserId = ownerId;
  mocks.sessionsCreate.mockResolvedValue({ url: "https://checkout.stripe.test/s" });
});
afterEach(() => vi.clearAllMocks());

describe("createSubscriptionCheckout", () => {
  test("bloqueia SOLO com 3 profissionais ativos e nao chama o Stripe", async () => {
    const result = await createSubscriptionCheckout({ plan: "SOLO" });
    expect(result?.serverError).toContain("3 profissionais");
    expect(result?.serverError).toContain("Solo");
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
  });

  test.each(["STARTER", "GROWTH", "PRO"])("plano legado %s nao pode mais ser contratado e nao chama o Stripe", async (plan) => {
    const result = await createSubscriptionCheckout({ plan } as never);
    expect(result?.validationErrors).toBeDefined();
    expect(result?.data).toBeUndefined();
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
  });

  test("EQUIPE com 3 ativos cria a sessao com o price de EQUIPE e organizationId do contexto", async () => {
    const result = await createSubscriptionCheckout({ plan: "EQUIPE" });
    expect(result?.data?.url).toBe("https://checkout.stripe.test/s");
    expect(mocks.sessionsCreate).toHaveBeenCalledTimes(1);
    const params = mocks.sessionsCreate.mock.calls[0][0];
    expect(params.line_items[0].price).toBe(process.env.STRIPE_PRICE_EQUIPE_MONTHLY);
    expect(params.metadata.organizationId).toBe(org.id);
    expect(params.subscription_data.metadata.organizationId).toBe(org.id);
  });

  test("organizationId injetado no input e ignorado", async () => {
    await createSubscriptionCheckout({ plan: "BARBEARIA", organizationId: otherOrg.id } as never);
    const params = mocks.sessionsCreate.mock.calls[0][0];
    expect(params.metadata.organizationId).toBe(org.id);
  });

  test("plano fora do enum e rejeitado pelo Zod", async () => {
    const result = await createSubscriptionCheckout({ plan: "ENTERPRISE" } as never);
    expect(result?.validationErrors).toBeDefined();
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
  });

  test("manager sem billing:manage recebe erro de permissao", async () => {
    mocks.sessionUserId = managerId;
    const result = await createSubscriptionCheckout({ plan: "EQUIPE" });
    expect(result?.serverError).toBe("Sem permissão para esta ação.");
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
  });

  test("owner de outro tenant nao opera neste host", async () => {
    mocks.sessionUserId = outsiderOwnerId;
    const result = await createSubscriptionCheckout({ plan: "EQUIPE" });
    expect(result?.serverError).toBe("Sem acesso a esta organização.");
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
  });
});
