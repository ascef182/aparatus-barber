import { getRootDomain } from "@/lib/tenant-host";

/**
 * Defesa de CSRF para rotas de API que mudam dados e autenticam por cookie.
 *
 * O cookie de sessão vale em todos os subdomínios (crossSubDomainCookies), e o
 * navegador o envia em qualquer requisição do mesmo site. Por isso uma rota
 * destrutiva não pode confiar só no cookie: exige que o cabeçalho `Origin`
 * (que o navegador preenche sozinho e a página não consegue forjar) seja o
 * domínio raiz ou um subdomínio dele. Sem `Origin` (cliente que não é
 * navegador) a requisição é recusada: nenhuma rota destrutiva é feita para
 * uso por script externo.
 */
export function isSameSiteOrigin(origin: string | null | undefined, rootDomain: string = getRootDomain()): boolean {
  let host: string;
  try {
    // Sem Origin (null, undefined ou vazio) o construtor lança e cai no catch: recusado.
    // Stryker disable next-line StringLiteral: equivalente. Qualquer texto que não seja URL válida lança do mesmo jeito.
    host = new URL(origin ?? "").host.toLowerCase();
  } catch {
    return false;
  }
  const root = rootDomain.toLowerCase();
  return host === root || host.endsWith(`.${root}`);
}
