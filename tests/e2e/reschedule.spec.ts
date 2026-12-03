import { randomUUID } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { getTenantUrl } from "@/lib/tenant-host";

/**
 * Remarcação pelo cliente (área de conta do tenant). Self-contained, no
 * padrão de tenant-isolation.spec.ts: tenant e reservas seedados via Prisma,
 * cliente cadastrado pelo formulário real (sessão de navegador de verdade).
 *
 * Idioma: Playwright manda Accept-Language en-US, então a UI vem em inglês;
 * o tenant também é "en" porque as datas da lista usam organization.defaultLocale.
 * Expediente 09:00-11:00 todos os dias (poucos horários, Tab curto no teste de teclado).
 */

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });

const suffix = randomUUID().slice(0, 6);
const slug = `rs-${suffix}`;
const orgId = randomUUID();
const email = `rs-customer-${suffix}@example.com`;
const password = "e2e-reschedule-password-1";
const TIMEZONE = "America/Sao_Paulo";

const SERVICES = {
  inside: "Corte Dentro",
  outside: "Corte Fora",
  keyboard: "Corte Teclado",
  staffPaid: "Staff Pago",
  staffCancel: "Staff Cancela",
  staffMove: "Staff Remarca",
} as const;
const STAFF_KEYS = ["staffPaid", "staffCancel", "staffMove"] as const;
const ownerEmail = `rs-owner-${suffix}@example.com`;
const DAY = 86_400_000;

function formatDate(date: Date) {
  return new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: TIMEZONE }).format(date);
}

test.beforeAll(async () => {
  await prisma.organization.create({
    data: { id: orgId, name: `Reschedule Org ${suffix}`, slug, timezone: TIMEZONE, defaultLocale: "en", subscriptionStatus: "TRIALING" },
  });
  const location = await prisma.location.create({
    data: { organizationId: orgId, name: "Filial", addressLine1: "Rua 1", postalCode: "00000", city: "SP" },
  });
  const staff = await prisma.staff.create({ data: { organizationId: orgId, locationId: location.id, displayName: "Staff Reschedule" } });
  await prisma.staffWorkingHours.createMany({
    data: Array.from({ length: 7 }, (_, weekday) => ({ organizationId: orgId, staffId: staff.id, weekday, startTime: "09:00", endTime: "11:00" })),
  });
  const now = Date.now();
  const startFor = {
    inside: now + 5 * DAY,
    outside: now + 2 * 3_600_000,
    keyboard: now + 6 * DAY,
    staffPaid: now + 2 * DAY,
    staffCancel: now + 2 * DAY + 3_600_000,
    staffMove: now + 2 * DAY + 2 * 3_600_000,
  } as const;
  const bookings: { key: keyof typeof SERVICES; serviceId: string }[] = [];
  for (const key of Object.keys(SERVICES) as (keyof typeof SERVICES)[]) {
    const service = await prisma.service.create({
      data: { organizationId: orgId, name: SERVICES[key], durationMinutes: 30, priceInCents: 3000, currency: "BRL", paymentMode: "ON_SITE" },
    });
    await prisma.staffService.create({ data: { organizationId: orgId, staffId: staff.id, serviceId: service.id } });
    bookings.push({ key, serviceId: service.id });
  }
  // Customer + bookings só depois do cadastro do usuário (ver seedCustomerBookings).
  seed = { locationId: location.id, staffId: staff.id, bookings, startFor };
  // Reservas do staff não dependem do cadastro do cliente: cliente de balcão, sem usuário.
  const walkIn = await prisma.customer.create({ data: { organizationId: orgId, name: "Cliente Balcao", email: `rs-walkin-${suffix}@example.com` } });
  await seedBookings(walkIn.id, (key) => (STAFF_KEYS as readonly string[]).includes(key));
});

let seed: {
  locationId: string;
  staffId: string;
  bookings: { key: keyof typeof SERVICES; serviceId: string }[];
  startFor: Record<keyof typeof SERVICES, number>;
};

test.afterAll(async () => {
  const users = await prisma.user.findMany({ where: { email: { in: [email, ownerEmail] } } });
  await prisma.member.deleteMany({ where: { organizationId: orgId } });
  await prisma.booking.deleteMany({ where: { organizationId: orgId } });
  await prisma.customer.deleteMany({ where: { organizationId: orgId } });
  await prisma.staffService.deleteMany({ where: { organizationId: orgId } });
  await prisma.staffWorkingHours.deleteMany({ where: { organizationId: orgId } });
  await prisma.service.deleteMany({ where: { organizationId: orgId } });
  await prisma.staff.deleteMany({ where: { organizationId: orgId } });
  await prisma.location.deleteMany({ where: { organizationId: orgId } });
  await prisma.session.deleteMany({ where: { userId: { in: users.map((u) => u.id) } } });
  await prisma.account.deleteMany({ where: { userId: { in: users.map((u) => u.id) } } });
  await prisma.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
  await prisma.organization.deleteMany({ where: { id: orgId } });
  await prisma.$disconnect();
});

async function seedBookings(customerId: string, include: (key: keyof typeof SERVICES) => boolean) {
  for (const { key, serviceId } of seed.bookings.filter(({ key: k }) => include(k))) {
    const startAt = new Date(seed.startFor[key]);
    const paid = key === "staffPaid";
    await prisma.booking.create({
      data: {
        organizationId: orgId,
        locationId: seed.locationId,
        staffId: seed.staffId,
        serviceId,
        customerId,
        startAt,
        endAt: new Date(startAt.getTime() + 30 * 60_000),
        status: "CONFIRMED",
        priceInCents: 3000,
        currency: "BRL",
        ...(paid ? { paymentMode: "DEPOSIT" as const, paymentStatus: "PAID" as const, onlinePaymentAmountInCents: 1500, paymentReceivedInCents: 1500 } : {}),
      },
    });
  }
}

async function signUpCustomerAndSeed(page: Page) {
  await page.goto(getTenantUrl(slug, "/account/sign-in"));
  await page.getByRole("button", { name: "Create account" }).first().click();
  await page.getByLabel("Name").fill("Cliente Remarcar");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Create account" }).last().click();
  await page.waitForURL(/\/account$/, { timeout: 15_000 });

  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  const customer = await prisma.customer.upsert({
    where: { id: (await prisma.customer.findFirst({ where: { organizationId: orgId, userId: user.id } }))?.id ?? randomUUID() },
    update: {},
    create: { organizationId: orgId, name: "Cliente Remarcar", email, userId: user.id },
  });
  await seedBookings(customer.id, (key) => !(STAFF_KEYS as readonly string[]).includes(key));
}

function card(page: Page, service: string) {
  return page.getByRole("article").filter({ hasText: service });
}

/** Seleciona um dia a partir de hoje pelo atributo data-day (mesmo padrão de guest-booking-payment.spec.ts). */
async function pickDay(page: Page, daysAhead: number) {
  const target = new Date();
  target.setDate(target.getDate() + daysAhead);
  const dayLocator = page.locator(`[data-day="${target.toLocaleDateString()}"]`);
  if (!(await dayLocator.isVisible().catch(() => false))) {
    await page.getByRole("button", { name: "Go to the Next Month" }).click();
  }
  await dayLocator.click();
}

test.describe.configure({ mode: "serial" });

test.describe("Remarcação pelo cliente", () => {
  test("cliente remarca a própria reserva para outro horário e vê o novo horário", async ({ page }) => {
    await signUpCustomerAndSeed(page);
    await page.goto(getTenantUrl(slug, "/account/bookings"));

    const insideCard = card(page, SERVICES.inside);
    const before = await prisma.booking.findFirstOrThrow({ where: { organizationId: orgId, service: { name: SERVICES.inside } } });
    await insideCard.getByRole("button", { name: "Reschedule" }).click();

    const dialog = page.getByRole("dialog", { name: "Reschedule booking" });
    await expect(dialog).toBeVisible();
    await pickDay(page, 8);
    const firstSlot = dialog.getByTestId("reschedule-slot").first();
    await expect(firstSlot).toBeVisible({ timeout: 15_000 });
    await firstSlot.click();
    await expect(firstSlot).toHaveAttribute("aria-pressed", "true");
    await dialog.getByRole("button", { name: "Confirm new time" }).click();

    await expect(dialog).toBeHidden();
    await expect(page.getByText(/Booking rescheduled to/)).toBeVisible();

    const after = await prisma.booking.findUniqueOrThrow({ where: { id: before.id } });
    expect(after.startAt.getTime()).not.toBe(before.startAt.getTime());
    expect(after.rescheduleCount).toBe(1);
    // A lista recarregada mostra o dia novo (e não mais o antigo, que é outro dia).
    await expect(insideCard).toContainText(formatDate(after.startAt));
    expect(formatDate(after.startAt)).not.toBe(formatDate(before.startAt));
  });

  test("fora da janela o botão fica desabilitado e explica o motivo em texto", async ({ page }) => {
    await page.goto(getTenantUrl(slug, "/account/sign-in"));
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in" }).last().click();
    await page.waitForURL(/\/account$/, { timeout: 15_000 });
    await page.goto(getTenantUrl(slug, "/account/bookings"));

    const outsideCard = card(page, SERVICES.outside);
    const button = outsideCard.getByRole("button", { name: "Reschedule" });
    await expect(button).toBeDisabled();
    await expect(outsideCard.getByText("Too late to reschedule from your account. Please contact the business.")).toBeVisible();
    await expect(button).toHaveAccessibleDescription(/Too late to reschedule/);
    await button.click({ force: true });
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("operável só por teclado: abre, Esc devolve o foco, escolhe dia e horário e confirma", async ({ page }) => {
    await page.goto(getTenantUrl(slug, "/account/sign-in"));
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in" }).last().click();
    await page.waitForURL(/\/account$/, { timeout: 15_000 });
    await page.goto(getTenantUrl(slug, "/account/bookings"));

    const trigger = card(page, SERVICES.keyboard).getByRole("button", { name: "Reschedule" });
    await trigger.focus();
    await page.keyboard.press("Enter");

    const dialog = page.getByRole("dialog", { name: "Reschedule booking" });
    await expect(dialog).toBeVisible();

    // Esc fecha e o foco volta ao gatilho.
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();

    await page.keyboard.press("Enter");
    await expect(dialog).toBeVisible();

    // Tab até um dia do calendário (roving tabindex), anda uma semana e seleciona.
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press("Tab");
      if (await page.evaluate(() => document.activeElement?.hasAttribute("data-day") ?? false)) break;
    }
    await expect(page.locator("[data-day]:focus")).toHaveCount(1);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");

    const firstSlot = dialog.getByTestId("reschedule-slot").first();
    await expect(firstSlot).toBeVisible({ timeout: 15_000 });
    const confirm = dialog.getByRole("button", { name: "Confirm new time" });
    await expect(confirm).toBeDisabled();

    // Tab até o primeiro horário, Enter seleciona, Tab até o botão de confirmar.
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press("Tab");
      if (await firstSlot.evaluate((el) => el === document.activeElement)) break;
    }
    await expect(firstSlot).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(firstSlot).toHaveAttribute("aria-pressed", "true");
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press("Tab");
      if (await confirm.evaluate((el) => el === document.activeElement)) break;
    }
    await expect(confirm).toBeFocused();
    await page.keyboard.press("Enter");

    await expect(dialog).toBeHidden();
    await expect(page.getByText(/Booking rescheduled to/)).toBeVisible();
    const row = await prisma.booking.findFirstOrThrow({ where: { organizationId: orgId, service: { name: SERVICES.keyboard } } });
    expect(row.rescheduleCount).toBe(1);
  });
});

test.describe("Agenda do staff: remarcar e cancelar reserva", () => {
  test("cancelar mostra o reembolso integral quando há pagamento online; cancelar e remarcar funcionam", async ({ page }) => {
    // Owner: cadastro real pelo formulário + Member criado direto (mesmo atalho de tenant-isolation.spec.ts).
    await page.goto(getTenantUrl(slug, "/sign-up"));
    await page.getByLabel("Name").fill("Owner Reschedule");
    await page.getByLabel("Email").fill(ownerEmail);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Create account" }).click();
    await page.waitForURL(/\/onboarding/, { timeout: 15_000 });
    const owner = await prisma.user.findUniqueOrThrow({ where: { email: ownerEmail } });
    await prisma.member.create({ data: { id: randomUUID(), organizationId: orgId, userId: owner.id, role: "owner" } });

    // O tour de primeira visita cobre a tela; a flag de "já visto" fica em localStorage.
    await page.addInitScript(() => window.localStorage.setItem("aparatus:tour-dismissed", "1"));
    await page.goto(getTenantUrl(slug, "/dashboard/agenda"));

    // Reserva com sinal pago: o diálogo promete o sinal de volta; "Voltar" não cancela nada.
    const paidCard = card(page, SERVICES.staffPaid);
    const paidDialog = page.getByRole("alertdialog", { name: "Cancel this booking?" });
    // O HTML do servidor mostra o botão antes de o React assumir a página:
    // repete o clique até o diálogo abrir.
    await expect(async () => {
      await paidCard.getByRole("button", { name: "Cancel booking" }).click({ timeout: 2000 });
      await expect(paidDialog).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 30_000 });
    await expect(paidDialog).toContainText("The customer will get the deposit back in full.");
    await expect(paidDialog.getByLabel("Reason (optional)")).toHaveAttribute("maxlength", "500");
    await paidDialog.getByRole("button", { name: "Back" }).click();
    await expect(paidDialog).toBeHidden();
    const paidRow = await prisma.booking.findFirstOrThrow({ where: { organizationId: orgId, service: { name: SERVICES.staffPaid } } });
    expect(paidRow.status).toBe("CONFIRMED");

    // Reserva sem pagamento online: sem a frase de reembolso; motivo vai como texto puro.
    const cancelCard = card(page, SERVICES.staffCancel);
    await cancelCard.getByRole("button", { name: "Cancel booking" }).click();
    const cancelDialog = page.getByRole("alertdialog", { name: "Cancel this booking?" });
    await expect(cancelDialog).not.toContainText("deposit back");
    const reason = "Barber is sick <b>sorry</b>";
    await cancelDialog.getByLabel("Reason (optional)").fill(reason);
    await cancelDialog.getByRole("button", { name: "Cancel booking" }).click();
    await expect(page.getByText("Booking cancelled.")).toBeVisible();
    await expect
      .poll(async () => (await prisma.booking.findFirstOrThrow({ where: { organizationId: orgId, service: { name: SERVICES.staffCancel } } })).status)
      .toBe("CANCELLED");
    const cancelled = await prisma.booking.findFirstOrThrow({ where: { organizationId: orgId, service: { name: SERVICES.staffCancel } } });
    expect(cancelled.cancellationReason).toBe(reason);
    await expect(page.locator("b", { hasText: "sorry" })).toHaveCount(0);

    // Remarcar pelo staff.
    const moveCard = card(page, SERVICES.staffMove);
    const before = await prisma.booking.findFirstOrThrow({ where: { organizationId: orgId, service: { name: SERVICES.staffMove } } });
    await moveCard.getByRole("button", { name: "Reschedule" }).click();
    const sheet = page.getByRole("dialog", { name: "Reschedule booking" });
    await expect(sheet).toBeVisible();
    await pickDay(page, 4);
    const slot = sheet.getByTestId("reschedule-slot").first();
    await expect(slot).toBeVisible({ timeout: 15_000 });
    await slot.click();
    await sheet.getByRole("button", { name: "Confirm new time" }).click();
    await expect(sheet).toBeHidden();
    await expect(page.getByText("Booking rescheduled.")).toBeVisible();
    const after = await prisma.booking.findUniqueOrThrow({ where: { id: before.id } });
    expect(after.startAt.getTime()).not.toBe(before.startAt.getTime());
  });
});
