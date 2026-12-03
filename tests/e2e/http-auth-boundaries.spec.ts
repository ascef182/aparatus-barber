import { randomUUID } from "node:crypto";
import { test, expect, request as playwrightRequest, type APIRequestContext } from "@playwright/test";
import Redis from "ioredis";
import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { getTenantUrl } from "@/lib/tenant-host";

/**
 * Fronteira de autenticação medida no servidor de verdade, por HTTP cru (sem
 * navegador, sem a UI esconder nada): o que importa é o status e se o dado
 * confidencial aparece na resposta, não se a tela redirecionou.
 *
 * Cobre: sem sessão, cookie adulterado, sessão expirada, sessão revogada
 * (logout) reutilizada, cliente final sem vínculo com a equipe e sessão de um
 * negócio usada no host de outro.
 */

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const redis = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379");

const suffix = randomUUID().slice(0, 6);
const PASSWORD = "e2e-http-boundary-password-1";
const orgA = { id: randomUUID(), slug: `http-a-${suffix}`, secret: `Cliente Sigiloso A ${suffix}` };
const orgB = { id: randomUUID(), slug: `http-b-${suffix}`, secret: `Cliente Sigiloso B ${suffix}` };
const ownerEmail = `owner-http-${suffix}@example.com`;
const customerEmail = `customer-http-${suffix}@example.com`;

const contexts: APIRequestContext[] = [];

async function newContext(): Promise<APIRequestContext> {
  const ctx = await playwrightRequest.newContext();
  contexts.push(ctx);
  return ctx;
}

/** Cadastro pela API real do Better Auth, no host do tenant: o cookie de sessão fica no contexto. */
async function signUp(email: string, slug: string): Promise<APIRequestContext> {
  const ctx = await newContext();
  const origin = getTenantUrl(slug);
  const response = await ctx.post(getTenantUrl(slug, "/api/auth/sign-up/email"), {
    headers: { origin },
    data: { name: "Pessoa Teste", email, password: PASSWORD },
  });
  expect(response.status(), await response.text()).toBe(200);
  return ctx;
}

async function sessionToken(ctx: APIRequestContext): Promise<string> {
  const { cookies } = await ctx.storageState();
  const cookie = cookies.find((c) => c.name.endsWith("session_token"));
  if (!cookie) throw new Error("cookie de sessão não foi gravado");
  return decodeURIComponent(cookie.value).split(".")[0];
}

/** Página do painel: o conteúdo sigiloso não pode aparecer, seja qual for o status. */
async function expectDashboardDenied(ctx: APIRequestContext, slug: string, secret: string) {
  const response = await ctx.get(getTenantUrl(slug, "/dashboard/customers"), { maxRedirects: 0 });
  const body = await response.text();
  expect(body).not.toContain(secret);
  const redirected = response.status() >= 300 && response.status() < 400;
  const streamedRedirect = body.includes("NEXT_REDIRECT") || body.includes("__next-page-redirect");
  expect(redirected || streamedRedirect, `status ${response.status()} sem redirecionamento`).toBe(true);
}

async function expectApisDenied(ctx: APIRequestContext, slug: string) {
  const exportResponse = await ctx.get(getTenantUrl(slug, "/api/gdpr/export"));
  expect(exportResponse.status()).toBe(401);
  expect(await exportResponse.text()).not.toContain("@example.com");

  const eraseResponse = await ctx.post(getTenantUrl(slug, "/api/gdpr/erase"), {
    headers: { origin: getTenantUrl(slug) },
    data: { confirm: true },
  });
  expect(eraseResponse.status()).toBe(401);

  const uploadResponse = await ctx.post(getTenantUrl(slug, "/api/media/upload"), {
    multipart: { kind: "service", file: { name: "x.png", mimeType: "image/png", buffer: Buffer.from("x") } },
  });
  expect([401, 403]).toContain(uploadResponse.status());
}

test.beforeAll(async () => {
  for (const org of [orgA, orgB]) {
    await prisma.organization.create({
      data: { id: org.id, name: `HTTP Boundary ${org.slug}`, slug: org.slug, timezone: "America/Sao_Paulo" },
    });
    await prisma.customer.create({
      data: { organizationId: org.id, name: org.secret, email: `${org.slug}-c@example.com` },
    });
  }
});

test.afterAll(async () => {
  await Promise.all(contexts.map((ctx) => ctx.dispose()));
  const users = await prisma.user.findMany({ where: { email: { in: [ownerEmail, customerEmail] } } });
  const userIds = users.map((u) => u.id);
  for (const org of [orgA, orgB]) {
    await prisma.customer.deleteMany({ where: { organizationId: org.id } });
    await prisma.member.deleteMany({ where: { organizationId: org.id } });
  }
  await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.account.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.organization.deleteMany({ where: { id: { in: [orgA.id, orgB.id] } } });
  await prisma.$disconnect();
  redis.disconnect();
});

test.describe.serial("fronteira de autenticação por HTTP", () => {
  let owner: APIRequestContext;

  test("sem cookie: painel não mostra dado e as APIs respondem 401", async () => {
    const anonymous = await newContext();
    await expectDashboardDenied(anonymous, orgA.slug, orgA.secret);
    await expectApisDenied(anonymous, orgA.slug);

    const health = await anonymous.get(getTenantUrl(orgA.slug, "/api/internal/health"));
    expect(health.status()).toBe(401);
  });

  test("controle: dono com sessão válida vê os próprios clientes", async () => {
    owner = await signUp(ownerEmail, orgA.slug);
    const user = await prisma.user.findUniqueOrThrow({ where: { email: ownerEmail } });
    await prisma.member.create({ data: { id: randomUUID(), organizationId: orgA.id, userId: user.id, role: "owner" } });

    const response = await owner.get(getTenantUrl(orgA.slug, "/dashboard/customers"));
    expect(response.status()).toBe(200);
    expect(await response.text()).toContain(orgA.secret);
  });

  test("sessão do negócio A no host do negócio B não vê nada de B", async () => {
    await expectDashboardDenied(owner, orgB.slug, orgB.secret);
  });

  test("cookie adulterado (assinatura inválida) não autentica", async () => {
    const forged = await newContext();
    const { cookies } = await owner.storageState();
    const real = cookies.find((c) => c.name.endsWith("session_token"));
    if (!real) throw new Error("cookie de sessão não encontrado");
    const token = decodeURIComponent(real.value).split(".")[0];
    const forgedCookie = `${real.name}=${encodeURIComponent(`${token}.assinatura-falsa`)}`;
    const response = await forged.get(getTenantUrl(orgA.slug, "/dashboard/customers"), {
      headers: { cookie: forgedCookie },
      maxRedirects: 0,
    });
    expect(await response.text()).not.toContain(orgA.secret);
    const exportResponse = await forged.get(getTenantUrl(orgA.slug, "/api/gdpr/export"), {
      headers: { cookie: forgedCookie },
    });
    expect(exportResponse.status()).toBe(401);
  });

  test("cliente final logado (sem vínculo com a equipe) não entra no painel", async () => {
    const customer = await signUp(customerEmail, orgA.slug);
    await expectDashboardDenied(customer, orgA.slug, orgA.secret);
    const upload = await customer.post(getTenantUrl(orgA.slug, "/api/media/upload"), {
      multipart: { kind: "service", file: { name: "x.png", mimeType: "image/png", buffer: Buffer.from("x") } },
    });
    expect(upload.status()).toBe(403);
  });

  test("sessão expirada não autoriza nada", async () => {
    const token = await sessionToken(owner);
    const stored = await redis.get(token);
    if (!stored) throw new Error("sessão não está no Redis");
    const parsed = JSON.parse(stored) as { session: { expiresAt: string } };
    parsed.session.expiresAt = new Date(Date.now() - 60_000).toISOString();
    const ttl = await redis.ttl(token);
    await redis.set(token, JSON.stringify(parsed), "EX", Math.max(ttl, 60));

    await expectDashboardDenied(owner, orgA.slug, orgA.secret);
    await expectApisDenied(owner, orgA.slug);
  });

  test("sessão revogada por logout não pode ser reutilizada", async () => {
    const fresh = await newContext();
    const origin = getTenantUrl(orgA.slug);
    const signIn = await fresh.post(getTenantUrl(orgA.slug, "/api/auth/sign-in/email"), {
      headers: { origin },
      data: { email: ownerEmail, password: PASSWORD },
    });
    expect(signIn.status()).toBe(200);
    const before = await fresh.get(getTenantUrl(orgA.slug, "/dashboard/customers"));
    expect(await before.text()).toContain(orgA.secret);

    const savedState = await fresh.storageState();
    const signOut = await fresh.post(getTenantUrl(orgA.slug, "/api/auth/sign-out"), { headers: { origin }, data: {} });
    expect(signOut.status()).toBe(200);

    const replay = await playwrightRequest.newContext({ storageState: savedState });
    contexts.push(replay);
    await expectDashboardDenied(replay, orgA.slug, orgA.secret);
    await expectApisDenied(replay, orgA.slug);
  });
});
