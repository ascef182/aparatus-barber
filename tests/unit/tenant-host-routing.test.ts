import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { getRootDomain, getRootUrl, getTenantUrl, isDiscoveryAppHost, resolveTenantSlug } from "@/lib/tenant-host";

/**
 * O host da requisição decide de qual negócio é o dado. Um host que NÃO é do
 * nosso domínio nunca pode virar slug de tenant, e os hosts reservados
 * (raiz, www, app, api, admin) nunca podem ser tomados por um negócio.
 */

beforeEach(() => vi.stubEnv("NEXT_PUBLIC_ROOT_DOMAIN", "bladiq.com"));
afterEach(() => vi.unstubAllEnvs());

describe("resolveTenantSlug", () => {
  test("subdomínio simples vira o slug, em minúsculas", () => {
    expect(resolveTenantSlug("barbearia-x.bladiq.com")).toBe("barbearia-x");
    expect(resolveTenantSlug("BARBEARIA-X.BLADIQ.COM")).toBe("barbearia-x");
  });

  test.each([null, "", "bladiq.com", "BLADIQ.COM", "www.bladiq.com", "app.bladiq.com", "api.bladiq.com", "admin.bladiq.com", "ADMIN.bladiq.com"])(
    "%j não é tenant (vazio, raiz e subdomínios reservados)",
    (host) => {
      expect(resolveTenantSlug(host)).toBeNull();
    },
  );

  test.each([
    ["evil.com", "outro domínio"],
    ["bladiq.com.evil.com", "o nosso domínio no meio de outro"],
    ["barbearia-x.bladiq.com.evil.com", "subdomínio nosso seguido de domínio alheio"],
    ["evilbladiq.com", "termina igual mas não é subdomínio (falta o ponto)"],
    ["tenant-name-long-hostname", "host longo sem ponto, que cortado pelo tamanho do domínio viraria um slug"],
    ["x.bladiq.org", "outra zona"],
    [".bladiq.com", "slug vazio"],
    ["a.b.bladiq.com", "subdomínio aninhado"],
    ["barbearia-x.bladiq.com:8080", "porta que não é a do domínio raiz"],
  ])("%s é recusado (%s)", (host) => {
    expect(resolveTenantSlug(host)).toBeNull();
  });

  test("em desenvolvimento o domínio raiz inclui a porta, e só a porta certa vale", () => {
    vi.stubEnv("NEXT_PUBLIC_ROOT_DOMAIN", "lvh.me:3000");
    expect(resolveTenantSlug("studio.lvh.me:3000")).toBe("studio");
    expect(resolveTenantSlug("studio.lvh.me:4000")).toBeNull();
    expect(resolveTenantSlug("studio.lvh.me")).toBeNull();
    expect(resolveTenantSlug("lvh.me:3000")).toBeNull();
  });
});

describe("isDiscoveryAppHost", () => {
  test("só o host exato app.{raiz} (sem diferenciar maiúsculas)", () => {
    expect(isDiscoveryAppHost("app.bladiq.com")).toBe(true);
    expect(isDiscoveryAppHost("APP.Bladiq.com")).toBe(true);
  });

  test.each([null, "", "bladiq.com", "www.bladiq.com", "xapp.bladiq.com", "app.bladiq.com.evil.com", "app.evil.com", "barbearia-x.bladiq.com"])(
    "%j não é o host do diretório",
    (host) => {
      expect(isDiscoveryAppHost(host)).toBe(false);
    },
  );
});

describe("URLs absolutas", () => {
  test("getTenantUrl e getRootUrl usam o protocolo do NEXT_PUBLIC_APP_URL e o domínio raiz", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://bladiq.com");
    expect(getTenantUrl("barbearia-x")).toBe("https://barbearia-x.bladiq.com");
    expect(getTenantUrl("barbearia-x", "/dashboard")).toBe("https://barbearia-x.bladiq.com/dashboard");
    expect(getRootUrl()).toBe("https://bladiq.com");
    expect(getRootUrl("/sign-up")).toBe("https://bladiq.com/sign-up");
  });

  test("em desenvolvimento (http) o protocolo acompanha", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "http://lvh.me:3000");
    vi.stubEnv("NEXT_PUBLIC_ROOT_DOMAIN", "lvh.me:3000");
    expect(getTenantUrl("studio", "/account")).toBe("http://studio.lvh.me:3000/account");
    expect(getRootUrl("/sign-in")).toBe("http://lvh.me:3000/sign-in");
  });

  test("sem nenhuma variável de ambiente, o padrão é localhost:3000 em http", () => {
    vi.stubEnv("NEXT_PUBLIC_ROOT_DOMAIN", undefined as unknown as string);
    vi.stubEnv("NEXT_PUBLIC_APP_URL", undefined as unknown as string);
    expect(getRootDomain()).toBe("localhost:3000");
    expect(getTenantUrl("x")).toBe("http://x.localhost:3000");
    expect(getRootUrl()).toBe("http://localhost:3000");
  });
});
