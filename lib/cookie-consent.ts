/**
 * Aceite do aviso de cookies, guardado num cookie com Domain no domínio raiz.
 *
 * Cada barbearia é um subdomínio ({slug}.bladiq.com) e localStorage é isolado
 * por origem: o aceite dado num subdomínio não valia nos outros e o banner
 * voltava a cada barbearia visitada. Um cookie de domínio raiz vale em todos.
 * É um cookie estritamente necessário (só lembra a escolha), sem dado pessoal.
 */
export const CONSENT_COOKIE_NAME = "bladiq-cookie-consent";
export const CONSENT_VERSION = "1";

const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60;

/** Domínio raiz sem porta ("lvh.me:3000" -> "lvh.me"). */
function stripPort(rootDomain: string): string {
  return rootDomain.split(":")[0] ?? rootDomain;
}

/**
 * Navegadores recusam cookie com Domain em localhost, e subdomínios de
 * localhost não compartilham cookie de qualquer forma.
 */
function isLocalhost(domain: string): boolean {
  return domain === "localhost" || domain.endsWith(".localhost");
}

export function buildConsentCookie({
  rootDomain,
  secure,
}: {
  rootDomain: string;
  secure: boolean;
}): string {
  const domain = stripPort(rootDomain);
  const parts = [
    `${CONSENT_COOKIE_NAME}=${CONSENT_VERSION}`,
    "Path=/",
    `Max-Age=${ONE_YEAR_SECONDS}`,
    "SameSite=Lax",
  ];
  if (!isLocalhost(domain)) parts.push(`Domain=${domain}`);
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

/** `cookieString` é o valor de document.cookie. */
export function hasAcceptedConsent(cookieString: string): boolean {
  return cookieString
    .split(";")
    .map((part) => part.trim())
    .some((part) => part === `${CONSENT_COOKIE_NAME}=${CONSENT_VERSION}`);
}
