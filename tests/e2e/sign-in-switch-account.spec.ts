import { randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";
import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { assertSafeToSeed } from "./global-setup";

/**
 * Quem está logado numa conta SEM negócio e abre /sign-in ("Entrar" na landing)
 * precisa saber em qual conta está e conseguir trocar. Sem isso a pessoa só via
 * "criar meu negócio" e não tinha como voltar ao formulário de login.
 */

const PASSWORD = "e2e-switch-password-1";
const email = `sem-negocio-${randomUUID().slice(0, 8)}@example.com`;
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

test.describe("Sign-in de uma conta sem negócio", () => {
  test.beforeAll(() => assertSafeToSeed());

  test.afterAll(async () => {
    await prisma.account.deleteMany({ where: { user: { email } } });
    await prisma.user.deleteMany({ where: { email } });
    await prisma.$disconnect();
  });

  test("mostra o e-mail logado e 'trocar de conta' revoga a sessão no servidor e devolve o formulário", async ({
    page,
    baseURL,
  }) => {
    const signUp = await page.request.post("/api/auth/sign-up/email", {
      headers: { origin: baseURL! },
      data: { email, password: PASSWORD, name: "Sem Negocio" },
    });
    expect(signUp.status()).toBe(200);

    // As sessões vivem no secondary storage (Redis), então a prova é perguntar
    // ao servidor quem é o dono do cookie, antes e depois.
    const oldCookie = (await page.context().cookies())
      .map((cookie) => `${cookie.name}=${cookie.value}`)
      .join("; ");
    const whoIs = async () => {
      const response = await fetch(`${baseURL}/api/auth/get-session`, {
        headers: { cookie: oldCookie },
      });
      const body = (await response.json()) as { user?: { email: string } } | null;
      return body?.user?.email ?? null;
    };
    expect(await whoIs()).toBe(email);

    await page.goto("/sign-in");
    await expect(page.getByText(email)).toBeVisible();
    await expect(page.getByLabel("Email")).toHaveCount(0);

    await page
      .getByRole("button", { name: "Sign in with another account" })
      .click();

    await expect(page.getByLabel("Email")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(email)).toHaveCount(0);
    // O cookie antigo, reapresentado, não vale mais no servidor.
    expect(await whoIs()).toBeNull();
  });
});
