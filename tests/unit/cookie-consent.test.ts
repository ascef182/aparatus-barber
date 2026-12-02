import { describe, expect, test } from "vitest";
import {
  CONSENT_COOKIE_NAME,
  CONSENT_VERSION,
  buildConsentCookie,
  hasAcceptedConsent,
} from "@/lib/cookie-consent";

/**
 * O aceite de cookies precisa valer em TODOS os subdomínios (cada barbearia
 * é um subdomínio, e localStorage é isolado por origem — o banner voltava a
 * cada barbearia visitada). Por isso o aceite vive num cookie com Domain no
 * domínio raiz.
 */
describe("buildConsentCookie", () => {
  test("em produção vale para o domínio raiz e todos os subdomínios, só por HTTPS", () => {
    const cookie = buildConsentCookie({
      rootDomain: "bladiq.com",
      secure: true,
    });

    expect(cookie).toContain(`${CONSENT_COOKIE_NAME}=${CONSENT_VERSION}`);
    expect(cookie).toContain("Domain=bladiq.com");
    expect(cookie).toContain("Path=/");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Secure");
    expect(cookie).toMatch(/Max-Age=31536000/);
  });

  test("descarta a porta do domínio raiz (cookie não aceita porta no Domain)", () => {
    const cookie = buildConsentCookie({
      rootDomain: "lvh.me:3000",
      secure: false,
    });

    expect(cookie).toContain("Domain=lvh.me");
    expect(cookie).not.toContain("3000");
    expect(cookie).not.toContain("Secure");
  });

  test("em localhost não define Domain (navegadores recusam cookie de domínio em localhost)", () => {
    const cookie = buildConsentCookie({
      rootDomain: "localhost:3000",
      secure: false,
    });

    expect(cookie).not.toContain("Domain=");
  });
});

describe("hasAcceptedConsent", () => {
  test("é verdadeiro só quando o cookie tem a versão atual do aviso", () => {
    expect(
      hasAcceptedConsent(`${CONSENT_COOKIE_NAME}=${CONSENT_VERSION}`),
    ).toBe(true);
    expect(
      hasAcceptedConsent(
        `theme=dark; ${CONSENT_COOKIE_NAME}=${CONSENT_VERSION}; x=1`,
      ),
    ).toBe(true);
  });

  test("é falso sem cookie, vazio ou com versão antiga do aviso", () => {
    expect(hasAcceptedConsent("")).toBe(false);
    expect(hasAcceptedConsent("theme=dark")).toBe(false);
    expect(hasAcceptedConsent(`${CONSENT_COOKIE_NAME}=0`)).toBe(false);
    expect(
      hasAcceptedConsent(`other-${CONSENT_COOKIE_NAME}=${CONSENT_VERSION}`),
    ).toBe(false);
  });
});
