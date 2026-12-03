import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { hashPassword } from "better-auth/crypto";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

/**
 * Recuperação de senha de ponta a ponta pelo handler HTTP real do Better Auth
 * (mesma configuração de produção: origem confiável, rate limit no Redis,
 * Postgres de verdade). Só o envio do e-mail é simulado, e é dele que o teste
 * tira o link, como a pessoa faria na caixa de entrada.
 */

// O Better Auth DESLIGA a checagem de origem quando NODE_ENV é "test"; sem isto
// o teste de redirectTo externo mediria uma configuração que não existe em uso.
const outbox = vi.hoisted(() => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("TEST", ""); // o Vitest define TEST=true, que também conta
  return [] as { to: string; text: string }[];
});
vi.mock("resend", () => ({
  Resend: class {
    emails = {
      send: async (mail: { to: string; text: string }) => {
        outbox.push(mail);
        return { data: { id: "email_test" }, error: null };
      },
    };
  },
}));

const OLD_PASSWORD = "senha-antiga-123";
const NEW_PASSWORD = "senha-nova-456789";
const userIds: string[] = [];
let base = "";
let appOrigin = "";

beforeAll(async () => {
  base = (await auth.$context).baseURL;
  appOrigin = new URL(base).origin;
});

afterAll(async () => {
  await prisma.account.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

async function createUser(): Promise<string> {
  const id = randomUUID();
  const email = `reset-${id}@example.com`;
  userIds.push(id);
  await prisma.user.create({ data: { id, name: "Reset", email, emailVerified: true } });
  await prisma.account.create({
    data: {
      id: randomUUID(),
      userId: id,
      providerId: "credential",
      accountId: id,
      password: await hashPassword(OLD_PASSWORD),
    },
  });
  return email;
}

// IP novo a cada chamada: o rate limit é por IP e tem teste próprio abaixo.
const randomIp = () => `10.${[0, 0, 0].map(() => Math.floor(Math.random() * 250)).join(".")}`;

function call(path: string, body?: unknown, extra: Record<string, string> = {}) {
  return auth.handler(
    new Request(`${base}${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        origin: appOrigin,
        "x-forwarded-for": randomIp(),
        ...(body ? { "content-type": "application/json" } : {}),
        ...extra,
      },
      body: body ? JSON.stringify(body) : undefined,
    }),
  );
}

const requestReset = (email: string, extra?: Record<string, string>) =>
  call("/request-password-reset", { email, redirectTo: `${appOrigin}/reset-password` }, extra);

const signIn = (email: string, password: string) =>
  call("/sign-in/email", { email, password });

const cookieOf = (response: Response) =>
  response.headers.getSetCookie().map((raw) => raw.split(";")[0]).join("; ");

const sessionEmail = async (cookie: string) =>
  (await auth.api.getSession({ headers: new Headers({ cookie }) }))?.user.email ?? null;

/** Segue o link do e-mail e devolve o token que a tela /reset-password recebe. */
async function tokenFromMail(email: string): Promise<string> {
  const mail = outbox.findLast((item) => item.to === email);
  if (!mail) throw new Error(`nenhum e-mail para ${email}`);
  const link = mail.text.match(/https?:\/\/\S*\/reset-password\/\S+/)?.[0];
  if (!link) throw new Error("e-mail sem link de redefinição");
  const redirect = await auth.handler(new Request(link, { headers: { "x-forwarded-for": randomIp() } }));
  const location = new URL(redirect.headers.get("location") ?? "");
  expect(location.origin).toBe(appOrigin);
  expect(location.pathname).toBe("/reset-password");
  return location.searchParams.get("token") ?? "";
}

describe("recuperação de senha", () => {
  test("o link do e-mail troca a senha: a antiga para de entrar e a nova entra", async () => {
    const email = await createUser();
    expect((await requestReset(email)).status).toBe(200);
    const token = await tokenFromMail(email);

    expect((await call("/reset-password", { token, newPassword: NEW_PASSWORD })).status).toBe(200);

    expect((await signIn(email, OLD_PASSWORD)).status).toBe(401);
    expect((await signIn(email, NEW_PASSWORD)).status).toBe(200);
  });

  test("redefinir a senha derruba as sessões abertas (sessão roubada não sobrevive)", async () => {
    const email = await createUser();
    const stolen = cookieOf(await signIn(email, OLD_PASSWORD));
    expect(await sessionEmail(stolen)).toBe(email);

    await requestReset(email);
    const token = await tokenFromMail(email);
    expect((await call("/reset-password", { token, newPassword: NEW_PASSWORD })).status).toBe(200);

    expect(await sessionEmail(stolen)).toBeNull();
  });

  test("o link só funciona uma vez", async () => {
    const email = await createUser();
    await requestReset(email);
    const token = await tokenFromMail(email);
    expect((await call("/reset-password", { token, newPassword: NEW_PASSWORD })).status).toBe(200);

    expect((await call("/reset-password", { token, newPassword: "outra-senha-999" })).status).toBe(400);
    expect((await signIn(email, "outra-senha-999")).status).toBe(401);
  });

  test("o link vence depois de 1 hora", async () => {
    const email = await createUser();
    await requestReset(email);
    const token = await tokenFromMail(email);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 61 * 60_000 });
    try {
      expect((await call("/reset-password", { token, newPassword: NEW_PASSWORD })).status).toBe(400);
    } finally {
      vi.useRealTimers();
    }
    expect((await signIn(email, OLD_PASSWORD)).status).toBe(200);
  });

  test("a resposta é idêntica para e-mail que existe e que não existe, e só o que existe recebe e-mail", async () => {
    const email = await createUser();
    const ghost = `ninguem-${randomUUID()}@example.com`;

    const real = await requestReset(email);
    const fake = await requestReset(ghost);

    expect(fake.status).toBe(real.status);
    expect(await fake.json()).toEqual(await real.json());
    expect(outbox.filter((item) => item.to === email)).toHaveLength(1);
    expect(outbox.filter((item) => item.to === ghost)).toHaveLength(0);
  });

  test("não envia o token para um endereço de fora (redirectTo de outro site)", async () => {
    const email = await createUser();
    const response = await call("/request-password-reset", {
      email,
      redirectTo: "https://atacante.example/reset-password",
    });
    expect(response.status).toBe(403);
    expect(outbox.filter((item) => item.to === email)).toHaveLength(0);
  });

  test("o mesmo IP não dispara um segundo e-mail dentro de 5 minutos", async () => {
    const email = await createUser();
    const ip = { "x-forwarded-for": randomIp() };

    expect((await requestReset(email, ip)).status).toBe(200);
    expect((await requestReset(email, ip)).status).toBe(429);
    expect(outbox.filter((item) => item.to === email)).toHaveLength(1);
  });
});
