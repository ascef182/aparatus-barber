import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";

const mocks = vi.hoisted(() => ({ host: "", sessionUserId: "" }));

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: mocks.host }),
}));
vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession: async () => ({
        user: {
          id: mocks.sessionUserId,
          name: "U",
          email: "u@example.com",
          twoFactorEnabled: true,
          role: "user",
        },
        session: { id: "s" },
      }),
    },
  },
}));

import { prisma } from "@/lib/prisma";
import { db } from "@/lib/db";
import { getStripe } from "@/lib/stripe";
import { runWithPlatformScope } from "@/lib/tenant-context";
import { publicTenantActionClient, tenantActionClient } from "@/lib/safe-action";
import { POST as billingWebhook } from "@/app/api/stripe/billing/webhook/route";
import {
  GRACE_PERIOD_DAYS,
  getOrganizationBySlug,
  updateSubscriptionFromStripe,
} from "@/lib/services/organization-service";

process.env.STRIPE_SECRET_KEY ||= "sk_test_fake";
const BILLING_SECRET = "whsec_test_billing_grace";
process.env.STRIPE_BILLING_WEBHOOK_SECRET = BILLING_SECRET;

const suffix = randomUUID().slice(0, 8);
const pastDueOrg = { id: randomUUID(), slug: `grace-${suffix}` };
const churnOrg = { id: randomUUID(), slug: `churn-${suffix}` };
const hookOrg = { id: randomUUID(), slug: `hook-${suffix}` };
const userId = randomUUID();
const rootDomain = process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "localhost:3000";
const DAY_MS = 24 * 60 * 60 * 1000;
const webhookEventId = `evt_${randomUUID()}`;

// Actions mínimas que exercitam só o gate de status do safe-action.
const tenantProbe = tenantActionClient
  .inputSchema(z.object({}))
  .action(async ({ ctx }) => ({ orgId: ctx.organization.id }));
const publicProbe = publicTenantActionClient
  .inputSchema(z.object({}))
  .action(async ({ ctx }) => ({ orgId: ctx.organization.id }));

beforeAll(async () => {
  await prisma.organization.createMany({
    data: [
      {
        ...pastDueOrg,
        name: "PastDue Org",
        status: "ACTIVE",
        subscriptionStatus: "PAST_DUE",
        subscriptionPlan: "GROWTH",
        stripeSubscriptionId: `sub_${suffix}_a`,
        gracePeriodEndsAt: new Date(Date.now() + 3 * DAY_MS),
      },
      {
        ...churnOrg,
        name: "Churn Org",
        status: "ACTIVE",
        subscriptionStatus: "ACTIVE",
        subscriptionPlan: "GROWTH",
        stripeSubscriptionId: `sub_${suffix}_b`,
      },
      { ...hookOrg, name: "Hook Org" },
    ],
  });
  await prisma.user.create({
    data: { id: userId, name: "U", email: `${userId}@example.com` },
  });
  await prisma.member.create({
    data: { id: randomUUID(), organizationId: pastDueOrg.id, userId, role: "owner" },
  });
  await prisma.member.create({
    data: { id: randomUUID(), organizationId: churnOrg.id, userId, role: "owner" },
  });
  await runWithPlatformScope(async () => {
    const location = await db.location.create({
      data: {
        organizationId: churnOrg.id,
        name: "Filial",
        addressLine1: "Str 1",
        postalCode: "10115",
        city: "Berlin",
      },
    });
    const staff = await db.staff.create({
      data: { organizationId: churnOrg.id, locationId: location.id, displayName: "A" },
    });
    const service = await db.service.create({
      data: {
        organizationId: churnOrg.id,
        name: "Corte",
        durationMinutes: 30,
        priceInCents: 4000,
      },
    });
    const customer = await db.customer.create({
      data: { organizationId: churnOrg.id, name: "Cliente" },
    });
    const startAt = new Date(Date.now() + DAY_MS);
    await db.booking.create({
      data: {
        organizationId: churnOrg.id,
        locationId: location.id,
        staffId: staff.id,
        serviceId: service.id,
        customerId: customer.id,
        startAt,
        endAt: new Date(startAt.getTime() + 30 * 60_000),
        status: "CONFIRMED",
        priceInCents: 4000,
      },
    });
  });
});

afterAll(async () => {
  await runWithPlatformScope(async () => {
    await db.booking.deleteMany({ where: { organizationId: churnOrg.id } });
    await db.customer.deleteMany({ where: { organizationId: churnOrg.id } });
    await db.service.deleteMany({ where: { organizationId: churnOrg.id } });
    await db.staff.deleteMany({ where: { organizationId: churnOrg.id } });
    await db.location.deleteMany({ where: { organizationId: churnOrg.id } });
  });
  await prisma.member.deleteMany({
    where: { organizationId: { in: [pastDueOrg.id, churnOrg.id] } },
  });
  await prisma.user.deleteMany({ where: { id: userId } });
  await prisma.organization.deleteMany({
    where: { id: { in: [pastDueOrg.id, churnOrg.id, hookOrg.id] } },
  });
  // auditLog é append-only para a role app_runtime (REVOKE DELETE) e não tem
  // FK para a org, então a limpeza usa a role owner (DATABASE_URL).
  const owner = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
  });
  try {
    await owner.auditLog.deleteMany({
      where: { organizationId: { in: [pastDueOrg.id, churnOrg.id, hookOrg.id] } },
    });
    await owner.stripeEvent.deleteMany({ where: { id: webhookEventId } });
  } finally {
    await owner.$disconnect();
  }
  await prisma.$disconnect();
});

describe("carência: PAST_DUE dentro do prazo nunca bloqueia a agenda", () => {
  test("action de tenant (dashboard) segue funcionando", async () => {
    mocks.host = `${pastDueOrg.slug}.${rootDomain}`;
    mocks.sessionUserId = userId;
    const result = await tenantProbe({});
    expect(result?.serverError).toBeUndefined();
    expect(result?.data?.orgId).toBe(pastDueOrg.id);
  });

  test("página pública resolve a org e a action pública segue funcionando", async () => {
    mocks.host = `${pastDueOrg.slug}.${rootDomain}`;
    const organization = await getOrganizationBySlug(pastDueOrg.slug);
    expect(organization?.id).toBe(pastDueOrg.id);
    const result = await publicProbe({});
    expect(result?.serverError).toBeUndefined();
    expect(result?.data?.orgId).toBe(pastDueOrg.id);
  });
});

describe("cancelamento: bloqueia ações mas retém os dados", () => {
  test("CANCELED vira CHURNED e não apaga booking/customer/service", async () => {
    const count = () =>
      runWithPlatformScope(async () => ({
        bookings: await db.booking.count({ where: { organizationId: churnOrg.id } }),
        customers: await db.customer.count({ where: { organizationId: churnOrg.id } }),
        services: await db.service.count({ where: { organizationId: churnOrg.id } }),
      }));
    const before = await count();
    expect(before).toEqual({ bookings: 1, customers: 1, services: 1 });

    await updateSubscriptionFromStripe(churnOrg.id, {
      plan: "GROWTH",
      stripeSubscriptionId: `sub_${suffix}_b`,
      status: "CANCELED",
      currentPeriodEnd: new Date(),
      gracePeriodEndsAt: null,
    });

    const reloaded = await prisma.organization.findUniqueOrThrow({
      where: { id: churnOrg.id },
    });
    expect(reloaded.status).toBe("CHURNED");
    expect(reloaded.subscriptionStatus).toBe("CANCELED");
    expect(await count()).toEqual(before);
  });
});

describe("controle negativo: após o cancelamento as probes bloqueiam", () => {
  // Prova que tenantProbe/publicProbe conseguem falhar; sem isso os testes
  // de carência acima passariam mesmo com o gate de status quebrado.
  test("org CHURNED: tenantProbe e publicProbe falham", async () => {
    const reloaded = await prisma.organization.findUniqueOrThrow({ where: { id: churnOrg.id } });
    expect(reloaded.status).toBe("CHURNED");
    mocks.host = `${churnOrg.slug}.${rootDomain}`;
    mocks.sessionUserId = userId;
    const tenant = await tenantProbe({});
    expect(tenant?.serverError).toBe("Organização indisponível.");
    expect(tenant?.data).toBeUndefined();
    const pub = await publicProbe({});
    expect(pub?.serverError).toBe("Organização indisponível.");
    expect(pub?.data).toBeUndefined();
  });
});

describe("webhook past_due", () => {
  test("grava gracePeriodEndsAt = agora + GRACE_PERIOD_DAYS e o audit SUBSCRIPTION_CHANGED", async () => {
    const body = JSON.stringify({
      id: webhookEventId,
      type: "customer.subscription.updated",
      data: {
        object: {
          id: `sub_${randomUUID().slice(0, 8)}`,
          status: "past_due",
          metadata: { organizationId: hookOrg.id, plan: "GROWTH" },
          items: {
            data: [{ current_period_end: Math.floor(Date.now() / 1000) + 30 * 86400 }],
          },
        },
      },
    });
    const signature = getStripe().webhooks.generateTestHeaderString({
      payload: body,
      secret: BILLING_SECRET,
    });
    const before = Date.now();
    const response = await billingWebhook(
      new Request("http://localhost/api/stripe/billing/webhook", {
        method: "POST",
        body,
        headers: { "stripe-signature": signature },
      }),
    );
    const after = Date.now();
    expect(response.status).toBe(200);

    const reloaded = await prisma.organization.findUniqueOrThrow({
      where: { id: hookOrg.id },
    });
    expect(reloaded.subscriptionStatus).toBe("PAST_DUE");
    // past_due do Stripe só marca subscriptionStatus; status (acesso) segue.
    expect(reloaded.status).not.toBe("CHURNED");
    expect(reloaded.status).not.toBe("SUSPENDED");
    const grace = reloaded.gracePeriodEndsAt!.getTime();
    const windowMs = 60_000;
    expect(grace).toBeGreaterThanOrEqual(before + GRACE_PERIOD_DAYS * DAY_MS - windowMs);
    expect(grace).toBeLessThanOrEqual(after + GRACE_PERIOD_DAYS * DAY_MS + windowMs);

    const audit = await runWithPlatformScope(() =>
      db.auditLog.findFirst({
        where: { organizationId: hookOrg.id, action: "SUBSCRIPTION_CHANGED" },
      }),
    );
    expect(audit).not.toBeNull();
  });
});

/** Assina e entrega um customer.subscription.updated para hookOrg. */
async function sendSubscriptionUpdated(status: string, plan: string | undefined) {
  const body = JSON.stringify({
    id: `evt_${randomUUID()}`,
    type: "customer.subscription.updated",
    data: {
      object: {
        id: `sub_hook_${suffix}`,
        status,
        metadata: { organizationId: hookOrg.id, ...(plan === undefined ? {} : { plan }) },
        items: { data: [{ current_period_end: Math.floor(Date.now() / 1000) + 30 * 86400 }] },
      },
    },
  });
  const signature = getStripe().webhooks.generateTestHeaderString({ payload: body, secret: BILLING_SECRET });
  return billingWebhook(
    new Request("http://localhost/api/stripe/billing/webhook", {
      method: "POST",
      body,
      headers: { "stripe-signature": signature },
    }),
  );
}
const hookOrgRow = () => prisma.organization.findUniqueOrThrow({ where: { id: hookOrg.id } });

describe("carência não reinicia a cada update", () => {
  test("PAST_DUE repetido mantém o prazo; sair de PAST_DUE limpa; voltar abre prazo novo", async () => {
    const fixed = new Date(Date.now() + 2 * DAY_MS);
    await prisma.organization.update({
      where: { id: hookOrg.id },
      data: { subscriptionStatus: "PAST_DUE", gracePeriodEndsAt: fixed },
    });
    expect((await sendSubscriptionUpdated("past_due", "EQUIPE")).status).toBe(200);
    expect((await hookOrgRow()).gracePeriodEndsAt?.getTime()).toBe(fixed.getTime());

    expect((await sendSubscriptionUpdated("active", "EQUIPE")).status).toBe(200);
    expect((await hookOrgRow()).gracePeriodEndsAt).toBeNull();

    const before = Date.now();
    await sendSubscriptionUpdated("past_due", "EQUIPE");
    const grace = (await hookOrgRow()).gracePeriodEndsAt!.getTime();
    expect(grace).toBeGreaterThanOrEqual(before + GRACE_PERIOD_DAYS * DAY_MS - 60_000);
  });
});

describe("metadata.plan validado", () => {
  test("plano vendável é gravado", async () => {
    await sendSubscriptionUpdated("active", "SOLO");
    expect((await hookOrgRow()).subscriptionPlan).toBe("SOLO");
  });

  test.each([
    ["fora do enum", "ENTERPRISE"],
    ["legado (não vendável)", "PRO"],
    ["ausente", undefined],
  ])("plano %s não é gravado; o resto do update aplica e responde 200", async (_label, plan) => {
    await sendSubscriptionUpdated("active", "EQUIPE");
    const response = await sendSubscriptionUpdated("past_due", plan);
    expect(response.status).toBe(200);
    const row = await hookOrgRow();
    expect(row.subscriptionPlan).toBe("EQUIPE");
    expect(row.subscriptionStatus).toBe("PAST_DUE");
  });
});
