/**
 * Constantes de locale sem nenhuma dependência de next/headers — importável
 * tanto de Server Components (i18n/request.ts) quanto de Client Components
 * (locale-switcher.tsx). i18n/request.ts puxa next/headers e quebra o bundle
 * client se importado diretamente de um "use client".
 */
export const SUPPORTED_LOCALES = ["en", "pt"] as const;
export type AppLocale = (typeof SUPPORTED_LOCALES)[number];
export const DEFAULT_LOCALE: AppLocale = "pt";

/**
 * Converte um idioma vindo de fora (coluna do banco, cookie, entrada de API)
 * em um idioma suportado. Valores antigos ou desconhecidos (ex.: "de", de
 * quando o alemão ainda existia) caem em DEFAULT_LOCALE em vez de quebrar a
 * tela, então não é preciso migrar dados para remover um idioma.
 */
export function toAppLocale(value: string | null | undefined): AppLocale {
  return (SUPPORTED_LOCALES as readonly string[]).includes(value ?? "") ? (value as AppLocale) : DEFAULT_LOCALE;
}
