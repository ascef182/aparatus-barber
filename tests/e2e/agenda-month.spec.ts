import { randomUUID } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { getTenantUrl } from "@/lib/tenant-host";
import { DAY_MS, dayKeyInTimezone, keyToUtcMs, shiftMonth, monthOfKey } from "@/lib/agenda/month-grid";
import { assertSafeToSeed } from "./global-setup";

/**
 * Calendário mensal da agenda, no navegador de verdade e com a sessão real de
 * um owner. Cobre o que os testes unitários e de integração não alcançam:
 * - a grade e os chips mostram as reservas CERTAS do tenant;
 * - o dado de OUTRO tenant, no mesmo dia e horário, nunca aparece na tela;
 * - navegação por teclado, em especial o foco ao cruzar de um mês para o
 *   outro (regressão de um bug real: o foco ia para uma célula da grade
 *   antiga, que sumia logo depois da animação de saída).
 *
 * Cadastra UM owner e reaproveita a sessão em todos os testes (modo serial):
 * o cadastro tem limite de 5 por minuto (lib/auth.ts), então um usuário por
 * teste estouraria o limite. O Playwright abre o navegador em inglês (en-US).
 */

const TZ = "America/Sao_Paulo"; // UTC-3 o ano todo (sem horário de verão desde 2019)
const PASSWORD = "e2e-agenda-password-1";
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });

type Fixture = { orgId: string; slug: string; customer: string; service: string };
const mine: Fixture = { orgId: randomUUID(), slug: `agm-a-${randomUUID().slice(0, 6)}`, customer: "Cliente Agenda A", service: "Corte E2E A" };
const other: Fixture = { orgId: randomUUID(), slug: `agm-b-${randomUUID().slice(0, 6)}`, customer: "Cliente Vazado B", service: "Servico Vazado B" };
const ownerEmail = `owner-agm-${randomUUID().slice(0, 6)}@example.com`;

const todayKey = dayKeyInTimezone(new Date(), TZ);
/** Instante às 12:00 (horário do negócio) do dia informado. */
const noonOf = (key: string) => new Date(`${key}T12:00:00-03:00`);

async function seed(f: Fixture) {
  // defaultLocale "en": as datas da agenda seguem o idioma do tenant, e o
  // navegador do teste está em inglês; assim os textos esperados batem.
  await prisma.organization.create({
    data: { id: f.orgId, name: `Agenda E2E ${f.slug}`, slug: f.slug, timezone: TZ, defaultLocale: "en" },
  });
  const location = await prisma.location.create({
    data: { organizationId: f.orgId, name: "Filial", addressLine1: "Rua 1", postalCode: "01310-100", city: "São Paulo" },
  });
  const staff = await prisma.staff.create({ data: { organizationId: f.orgId, locationId: location.id, displayName: "Ana" } });
  const service = await prisma.service.create({ data: { organizationId: f.orgId, name: f.service, durationMinutes: 30, priceInCents: 5000 } });
  const customer = await prisma.customer.create({ data: { organizationId: f.orgId, name: f.customer } });
  const start = noonOf(todayKey); // os DOIS tenants têm reserva no MESMO dia e horário, de propósito
  await prisma.booking.create({
    data: {
      organizationId: f.orgId,
      locationId: location.id,
      staffId: staff.id,
      serviceId: service.id,
      customerId: customer.id,
      startAt: start,
      endAt: new Date(start.getTime() + 30 * 60_000),
      status: "CONFIRMED",
      priceInCents: 5000,
    },
  });
}

async function purge(f: Fixture) {
  await prisma.booking.deleteMany({ where: { organizationId: f.orgId } });
  await prisma.customer.deleteMany({ where: { organizationId: f.orgId } });
  await prisma.service.deleteMany({ where: { organizationId: f.orgId } });
  await prisma.staff.deleteMany({ where: { organizationId: f.orgId } });
  await prisma.location.deleteMany({ where: { organizationId: f.orgId } });
  await prisma.member.deleteMany({ where: { organizationId: f.orgId } });
}

async function signInAsOwner(page: Page) {
  await page.goto(getTenantUrl(mine.slug, "/sign-up"));
  await page.getByLabel("Name").fill("Owner Agenda");
  await page.getByLabel("Email").fill(ownerEmail);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL(/\/onboarding/, { timeout: 15_000 });
  const user = await prisma.user.findUniqueOrThrow({ where: { email: ownerEmail } });
  await prisma.member.create({ data: { id: randomUUID(), organizationId: mine.orgId, userId: user.id, role: "owner" } });
}

const monthTitle = (key: string) => {
  const { year, month } = monthOfKey(key);
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, month - 1, 1, 12)));
};
const lastDayOfMonth = (key: string) => {
  const { year, month } = monthOfKey(key);
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
};
const nextDay = (key: string) => new Date(keyToUtcMs(key) + DAY_MS).toISOString().slice(0, 10);

test.describe.configure({ mode: "serial" });

test.describe("Calendário mensal da agenda", () => {
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    assertSafeToSeed(); // recusa rodar contra banco que não pareça local
    await seed(mine);
    await seed(other);
    const context = await browser.newContext();
    page = await context.newPage();
    // Usuário que já viu o tour de primeira visita (dashboard-tour.tsx): sem
    // isso o modal do tour cobre a tela e intercepta todos os cliques.
    await page.addInitScript(() => localStorage.setItem("aparatus:tour-dismissed", "1"));
    await signInAsOwner(page);
  });

  test.afterAll(async () => {
    await page.context().close();
    await purge(mine);
    await purge(other);
    const users = await prisma.user.findMany({ where: { email: ownerEmail } });
    const ids = users.map((u) => u.id);
    await prisma.session.deleteMany({ where: { userId: { in: ids } } });
    await prisma.account.deleteMany({ where: { userId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await prisma.organization.deleteMany({ where: { id: { in: [mine.orgId, other.orgId] } } });
    await prisma.$disconnect();
  });

  test.beforeEach(async () => {
    await page.goto(getTenantUrl(mine.slug, "/dashboard/agenda"));
    await page.getByRole("button", { name: "Month", exact: true }).click();
    await expect(page.locator(`[data-date="${todayKey}"]`)).toBeVisible();
  });

  test("mostra as reservas do próprio tenant e nunca as de outro tenant no mesmo dia e horário", async () => {
    const today = page.locator(`[data-date="${todayKey}"]`);
    await expect(today).toHaveAttribute("aria-pressed", "true");
    await expect(today).toHaveAccessibleName(/1 booking/);
    await expect(today).toContainText(mine.service);

    // Painel do dia selecionado: a reserva do cliente certo.
    // Texto do painel ("cliente · profissional"): antes do meio-dia no fuso do
    // negócio a reserva aparece também na lista de próximas.
    await expect(page.getByText(`${mine.customer} · Ana`)).toBeVisible();

    // O outro tenant tem reserva no mesmo dia/horário: nada dele pode aparecer.
    await expect(page.getByText(other.customer)).toHaveCount(0);
    await expect(page.getByText(other.service)).toHaveCount(0);
    expect(await page.content()).not.toContain(other.customer);
  });

  test("setas movem a seleção E o foco, inclusive ao cruzar de um mês para o outro (regressão do foco perdido)", async () => {
    const last = lastDayOfMonth(todayKey);
    const first = nextDay(last);

    await page.locator(`[data-date="${last}"]`).click();
    await page.keyboard.press("ArrowRight");

    // A grade nova só existe depois da animação de saída da antiga: o foco
    // tem de ir para a célula da grade NOVA (toBeFocused espera até aparecer).
    const firstOfNext = page.locator(`[data-date="${first}"]`);
    await expect(page.getByRole("heading", { level: 2, name: monthTitle(first) })).toBeVisible();
    await expect(firstOfNext).toHaveAttribute("aria-pressed", "true");
    await expect(firstOfNext).toBeFocused();

    // E de volta, no sentido contrário.
    await page.keyboard.press("ArrowLeft");
    await expect(page.getByRole("heading", { level: 2, name: monthTitle(last) })).toBeVisible();
    const lastOfThis = page.locator(`[data-date="${last}"]`);
    await expect(lastOfThis).toHaveAttribute("aria-pressed", "true");
    await expect(lastOfThis).toBeFocused();
  });

  test("botões próximo, anterior e hoje navegam entre os meses", async () => {
    const next = shiftMonth(monthOfKey(todayKey), 1);
    const nextKey = `${next.year}-${String(next.month).padStart(2, "0")}-01`;

    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByRole("heading", { level: 2, name: monthTitle(nextKey) })).toBeVisible();

    await page.getByRole("button", { name: "Previous", exact: true }).click();
    await expect(page.getByRole("heading", { level: 2, name: monthTitle(todayKey) })).toBeVisible();

    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByRole("button", { name: "Today", exact: true }).click();
    await expect(page.getByRole("heading", { level: 2, name: monthTitle(todayKey) })).toBeVisible();
    await expect(page.locator(`[data-date="${todayKey}"]`)).toHaveAttribute("aria-pressed", "true");
  });

  test("o painel ocupa a largura toda da tela em monitores largos (sem faixas vazias nas laterais)", async () => {
    for (const width of [1440, 1920, 2560]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.goto(getTenantUrl(mine.slug, "/dashboard"));
      const shell = await page.getByTestId("dashboard-shell").boundingBox();
      expect(shell, `shell não renderizou em ${width}px`).not.toBeNull();
      // Margem esquerda zero e largura igual à da janela (descontando barra de rolagem).
      expect(shell!.x).toBe(0);
      expect(shell!.width).toBeGreaterThanOrEqual(width - 20);
    }
  });
});
