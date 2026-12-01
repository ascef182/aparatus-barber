import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import proxy, { config } from "@/proxy";

/**
 * Roteamento por host (proxy.ts): decide, para cada requisição, se ela passa
 * direto, é reescrita para a rota interna do tenant ou do diretório, ou é
 * barrada. Complementa tests/proxy.test.ts com os limites exatos (o que é e o
 * que NÃO é prefixo reservado, asset de PWA ou rota interna /t).
 */

beforeEach(() => vi.stubEnv("NEXT_PUBLIC_ROOT_DOMAIN", "bladiq.com"));
afterEach(() => vi.unstubAllEnvs());

function run(path: string, host: string) {
  const response = proxy(new NextRequest(new URL(`http://${host}${path}`), { headers: { host } }));
  const rewrite = response.headers.get("x-middleware-rewrite");
  if (rewrite) return { kind: "rewrite" as const, target: new URL(rewrite).pathname + new URL(rewrite).search, response };
  if (response.status === 307) return { kind: "redirect" as const, target: response.headers.get("location"), response };
  expect(response.headers.get("x-middleware-next"), `${host}${path} deveria passar direto`).toBe("1");
  return { kind: "next" as const, target: null, response };
}
const pathnameSeenByApp = (response: Response) => response.headers.get("x-middleware-request-x-pathname");

const TENANT = "barbearia-x.bladiq.com";
const ROOT = "bladiq.com";
const APP = "app.bladiq.com";

describe("ativos de PWA passam direto em qualquer host, sem reescrita", () => {
  test.each(["/icon", "/apple-icon", "/manifest.webmanifest", "/icons/192", "/icons/512"])("%s", (path) => {
    for (const host of [TENANT, APP, ROOT]) {
      const result = run(path, host);
      expect(result.kind, `${host}${path}`).toBe("next");
      expect(pathnameSeenByApp(result.response)).toBe(path);
    }
  });

  test("só o caminho exato conta: /icons (sem barra), /iconx e /manifest.webmanifest.bak NÃO são ativos de PWA", () => {
    expect(run("/icons", TENANT)).toMatchObject({ kind: "rewrite", target: "/t/barbearia-x/icons" });
    expect(run("/iconx", APP)).toMatchObject({ kind: "rewrite", target: "/app/iconx" });
    expect(run("/manifest.webmanifest.bak", TENANT)).toMatchObject({ kind: "rewrite", target: "/t/barbearia-x/manifest.webmanifest.bak" });
    expect(run("/x/icons/192", TENANT)).toMatchObject({ kind: "rewrite", target: "/t/barbearia-x/x/icons/192" });
  });
});

describe("domínio raiz", () => {
  test.each(["/t", "/t/barbearia-x", "/t/barbearia-x/dashboard"])("%s (rota interna de tenant) é barrado e volta para a home", (path) => {
    const result = run(path, ROOT);
    expect(result.kind).toBe("redirect");
    expect(result.target).toBe("http://bladiq.com/");
  });

  test.each(["/", "/terms", "/tx", "/team", "/t-shirts", "/sign-in", "/dashboard"])("%s passa direto (o limite do /t é exato)", (path) => {
    const result = run(path, ROOT);
    expect(result.kind).toBe("next");
    expect(pathnameSeenByApp(result.response)).toBe(path);
  });

  test("a barreira do /t vale também para hosts desconhecidos que não são tenant", () => {
    expect(run("/t/barbearia-x", "evil.com").kind).toBe("redirect");
  });
});

describe("host do diretório (app.)", () => {
  test.each([
    ["/", "/app"],
    ["/find", "/app/find"],
    ["/find/sao-paulo", "/app/find/sao-paulo"],
  ])("%s é reescrito para %s", (path, target) => {
    const result = run(path, APP);
    expect(result).toMatchObject({ kind: "rewrite", target });
    expect(pathnameSeenByApp(result.response)).toBe(path);
  });

  test("a query string é preservada na reescrita", () => {
    expect(run("/find?city=sp&x=1", APP)).toMatchObject({ kind: "rewrite", target: "/app/find?city=sp&x=1" });
  });

  test("/t/* no host do diretório também é barrado (não é rota pública)", () => {
    expect(run("/t/barbearia-x", APP).kind).toBe("redirect");
  });
});

describe("subdomínio de tenant", () => {
  test.each([
    ["/", "/t/barbearia-x"],
    ["/account", "/t/barbearia-x/account"],
    ["/account/bookings", "/t/barbearia-x/account/bookings"],
    ["/legal/empresa", "/t/barbearia-x/legal/empresa"],
  ])("%s é reescrito para %s e o caminho original chega ao app em x-pathname", (path, target) => {
    const result = run(path, TENANT);
    expect(result).toMatchObject({ kind: "rewrite", target });
    expect(pathnameSeenByApp(result.response)).toBe(path);
  });

  test("a query string é preservada", () => {
    expect(run("/?booking=success", TENANT)).toMatchObject({ kind: "rewrite", target: "/t/barbearia-x?booking=success" });
  });

  test.each([
    "/dashboard", "/dashboard/agenda", "/sign-in", "/sign-up", "/forgot-password", "/reset-password",
    "/accept-invitation", "/accept-invitation/abc", "/onboarding", "/onboarding/step",
  ])("%s é rota de staff/autenticação e NÃO é reescrita para /t/{slug}", (path) => {
    const result = run(path, TENANT);
    expect(result.kind).toBe("next");
    expect(pathnameSeenByApp(result.response)).toBe(path);
  });

  test.each(["/dashboardx", "/dashboards", "/sign-in-now", "/onboarding2", "/x/dashboard"])(
    "%s NÃO é prefixo reservado (o limite é a pasta inteira): é reescrito para o tenant",
    (path) => {
      expect(run(path, TENANT).kind).toBe("rewrite");
    },
  );

  test("cada tenant é reescrito para o próprio slug, nunca o de outro", () => {
    expect(run("/", "outra-loja.bladiq.com")).toMatchObject({ target: "/t/outra-loja" });
    expect(run("/", "barbearia-x.bladiq.com")).toMatchObject({ target: "/t/barbearia-x" });
  });

  test("/t/* dentro de um tenant não escapa: vira /t/{slug}/t/...", () => {
    expect(run("/t/outra-loja", TENANT)).toMatchObject({ kind: "rewrite", target: "/t/barbearia-x/t/outra-loja" });
  });
});

describe("matcher: o que o proxy vê", () => {
  const matcher = new RegExp(`^${config.matcher[0]}$`);

  test("há exatamente um matcher, e ele deixa de fora a API, os arquivos do Next, o favicon e qualquer arquivo com extensão", () => {
    expect(config.matcher).toHaveLength(1);
    for (const path of ["/api/auth/session", "/api/stripe/billing/webhook", "/_next/static/chunks/a.js", "/_next/image", "/favicon.ico", "/logo.png", "/robots.txt", "/landing/dashboard-pt.png"]) {
      expect(matcher.test(path), path).toBe(false);
    }
  });

  test("e deixa passar as páginas", () => {
    for (const path of ["/", "/dashboard", "/dashboard/agenda", "/account/bookings", "/legal/empresa", "/find/sao-paulo"]) {
      expect(matcher.test(path), path).toBe(true);
    }
  });
});
