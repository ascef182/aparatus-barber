import { randomUUID } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { getTenantUrl } from "@/lib/tenant-host";
import { assertSafeToSeed } from "./global-setup";
import { DPA_VERSION } from "@/lib/legal/data-processing";

/**
 * "Dados da empresa" (antes um Impressum alemão) pelo caminho real:
 * - páginas públicas em /empresa, com a URL antiga redirecionando (308);
 * - wizard de cadastro: sem campos alemães, sem categoria médica, CNPJ
 *   validado pelo servidor (inválido recusado, válido gravado formatado);
 * - Configurações: país BR por padrão, CNPJ validado e gravado formatado.
 * Um único cadastro de dono (limite de 5 por minuto em lib/auth.ts).
 */

const PASSWORD = "e2e-company-password-1";
const suffix = randomUUID().slice(0, 6);
const publicOrg = { id: randomUUID(), slug: `emp-pub-${suffix}` };
const newSlug = `emp-novo-${suffix}`;
const emptySlug = `emp-vazio-${suffix}`;
const ownerEmail = `owner-emp-${suffix}@example.com`;
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });

const COMPANY_CNPJ = "34.496.827/0001-50"; // a mesma da página institucional
const VALID_RAW = "34496827000150";
const OTHER_VALID = "11.222.333/0001-81";
const OTHER_INVALID = "11.222.333/0001-80"; // dígito verificador errado

test.describe.configure({ mode: "serial" });

test.describe("Dados da empresa", () => {
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    assertSafeToSeed();
    await prisma.organization.create({ data: { id: publicOrg.id, name: "Barbearia Dados Públicos", slug: publicOrg.slug, timezone: "America/Sao_Paulo", defaultLocale: "en" } });
    await prisma.tenantImpressum.create({
      data: {
        organizationId: publicOrg.id, legalName: "Barbearia Dados LTDA", addressLine1: "Rua das Flores, 100", postalCode: "01310-100",
        city: "São Paulo", country: "BR", vatId: COMPANY_CNPJ, updatedBy: "e2e",
      },
    });
    const context = await browser.newContext();
    page = await context.newPage();
    await page.addInitScript(() => localStorage.setItem("aparatus:tour-dismissed", "1"));
    await page.goto(getTenantUrl(publicOrg.slug, "/sign-up"));
    await page.getByLabel("Name").fill("Owner Empresa");
    await page.getByLabel("Email").fill(ownerEmail);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();
    await page.waitForURL(/\/onboarding/, { timeout: 15_000 });
  });

  test.afterAll(async () => {
    await page.context().close();
    const orgIds = (await prisma.organization.findMany({ where: { slug: { in: [publicOrg.slug, newSlug, emptySlug] } }, select: { id: true } })).map((o) => o.id);
    const users = await prisma.user.findMany({ where: { email: ownerEmail }, select: { id: true } });
    const userIds = users.map((u) => u.id);
    await prisma.tenantImpressum.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.auditLog.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.location.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.member.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.account.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
    await prisma.$disconnect();
  });

  test("páginas públicas: /empresa mostra os dados e a URL antiga redireciona para ela", async ({ request }) => {
    // Plataforma
    const legacy = await request.get("/impressum", { maxRedirects: 0 });
    expect(legacy.status()).toBe(308);
    expect(legacy.headers()["location"]).toMatch(/\/empresa$/);

    await page.goto("/impressum");
    await expect(page).toHaveURL(/\/empresa$/);
    await expect(page.getByRole("heading", { name: "Company Information" })).toBeVisible();
    await expect(page.getByText(COMPANY_CNPJ)).toBeVisible();

    // O rodapé da landing leva à página nova.
    await page.goto("/");
    await expect(page.getByRole("link", { name: "Company Info" })).toHaveAttribute("href", "/empresa");

    // Sitemap lista só a URL nova.
    const sitemap = await (await request.get("/sitemap.xml")).text();
    expect(sitemap).toContain("/empresa");
    expect(sitemap).not.toContain("/impressum");

    // Tenant
    const legacyTenant = await request.get(getTenantUrl(publicOrg.slug, "/legal/impressum"), { maxRedirects: 0 });
    expect(legacyTenant.status()).toBe(308);
    expect(legacyTenant.headers()["location"]).toMatch(/\/legal\/empresa$/);
    await page.goto(getTenantUrl(publicOrg.slug, "/legal/impressum"));
    await expect(page).toHaveURL(/\/legal\/empresa$/);
    await expect(page.getByText("Barbearia Dados LTDA")).toBeVisible();
    await expect(page.getByText(COMPANY_CNPJ)).toBeVisible();
  });

  test("wizard: sem campos alemães, sem categoria médica, e o CNPJ é validado no servidor", async () => {
    await page.goto("/onboarding");
    await page.getByPlaceholder("Business name").fill(`CNPJ Teste ${suffix}`);
    await page.getByPlaceholder("web-address").fill(newSlug);

    // Só as categorias suportadas (mais "Outro").
    await page.getByRole("combobox").click();
    const options = await page.getByRole("option").allInnerTexts();
    expect(options.map((o) => o.trim()).sort()).toEqual(["Barbershop", "Beauty salon", "Hair salon", "Nail salon", "Other"]);
    await page.getByRole("option", { name: "Barbershop" }).click();

    await page.getByPlaceholder("Street and number").fill("Rua A, 10");
    await page.getByPlaceholder("Postal code").fill("01310-100");
    await page.getByPlaceholder("City").fill("São Paulo");
    await page.getByRole("button", { name: "Continue" }).click();

    // Passo 2: nada de Registergericht / Registernummer / USt-IdNr.; país BR; CNPJ.
    await expect(page.getByText(/Company details/)).toBeVisible();
    await expect(page.getByPlaceholder(/Register court|Register number|Registergericht|USt-IdNr/i)).toHaveCount(0);
    await expect(page.getByPlaceholder("Country (ISO-2, e.g. BR)")).toHaveValue("BR");
    // O aceite é do Acordo de Tratamento de Dados Pessoais (LGPD), e o rótulo leva ao texto.
    await expect(page.getByRole("link", { name: "I have read and accept the Personal Data Processing Agreement (DPA, LGPD)" })).toHaveAttribute("href", "/dpa");
    await page.getByRole("checkbox").check();

    // CNPJ inválido: o servidor recusa, nada é criado.
    await page.getByPlaceholder("CNPJ (optional)").fill("34.496.827/0001-51");
    await page.getByRole("button", { name: "Create business" }).click();
    await expect(page.getByText("CNPJ inválido. Confira os 14 caracteres.")).toBeVisible();
    expect(await prisma.organization.count({ where: { slug: newSlug } })).toBe(0);

    // CNPJ válido, só com dígitos: cria e grava formatado.
    await page.getByPlaceholder("CNPJ (optional)").fill(VALID_RAW);
    await page.getByRole("button", { name: "Create business" }).click();
    // A organização aparece antes de a transação gravar os dados da empresa: espera pelo registro certo.
    await expect
      .poll(async () => {
        const created = await prisma.organization.findUnique({ where: { slug: newSlug } });
        return created ? prisma.tenantImpressum.count({ where: { organizationId: created.id } }) : 0;
      })
      .toBe(1);
    const org = await prisma.organization.findUniqueOrThrow({ where: { slug: newSlug } });
    const impressum = await prisma.tenantImpressum.findUniqueOrThrow({ where: { organizationId: org.id } });
    expect(impressum.vatId).toBe(COMPANY_CNPJ);
    expect(impressum.country).toBe("BR");
    expect(org.category).toBe("BARBERSHOP");
    // O aceite grava a versão do acordo que estava em vigor.
    const accepted = await prisma.auditLog.findFirstOrThrow({ where: { organizationId: org.id, action: "DPA_ACCEPTED" } });
    expect(accepted.metadata).toMatchObject({ version: DPA_VERSION });
    await prisma.organization.update({ where: { id: org.id }, data: { defaultLocale: "en" } }); // textos da tela em inglês
  });

  test("Configurações: CNPJ vem preenchido, inválido é recusado e válido é gravado formatado", async () => {
    const org = await prisma.organization.findUniqueOrThrow({ where: { slug: newSlug } });
    await page.goto(getTenantUrl(newSlug, "/dashboard/settings"));
    await page.getByRole("tab", { name: "Legal" }).click();
    await expect(page.getByRole("heading", { name: "Company details" }).or(page.getByText("Company details", { exact: true }).first())).toBeVisible();

    const cnpj = page.getByLabel("CNPJ (e.g. 00.000.000/0000-00)");
    await expect(cnpj).toHaveValue(COMPANY_CNPJ);
    await expect(page.getByLabel("Country (ISO-2, e.g. BR)")).toHaveValue("BR");
    await expect(page.getByLabel(/Register court|Register number/)).toHaveCount(0);

    await cnpj.fill(OTHER_INVALID);
    await page.getByRole("button", { name: "Save company details" }).click();
    await expect(page.getByText("CNPJ inválido. Confira os 14 caracteres.")).toBeVisible();
    expect((await prisma.tenantImpressum.findUniqueOrThrow({ where: { organizationId: org.id } })).vatId).toBe(COMPANY_CNPJ);

    await cnpj.fill(OTHER_VALID.replace(/\D/g, ""));
    await page.getByRole("button", { name: "Save company details" }).click();
    await expect(page.getByText("Company details saved.")).toBeVisible();
    expect((await prisma.tenantImpressum.findUniqueOrThrow({ where: { organizationId: org.id } })).vatId).toBe(OTHER_VALID);

    // A página pública do negócio mostra o CNPJ novo.
    await page.goto(getTenantUrl(newSlug, "/legal/empresa"));
    await expect(page.getByText(OTHER_VALID)).toBeVisible();
  });

  test("Configurações de um negócio ainda sem dados da empresa: o país já vem como BR, não DE", async () => {
    const owner = await prisma.user.findUniqueOrThrow({ where: { email: ownerEmail } });
    const empty = await prisma.organization.create({ data: { id: randomUUID(), name: "Negócio Sem Dados", slug: emptySlug, timezone: "America/Sao_Paulo", defaultLocale: "en" } });
    await prisma.member.create({ data: { id: randomUUID(), organizationId: empty.id, userId: owner.id, role: "owner" } });
    await page.goto(getTenantUrl(emptySlug, "/dashboard/settings"));
    await page.getByRole("tab", { name: "Legal" }).click();
    await expect(page.getByLabel("Country (ISO-2, e.g. BR)")).toHaveValue("BR");
    await expect(page.getByLabel("CNPJ (e.g. 00.000.000/0000-00)")).toHaveValue("");
  });
});
