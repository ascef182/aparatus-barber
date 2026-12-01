/**
 * Gera as capturas de tela REAIS do produto usadas na landing
 * (public/landing/*.png): cria um negócio de exemplo com dados realistas no
 * banco LOCAL, entra como dono e fotografa o painel e a agenda, em português
 * e em inglês. Rode de novo sempre que a interface mudar, para a landing
 * nunca mostrar uma tela que não existe mais.
 *
 * Pré-requisitos: banco e Redis locais no ar e `pnpm dev` rodando.
 *   pnpm landing:screenshots
 *
 * Segurança: recusa rodar contra banco que não pareça local (mesma trava do
 * seed dos testes E2E). Apaga o negócio de exemplo e o usuário temporário no
 * fim, a menos que se passe --keep.
 */
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Page } from "@playwright/test";
import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { assertSafeToSeed } from "../tests/e2e/global-setup";
import { DEMO_SLUG } from "@/lib/demo/demo-data";
import { purgeDemoOrg, seedDemoOrg } from "@/lib/demo/seed-demo-org";
import { getTenantUrl } from "@/lib/tenant-host";

const BASE = process.env.LANDING_BASE_URL ?? "http://lvh.me:3000";
const OUT = join(process.cwd(), "public", "landing");
const KEEP = process.argv.includes("--keep");
const PASSWORD = `Demo-${randomUUID()}`;

async function waitForServer() {
  try {
    const res = await fetch(`${BASE}/sign-in`, { redirect: "manual" });
    if (res.status >= 500) throw new Error(`HTTP ${res.status}`);
  } catch (error) {
    throw new Error(`O servidor não respondeu em ${BASE}. Rode \`pnpm dev\` antes. (${(error as Error).message})`);
  }
}

/** Esconde o indicador do Next (só existe em desenvolvimento) e espera as animações de entrada. */
async function prepare(page: Page) {
  await page.addStyleTag({
    // nextjs-portal: indicador do Next (só em desenvolvimento). O segundo seletor
    // esconde o aviso de 2FA: o dono do negócio de exemplo é tratado como já protegido
    // (a sessão fica em cache no Redis e não enxerga o banco atualizado).
    content: `nextjs-portal{display:none !important} main > div:has(> a[href="/dashboard/settings"]){display:none !important}`,
  });
  await page.waitForTimeout(2600);
  // O link do negócio mostra o host de desenvolvimento (.lvh.me:3000); troca só o
  // domínio pelo que aparece em produção, o resto da tela é exatamente o app.
  // Feito DEPOIS da espera: antes disso a hidratação do React sobrescreve o texto.
  await page.evaluate((slug) => {
    for (const el of document.querySelectorAll("aside p")) {
      if (el.textContent?.includes(".lvh.me")) el.textContent = `${slug}.bladiq.com`;
    }
  }, DEMO_SLUG);
}

/** Clica e confirma que o clique pegou: logo após carregar, a página pode ainda não ter hidratado. */
async function selectView(page: Page, name: string) {
  const button = page.getByRole("button", { name, exact: true });
  for (let attempt = 0; attempt < 8; attempt++) {
    await button.click();
    if ((await button.getAttribute("aria-pressed")) === "true") return;
    await page.waitForTimeout(500);
  }
  throw new Error(`Não consegui selecionar a visão "${name}".`);
}

async function deleteUser(prisma: PrismaClient, userId: string) {
  await prisma.session.deleteMany({ where: { userId } });
  await prisma.account.deleteMany({ where: { userId } });
  await prisma.member.deleteMany({ where: { userId } });
  await prisma.user.delete({ where: { id: userId } });
}

/** Usuários temporários de execuções anteriores que falharam antes da limpeza. */
async function purgeStaleDemoUsers(prisma: PrismaClient) {
  const stale = await prisma.user.findMany({ where: { email: { startsWith: "demo-", endsWith: "@example.com" } }, select: { id: true } });
  for (const user of stale) await deleteUser(prisma, user.id);
}

async function main() {
  assertSafeToSeed();
  await waitForServer();
  mkdirSync(OUT, { recursive: true });
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  const email = `demo-${randomUUID().slice(0, 8)}@example.com`;
  let userId: string | undefined;

  try {
    await purgeStaleDemoUsers(prisma);
    const { organizationId, bookingCount } = await seedDemoOrg(prisma, { locale: "pt" });
    console.log(`Negócio de exemplo criado: ${bookingCount} reservas.`);

    const browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, locale: "en-US" });
    // Dono que já viu o tour e já aceitou os cookies, como um usuário de verdade no dia a dia.
    await context.addInitScript(() => {
      localStorage.setItem("aparatus:tour-dismissed", "1");
      localStorage.setItem("bladiq-cookie-consent", "1");
    });

    const signUp = await context.request.post(`${BASE}/api/auth/sign-up/email`, {
      headers: { origin: BASE },
      data: { name: "Marina Alves", email, password: PASSWORD },
    });
    if (!signUp.ok()) throw new Error(`Cadastro do usuário de exemplo falhou: HTTP ${signUp.status()}`);

    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    userId = user.id;
    await prisma.member.create({ data: { id: randomUUID(), organizationId, userId: user.id, role: "owner" } });
    // Dono com 2FA ativo: sem isso o painel mostra o aviso de segurança.
    await prisma.user.update({ where: { id: user.id }, data: { twoFactorEnabled: true, emailVerified: true } });

    const page = await context.newPage();
    for (const locale of ["pt", "en"] as const) {
      await prisma.organization.update({ where: { id: organizationId }, data: { defaultLocale: locale } });
      await prisma.service.findMany({ where: { organizationId } }).then(async (services) => {
        // Os nomes dos serviços acompanham o idioma da captura.
        const { DEMO_SERVICES } = await import("@/lib/demo/demo-data");
        for (const [i, service] of services.sort((a, b) => a.sortOrder - b.sortOrder).entries()) {
          await prisma.service.update({ where: { id: service.id }, data: { name: locale === "en" ? DEMO_SERVICES[i]!.nameEn : DEMO_SERVICES[i]!.name } });
        }
      });
      // Domínio com ponto na frente: o cookie precisa valer no subdomínio do negócio, não só na raiz.
      await context.addCookies([{ name: "NEXT_LOCALE", value: locale, domain: `.${new URL(BASE).hostname}`, path: "/" }]);

      await page.goto(getTenantUrl(DEMO_SLUG, "/dashboard?range=30"));
      await page.getByRole("heading", { level: 1 }).waitFor();
      await prepare(page);
      await page.screenshot({ path: join(OUT, `dashboard-${locale}.png`) });

      await page.goto(getTenantUrl(DEMO_SLUG, "/dashboard/agenda"));
      await selectView(page, locale === "en" ? "Board" : "Quadro");
      await prepare(page);
      await page.screenshot({ path: join(OUT, `agenda-board-${locale}.png`) });
      console.log(`Capturas ${locale} salvas em public/landing/.`);
    }
    await browser.close();
  } finally {
    // Limpa mesmo quando algo falha no meio, para não deixar usuário e negócio de exemplo para trás.
    if (!KEEP) {
      if (userId) await deleteUser(prisma, userId);
      await purgeDemoOrg(prisma);
    }
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
