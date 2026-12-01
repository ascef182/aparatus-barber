import { createTranslator } from "next-intl";
import { toAppLocale, type AppLocale } from "@/i18n/locales";
import en from "@/messages/en.json";
import pt from "@/messages/pt.json";

/**
 * Tradutor de e-mail utilizável fora de um request Next.js (worker BullMQ é
 * um processo Node puro, sem next/headers) — mesmas mensagens de
 * messages/*.json, carregadas estaticamente (sem import() dinâmico, que
 * teria comportamento de resolução diferente entre o bundler do Next e o
 * tsx do worker).
 */
const MESSAGES = { en, pt } as const satisfies Record<AppLocale, unknown>;

export function getEmailTranslator(locale: string | null | undefined) {
  const resolved = toAppLocale(locale);
  return createTranslator({ locale: resolved, messages: MESSAGES[resolved], namespace: "emails" });
}
