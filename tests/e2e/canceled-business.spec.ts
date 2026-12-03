import { randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";
import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { getTenantUrl } from "@/lib/tenant-host";
import { assertSafeToSeed } from "./global-setup";

/**
 * Quem cancelou a assinatura precisa enxergar o caminho de volta: aviso no
 * painel e os botões de plano na cobrança. A autorização e o webhook são
 * cobertos em tests/integration/trial-to-paid.test.ts.
 */
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const orgId = randomUUID();
const slug = `churn-${orgId.slice(0, 6)}`;
const email = `owner-${slug}@example.com`;

// IP próprio: o cadastro tem limite de 5 por minuto por IP (lib/auth.ts) e
// este teste não deve consumir a cota das outras specs.
const ip = `10.77.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
test.use({ extraHTTPHeaders: { "x-real-ip": ip, "x-forwarded-for": ip } });

test.beforeAll(async () => {
  assertSafeToSeed();
  await prisma.organization.create({
    data: {
      id: orgId,
      slug,
      name: "Salão Cancelado",
      defaultLocale: "en",
      status: "CHURNED",
      subscriptionStatus: "CANCELED",
      stripeSubscriptionId: `sub_${orgId.slice(0, 12)}`,
      stripeCustomerId: `cus_${orgId.slice(0, 12)}`,
    },
  });
});

test.afterAll(async () => {
  await prisma.member.deleteMany({ where: { organizationId: orgId } });
  await prisma.user.deleteMany({ where: { email } });
  await prisma.$disconnect();
});

test("o dono de um negócio cancelado vê o aviso e pode escolher um plano de novo", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("aparatus:tour-dismissed", "1"));
  await page.goto(getTenantUrl(slug, "/sign-up"));
  await page.getByLabel("Name").fill("Owner Churn");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("e2e-churn-password-1");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL(/\/onboarding/, { timeout: 15_000 });
  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  await prisma.member.create({ data: { id: randomUUID(), organizationId: orgId, userId: user.id, role: "owner" } });

  await page.goto(getTenantUrl(slug, "/dashboard"));
  await page.getByRole("link", { name: /subscription was canceled/i }).click();

  await expect(page).toHaveURL(/\/dashboard\/billing/);
  for (const plan of ["Solo", "Equipe", "Barbearia"]) {
    await expect(page.getByRole("button", { name: new RegExp(`Subscribe.*${plan}`, "i") })).toBeEnabled();
  }
});
