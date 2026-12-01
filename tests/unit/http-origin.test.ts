import { describe, expect, test } from "vitest";
import { isSameSiteOrigin } from "@/lib/http-origin";

describe("isSameSiteOrigin", () => {
  const root = "bladiq.com";

  test.each([
    "https://bladiq.com",
    "https://app.bladiq.com",
    "https://studio-nova.bladiq.com",
    "https://STUDIO-NOVA.BLADIQ.COM",
  ])("aceita %s (domínio raiz e subdomínios de tenant)", (origin) => {
    expect(isSameSiteOrigin(origin, root)).toBe(true);
  });

  test.each([
    ["https://evil.example", "outro domínio"],
    ["https://bladiq.com.evil.example", "domínio que só começa igual"],
    ["https://evilbladiq.com", "termina igual mas não é subdomínio"],
    ["https://bladiq.com@evil.example", "truque com userinfo na URL"],
    ["http://bladiq.com:8080", "porta diferente da do domínio raiz"],
    ["null", "origem opaca (iframe sandbox, arquivo local)"],
    ["isto-nao-e-url", "texto inválido"],
    ["", "vazio"],
  ])("recusa %s (%s)", (origin) => {
    expect(isSameSiteOrigin(origin, root)).toBe(false);
  });

  test("sem cabeçalho Origin é recusado (rota destrutiva não é para script externo)", () => {
    expect(isSameSiteOrigin(null, root)).toBe(false);
    expect(isSameSiteOrigin(undefined, root)).toBe(false);
  });

  test("em desenvolvimento o domínio raiz inclui a porta e os subdomínios a herdam", () => {
    expect(isSameSiteOrigin("http://lvh.me:3000", "lvh.me:3000")).toBe(true);
    expect(isSameSiteOrigin("http://studio.lvh.me:3000", "lvh.me:3000")).toBe(true);
    expect(isSameSiteOrigin("http://studio.lvh.me:4000", "lvh.me:3000")).toBe(false);
  });
});
