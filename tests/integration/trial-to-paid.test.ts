import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";

const mocks = vi.hoisted(() => {
  // lib/stripe lê os preços ao ser importado.
  process.env.STRIPE_PRICE_EQUIPE_MONTHLY = "price_test_equipe";
  process.env.NEXT_PUBLIC_APP_URL ||= "http://localhost:3000";
  return { host: "", sessionUserId: "" };
});

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: mocks.host }),
}));
vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession: async () => ({
        user: {
          id: mocks.sessionUserId,
          name: "Dona",
          email: "dona@example.com",
          twoFactorEnabled: true,
          role: "user",
        },
        session: { id: "s" },
      }),
    },
  },
}));

import { prisma } from "@/lib/prisma";
import { getStripe } from "@/lib/stripe";
import { publicTenantActionClient, staffWriteActionClient } from "@/lib/safe-action";
import { createSubscriptionCheckout } from "@/app/_actions/create-subscription-checkout";
import { createBillingPortal } from "@/app/_actions/create-billing-portal";
import { POST as billingWebhook } from "@/app/api/stripe/billing/webhook/route";

/**
 * O caminho do dinheiro: 7 dias grátis sem cartão, bloqueio, pagamento e volta
 * do acesso, com o webhook REAL (assinatura Stripe verificada) gravando no
 * Postgres e a cadeia REAL de autorização decidindo quem pode o quê.
 */

process.env.STRIPE_SECRET_KEY ||= "sk_test_fake";
const SECRET = "whsec_test_trial_to_paid";
process.env.STRIPE_BILLING_WEBHOOK_SECRET = SECRET;

const DAY_MS = 24 * 60 * 60 * 1000;
const rootDomain = process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "localhost:3000";
const orgIds: string[] = [];
const userIds: string[] = [];
const eventIds: string[] = [];

const write = staffWriteActionClient({ service: ["manage"] })
  .inputSchema(z.object({}))
  .action(async () => "gravou");
const publicBooking = publicTenantActionClient
  .inputSchema(z.object({}))
  .action(async () => "reservou");

/** Negócio criado há `ageDays` dias, com a dona logada no subdomínio dele. */
async function seedOrg(ageDays: number, extra: Record<string, unknown> = {}, role = "owner") {
  const id = randomUUID();
  const slug = `pay-${id.slice(0, 8)}`;
  const userId = randomUUID();
  orgIds.push(id);
  userIds.push(userId);
  await prisma.organization.create({
    data: { id, slug, name: "Salão", createdAt: new Date(Date.now() - ageDays * DAY_MS), ...extra },
  });
  await prisma.user.create({ data: { id: userId, name: "Dona", email: `${userId}@example.com` } });
  await prisma.member.create({ data: { id: randomUUID(), organizationId: id, userId, role } });
  mocks.host = `${slug}.${rootDomain}`;
  mocks.sessionUserId = userId;
  return id;
}

async function stripeSends(
  organizationId: string,
  subscriptionId: string,
  status: string,
  type = "customer.subscription.updated",
) {
  const id = `evt_${randomUUID()}`;
  eventIds.push(id);
  const body = JSON.stringify({
    id,
    type,
    data: {
      object: {
        id: subscriptionId,
        status,
        cancel_at_period_end: false,
        metadata: { organizationId, plan: "EQUIPE" },
        items: { data: [{ current_period_end: Math.floor(Date.now() / 1000) + 30 * 86400 }] },
      },
    },
  });
  const response = await billingWebhook(
    new Request("http://test/api/stripe/billing/webhook", {
      method: "POST",
      body,
      headers: { "stripe-signature": getStripe().webhooks.generateTestHeaderString({ payload: body, secret: SECRET }) },
    }),
  );
  expect(response.status).toBe(200);
}

const stored = (id: string) => prisma.organization.findUniqueOrThrow({ where: { id } });
const newSubscription = () => `sub_${randomUUID().slice(0, 12)}`;

async function expectOpen() {
  expect((await write({}))?.data).toBe("gravou");
  expect((await publicBooking({}))?.data).toBe("reservou");
}
async function expectBlocked() {
  expect((await write({}))?.data).toBeUndefined();
  expect((await publicBooking({}))?.data).toBeUndefined();
}

afterAll(async () => {
  await prisma.member.deleteMany({ where: { organizationId: { in: orgIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
  const owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  try {
    await owner.auditLog.deleteMany({ where: { organizationId: { in: orgIds } } });
    await owner.stripeEvent.deleteMany({ where: { id: { in: eventIds } } });
  } finally {
    await owner.$disconnect();
  }
  await prisma.$disconnect();
});

describe("7 dias grátis → pagamento → acesso", () => {
  test("no 6º dia, sem cartão, o negócio funciona", async () => {
    await seedOrg(6);
    await expectOpen();
  });

  test("no 8º dia sem assinatura: bloqueia escrita e reserva; o pagamento é gravado no banco e libera", async () => {
    const orgId = await seedOrg(8);
    await expectBlocked();

    const subscriptionId = newSubscription();
    await stripeSends(orgId, subscriptionId, "active", "customer.subscription.created");

    const org = await stored(orgId);
    expect(org.stripeSubscriptionId).toBe(subscriptionId);
    expect(org.status).toBe("ACTIVE");
    expect(org.subscriptionStatus).toBe("ACTIVE");
    expect(org.subscriptionPlan).toBe("EQUIPE");
    expect(org.subscriptionCurrentPeriodEnd!.getTime()).toBeGreaterThan(Date.now() + 29 * DAY_MS);
    await expectOpen();
  });

  test("primeiro pagamento com confirmação do banco (incomplete → active) termina liberado", async () => {
    const orgId = await seedOrg(8);
    const subscriptionId = newSubscription();

    await stripeSends(orgId, subscriptionId, "incomplete", "customer.subscription.created");
    // Ainda não pagou: continua bloqueado, mas NÃO vira ex-cliente.
    expect((await stored(orgId)).status).toBe("TRIALING");
    expect((await stored(orgId)).stripeSubscriptionId).toBeNull();
    await expectBlocked();

    await stripeSends(orgId, subscriptionId, "active");
    expect((await stored(orgId)).subscriptionStatus).toBe("ACTIVE");
    await expectOpen();
  });

  test("pagamento abandonado durante o teste grátis não tira os dias que restam", async () => {
    const orgId = await seedOrg(2);
    const subscriptionId = newSubscription();

    await stripeSends(orgId, subscriptionId, "incomplete", "customer.subscription.created");
    await stripeSends(orgId, subscriptionId, "incomplete_expired");

    expect((await stored(orgId)).status).toBe("TRIALING");
    await expectOpen();
  });

  test("assinatura cancelada bloqueia; quando o Stripe volta a informar ativa, o acesso volta", async () => {
    const orgId = await seedOrg(30);
    const subscriptionId = newSubscription();
    await stripeSends(orgId, subscriptionId, "active", "customer.subscription.created");
    await stripeSends(orgId, subscriptionId, "unpaid");
    expect((await stored(orgId)).status).toBe("CHURNED");
    await expectBlocked();

    await stripeSends(orgId, subscriptionId, "active");

    expect((await stored(orgId)).status).toBe("ACTIVE");
    await expectOpen();
  });

  test("o cancelamento atrasado de uma assinatura antiga não derruba a assinatura nova", async () => {
    const orgId = await seedOrg(30);
    const oldSubscription = newSubscription();
    const currentSubscription = newSubscription();
    await stripeSends(orgId, currentSubscription, "active", "customer.subscription.created");

    await stripeSends(orgId, oldSubscription, "canceled", "customer.subscription.deleted");

    const org = await stored(orgId);
    expect(org.stripeSubscriptionId).toBe(currentSubscription);
    expect(org.status).toBe("ACTIVE");
    await expectOpen();
  });

  test("pagamento não reabre um negócio suspenso pela plataforma", async () => {
    const orgId = await seedOrg(30, { status: "SUSPENDED" });

    await stripeSends(orgId, newSubscription(), "active", "customer.subscription.created");

    expect((await stored(orgId)).status).toBe("SUSPENDED");
    await expectBlocked();
  });
});

/** Só a API do Stripe é simulada; autorização, banco e action são os reais. */
function fakeStripeSessions() {
  const stripe = getStripe();
  const checkout = vi
    .spyOn(Object.getPrototypeOf(stripe.checkout.sessions), "create")
    .mockResolvedValue({ url: "https://checkout.stripe.test/s" });
  const portal = vi
    .spyOn(Object.getPrototypeOf(stripe.billingPortal.sessions), "create")
    .mockResolvedValue({ url: "https://portal.stripe.test/s" });
  return { checkout, portal };
}

const canceled = (subscriptionId: string) => ({
  status: "CHURNED",
  subscriptionStatus: "CANCELED",
  stripeSubscriptionId: subscriptionId,
  stripeCustomerId: `cus_${randomUUID().slice(0, 12)}`,
});

describe("quem cancelou consegue voltar a pagar", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("a dona abre um novo checkout, paga e o negócio reabre", async () => {
    const orgId = await seedOrg(60, canceled(newSubscription()));
    const { checkout } = fakeStripeSessions();

    const result = await createSubscriptionCheckout({ plan: "EQUIPE" });

    expect(result?.data?.url).toBe("https://checkout.stripe.test/s");
    expect(checkout).toHaveBeenCalledWith(
      expect.objectContaining({ subscription_data: { metadata: { organizationId: orgId, plan: "EQUIPE" } } }),
    );
    await stripeSends(orgId, newSubscription(), "active", "customer.subscription.created");
    expect((await stored(orgId)).status).toBe("ACTIVE");
    await expectOpen();
  });

  test("a dona acessa o portal para ver faturas", async () => {
    await seedOrg(60, canceled(newSubscription()));
    fakeStripeSessions();

    expect((await createBillingPortal())?.data?.url).toBe("https://portal.stripe.test/s");
  });

  test("liberar o pagamento não libera o resto do negócio cancelado", async () => {
    await seedOrg(60, canceled(newSubscription()));

    await expectBlocked();
  });

  test("quem não é dono não abre checkout de um negócio cancelado", async () => {
    await seedOrg(60, canceled(newSubscription()), "manager");
    const { checkout, portal } = fakeStripeSessions();

    expect((await createSubscriptionCheckout({ plan: "EQUIPE" }))?.serverError).toBe("Sem permissão para esta ação.");
    expect((await createBillingPortal())?.serverError).toBe("Sem permissão para esta ação.");
    expect(checkout).not.toHaveBeenCalled();
    expect(portal).not.toHaveBeenCalled();
  });

  test("negócio suspenso pela plataforma não paga para voltar", async () => {
    await seedOrg(60, { ...canceled(newSubscription()), status: "SUSPENDED" });
    const { checkout, portal } = fakeStripeSessions();

    expect((await createSubscriptionCheckout({ plan: "EQUIPE" }))?.serverError).toBe("Organização indisponível.");
    expect((await createBillingPortal())?.serverError).toBe("Organização indisponível.");
    expect(checkout).not.toHaveBeenCalled();
    expect(portal).not.toHaveBeenCalled();
  });

  test.each(["ACTIVE", "PAST_DUE", "TRIALING"])(
    "assinatura %s não abre um segundo checkout (cobrança em dobro)",
    async (subscriptionStatus) => {
      await seedOrg(30, {
        status: "ACTIVE",
        subscriptionStatus,
        stripeSubscriptionId: newSubscription(),
        stripeCustomerId: `cus_${randomUUID().slice(0, 12)}`,
      });
      const { checkout } = fakeStripeSessions();

      const result = await createSubscriptionCheckout({ plan: "EQUIPE" });

      expect(result?.serverError).toBe("Já existe uma assinatura. Use \"Gerenciar assinatura\".");
      expect(checkout).not.toHaveBeenCalled();
    },
  );
});
