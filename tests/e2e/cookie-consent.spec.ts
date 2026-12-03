import { randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";
import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { getRootUrl, getTenantUrl } from "@/lib/tenant-host";
import { assertSafeToSeed } from "./global-setup";

/**
 * Aviso de cookies: o aceite precisa ser gravado, sobreviver ao reload e valer
 * em TODOS os subdomínios (cada barbearia é um subdomínio, e o aceite antes
 * ficava em localStorage, que é por origem — o banner voltava em cada
 * barbearia e cobria o rodapé das telas).
 */

const suffix = randomUUID().slice(0, 6);
const orgA = { id: randomUUID(), slug: `ck-a-${suffix}` };
const orgB = { id: randomUUID(), slug: `ck-b-${suffix}` };
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

const ACCEPT = "Got it";

test.describe("Aviso de cookies", () => {
  // IP próprio por execução: o registro de consentimento aceita 10 por dia por
  // IP (app/_actions/record-consent.ts), e rodar a suíte várias vezes no mesmo
  // dia esgotava a cota.
  const ip = `10.78.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
  // Os dois nomes: qual vale depende de TRUSTED_PROXY_IP_HEADER (lib/rate-limit.ts).
  test.use({ extraHTTPHeaders: { "x-real-ip": ip, "x-forwarded-for": ip } });

  test.beforeAll(async () => {
    assertSafeToSeed();
    await prisma.organization.createMany({
      data: [
        {
          id: orgA.id,
          name: "Barbearia Cookie A",
          slug: orgA.slug,
          timezone: "America/Sao_Paulo",
          defaultLocale: "en",
        },
        {
          id: orgB.id,
          name: "Barbearia Cookie B",
          slug: orgB.slug,
          timezone: "America/Sao_Paulo",
          defaultLocale: "en",
        },
      ],
    });
  });

  test.afterAll(async () => {
    await prisma.organization.deleteMany({
      where: { id: { in: [orgA.id, orgB.id] } },
    });
    await prisma.$disconnect();
  });

  test("aparece para quem ainda não aceitou", async ({ page }) => {
    await page.goto(getTenantUrl(orgA.slug, "/"));
    await expect(page.getByRole("button", { name: ACCEPT })).toBeVisible();
  });

  test("ao aceitar, some, grava o consentimento no banco e continua aceito depois do reload", async ({
    page,
  }) => {
    const before = await prisma.consentLog.count({
      where: { type: "cookies" },
    });

    await page.goto(getTenantUrl(orgA.slug, "/"));
    await page.getByRole("button", { name: ACCEPT }).click();
    await expect(page.getByRole("button", { name: ACCEPT })).toHaveCount(0);

    // A trilha de auditoria foi gravada (action assíncrona, então espera).
    await expect
      .poll(() => prisma.consentLog.count({ where: { type: "cookies" } }), {
        timeout: 10_000,
      })
      .toBe(before + 1);

    await page.reload();
    await expect(page.getByRole("button", { name: ACCEPT })).toHaveCount(0);
  });

  test("o aceite vale em outra barbearia e no domínio raiz (mesmo navegador)", async ({
    page,
  }) => {
    await page.goto(getTenantUrl(orgA.slug, "/"));
    await page.getByRole("button", { name: ACCEPT }).click();
    await expect(page.getByRole("button", { name: ACCEPT })).toHaveCount(0);

    await page.goto(getTenantUrl(orgB.slug, "/"));
    await expect(page.getByRole("button", { name: ACCEPT })).toHaveCount(0);

    await page.goto(getRootUrl("/"));
    await expect(page.getByRole("button", { name: ACCEPT })).toHaveCount(0);
  });

  test("outro navegador (sem o cookie) continua vendo o aviso", async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(getTenantUrl(orgB.slug, "/"));
    await expect(page.getByRole("button", { name: ACCEPT })).toBeVisible();
    await context.close();
  });
});
