import { dayKeyInTimezone } from "@/lib/agenda/month-grid";

/** Dia (YYYY-MM-DD) de um instante no fuso do estabelecimento. Mesma função
 *  testada em tests/unit/month-grid.test.ts (um só lugar com a regra de fuso). */
export const localDay = dayKeyInTimezone;

export function timeLabel(value: string, locale: string, timezone: string): string {
  return new Intl.DateTimeFormat(locale, { timeStyle: "short", timeZone: timezone }).format(new Date(value));
}

/** Dia da semana curto + hora, para cartões fora da coluna do dia (quadro). */
export function dayTimeLabel(value: string, locale: string, timezone: string): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: timezone,
  }).format(new Date(value));
}
