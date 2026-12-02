import { randomUUID } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { getTenantUrl } from "@/lib/tenant-host";
import { assertSafeToSeed } from "./global-setup";

/**
 * App do cliente final ({slug}/account) com uma sessão REAL de cliente, isto
 * é, um usuário que NÃO é membro da equipe. Cobre o que os testes de serviço
 * não alcançam: o cliente consegue usar o app, vê só as próprias reservas
 * (existe uma reserva de outro cliente no mesmo tenant), cancela a própria,
 * e não entra no painel da equipe.
 */

const PASSWORD = "e2e-customer-password-1";
const suffix = randomUUID().slice(0, 6);
const org = { id: randomUUID(), slug: `cli-${suffix}` };
const customerEmail = `cliente-${suffix}@example.com`;
const MINE = `Corte Meu ${suffix}`;
const OTHERS = `Barba do Outro ${suffix}`;
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

const at = (days: number, hour: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  d.setUTCHours(hour, 0, 0, 0);
  return d;
};

test.describe.configure({ mode: "serial" });

test.describe("App do cliente", () => {
  let page: Page;
  let userId: string;

  test.beforeAll(async ({ browser }) => {
    assertSafeToSeed();
    await prisma.organization.create({
      data: {
        id: org.id,
        name: "Barbearia Cliente",
        slug: org.slug,
        timezone: "America/Sao_Paulo",
        defaultLocale: "en",
      },
    });
    const location = await prisma.location.create({
      data: {
        organizationId: org.id,
        name: "Filial",
        addressLine1: "Rua 1",
        postalCode: "01310-100",
        city: "São Paulo",
      },
    });
    const staff = await prisma.staff.create({
      data: {
        organizationId: org.id,
        locationId: location.id,
        displayName: "Ana",
      },
    });
    const mine = await prisma.service.create({
      data: {
        organizationId: org.id,
        name: MINE,
        durationMinutes: 30,
        priceInCents: 5000,
      },
    });
    const others = await prisma.service.create({
      data: {
        organizationId: org.id,
        name: OTHERS,
        durationMinutes: 30,
        priceInCents: 4000,
      },
    });
    const guest = await prisma.customer.create({
      data: {
        organizationId: org.id,
        name: "Outro Cliente",
        email: `outro-${suffix}@example.com`,
      },
    });
    const book = (customerId: string, serviceId: string, start: Date) =>
      prisma.booking.create({
        data: {
          organizationId: org.id,
          locationId: location.id,
          staffId: staff.id,
          serviceId,
          customerId,
          startAt: start,
          endAt: new Date(start.getTime() + 30 * 60_000),
          status: "CONFIRMED",
          priceInCents: 5000,
        },
      });
    await book(guest.id, others.id, at(3, 13));

    const context = await browser.newContext();
    page = await context.newPage();
    await page.goto(getTenantUrl(org.slug, "/account/sign-in"));
    await page.getByRole("button", { name: "Create account" }).first().click();
    await page.getByLabel("Name").fill("Cliente E2E");
    await page.getByLabel("Email").fill(customerEmail);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Create account" }).last().click();
    await expect(page).toHaveURL(/\/account\/?$/, { timeout: 15_000 });
    await expect(
      page.getByRole("link", { name: "My bookings" }).first(),
    ).toBeVisible();

    const user = await prisma.user.findUniqueOrThrow({
      where: { email: customerEmail },
    });
    userId = user.id;
    // Abrir /account já criou o Customer ligado ao usuário (findOrCreateCustomerForUser).
    const mineCustomer = await prisma.customer.findFirstOrThrow({
      where: { organizationId: org.id, userId },
    });
    await book(mineCustomer.id, mine.id, at(3, 17));
  });

  test.afterAll(async () => {
    await page.context().close();
    await prisma.booking.deleteMany({ where: { organizationId: org.id } });
    await prisma.customer.deleteMany({ where: { organizationId: org.id } });
    await prisma.service.deleteMany({ where: { organizationId: org.id } });
    await prisma.staff.deleteMany({ where: { organizationId: org.id } });
    await prisma.location.deleteMany({ where: { organizationId: org.id } });
    await prisma.session.deleteMany({ where: { userId } });
    await prisma.account.deleteMany({ where: { userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.organization.deleteMany({ where: { id: org.id } });
    await prisma.$disconnect();
  });

  test("o cliente vê só as próprias reservas, nunca as de outro cliente do mesmo tenant", async () => {
    await page.goto(getTenantUrl(org.slug, "/account/bookings"));
    await expect(page.getByText(MINE)).toBeVisible();
    await expect(page.getByText(OTHERS)).toHaveCount(0);
  });

  test("o cliente cancela a própria reserva pela tela", async () => {
    await page.goto(getTenantUrl(org.slug, "/account/bookings"));
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    // O texto do aviso (sonner) aparece na mensagem do teste: se a action falhar, vê-se o motivo.
    await expect
      .poll(
        async () =>
          (await page.locator("[data-sonner-toast]").allInnerTexts()).join(
            " | ",
          ),
        { timeout: 10_000 },
      )
      .toBe("Booking cancelled.");
    const cancelled = await prisma.booking.findFirstOrThrow({
      where: { organizationId: org.id, service: { name: MINE } },
    });
    expect(cancelled.status).toBe("CANCELLED");
    // A reserva do outro cliente continua intacta.
    const untouched = await prisma.booking.findFirstOrThrow({
      where: { organizationId: org.id, service: { name: OTHERS } },
    });
    expect(untouched.status).toBe("CONFIRMED");
  });

  test("a sessão de cliente não dá acesso ao painel da equipe", async () => {
    await page.goto(getTenantUrl(org.slug, "/dashboard"));
    await expect(page).not.toHaveURL(/\/dashboard/);
    await expect(page.getByText("Revenue")).toHaveCount(0);
  });

  test("LGPD: o cliente baixa uma cópia dos próprios dados pela tela, sem dados de outro cliente", async () => {
    await page.goto(getTenantUrl(org.slug, "/account/profile"));
    // O aviso de cookies é um rodapé fixo e cobre o botão até ser aceito, como
    // para qualquer pessoa. Aceitar é parte do fluxo real (cobertura do aceite
    // em cookie-consent.spec.ts).
    await page.getByRole("button", { name: "Got it" }).click();
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download my data" }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe("bladiq-meus-dados.json");
    const exported = JSON.parse(
      await (
        await import("node:fs/promises")
      ).readFile((await download.path())!, "utf8"),
    );
    expect(exported.profile.email).toBe(customerEmail);
    const text = JSON.stringify(exported);
    expect(text).not.toContain(`outro-${suffix}@example.com`);
    expect(text).not.toContain("Outro Cliente");
  });

  test("LGPD: a rota de apagar recusa origem de outro site, falta de Origin e falta de confirmação, e nada é apagado", async () => {
    const url = getTenantUrl(org.slug, "/api/gdpr/erase");
    const sameSite = getTenantUrl(org.slug, "");
    const send = (headers: Record<string, string>, data?: unknown) =>
      page.request.post(url, {
        headers: { "content-type": "application/json", ...headers },
        data,
      });

    expect(
      (
        await send({ origin: "https://evil.example" }, { confirm: true })
      ).status(),
    ).toBe(403);
    expect(
      (
        await send(
          { origin: `https://${org.slug}.lvh.me.evil.example` },
          { confirm: true },
        )
      ).status(),
    ).toBe(403);
    expect((await send({}, { confirm: true })).status()).toBe(403); // sem Origin
    expect((await send({ origin: sameSite }, {})).status()).toBe(400); // sem confirmação
    expect(
      (await send({ origin: sameSite }, { confirm: "true" })).status(),
    ).toBe(400); // confirmação que não é booleana

    const customer = await prisma.customer.findFirstOrThrow({
      where: { organizationId: org.id, userId },
    });
    expect(customer.name).not.toBe("ANONYMIZED");
    expect(await prisma.user.count({ where: { id: userId } })).toBe(1);
  });

  test("LGPD: o cliente apaga os próprios dados pela tela (anonimiza o cadastro, mantém a reserva sem identificá-lo, exclui a conta)", async () => {
    await page.goto(getTenantUrl(org.slug, "/account/profile"));
    await page.getByRole("button", { name: "Delete my data" }).click();
    // Segunda confirmação antes de qualquer chamada: nada foi apagado ainda.
    await expect(page.getByRole("alertdialog")).toContainText(
      "Delete your data?",
    );
    expect(await prisma.user.count({ where: { id: userId } })).toBe(1);
    await page.getByRole("button", { name: "Yes, delete my data" }).click();

    // Espera pela condição (não por tempo fixo). 20 s porque no servidor de desenvolvimento o primeiro acesso a uma rota compila na hora.
    await expect
      .poll(() => prisma.user.count({ where: { id: userId } }), {
        timeout: 20_000,
      })
      .toBe(0);
    const customer = await prisma.customer.findFirstOrThrow({
      where: { organizationId: org.id, name: "ANONYMIZED" },
    });
    expect(customer.email).toBeNull();
    expect(customer.userId).toBeNull(); // o vínculo com a conta foi cortado
    const kept = await prisma.booking.findFirstOrThrow({
      where: { organizationId: org.id, customerId: customer.id },
    });
    expect(kept.status).toBe("CANCELLED"); // a reserva (cancelada no teste anterior) segue no histórico, sem identificar a pessoa
    // A reserva do outro cliente não foi tocada.
    const others = await prisma.booking.findFirstOrThrow({
      where: { organizationId: org.id, service: { name: OTHERS } },
    });
    expect(others.status).toBe("CONFIRMED");
  });
});
