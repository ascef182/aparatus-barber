/**
 * Lógica pura do calendário mensal da agenda (sem React, sem banco), para ser
 * testável isoladamente. Dias são strings "YYYY-MM-DD" (data de calendário, sem
 * fuso); só `groupByDay` e `dayKeyInTimezone` convertem instantes para o dia
 * no fuso do estabelecimento.
 */

export const DAY_MS = 86_400_000;

/** 0 = domingo ... 6 = sábado (mesma convenção de Date#getUTCDay). */
export type WeekStart = number;

export type MonthRef = { year: number; month: number }; // month: 1-12

export type MonthGrid = {
  year: number;
  month: number;
  /** Semanas de 7 dias, na ordem do calendário. */
  weeks: string[][];
  /** Todos os dias da grade, em ordem (inclui dias dos meses vizinhos). */
  days: string[];
  first: string;
  last: string;
};

const pad = (n: number) => String(n).padStart(2, "0");

export function keyFromUtcMs(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export function keyToUtcMs(key: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) throw new RangeError(`Dia inválido: ${key}`);
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

export function monthOfKey(key: string): MonthRef {
  const ms = keyToUtcMs(key);
  const d = new Date(ms);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
}

export function isInMonth(grid: Pick<MonthGrid, "year" | "month">, key: string): boolean {
  return key.startsWith(`${grid.year}-${pad(grid.month)}-`);
}

export function shiftMonth(ref: MonthRef, delta: number): MonthRef {
  const total = ref.year * 12 + (ref.month - 1) + delta;
  return { year: Math.floor(total / 12), month: (((total % 12) + 12) % 12) + 1 };
}

/** Grade do mês: semanas completas (de `weekStart` a 6 dias depois) que
 *  cobrem o mês, com os dias dos meses vizinhos preenchendo as pontas. */
export function buildMonthGrid(ref: MonthRef, weekStart: WeekStart): MonthGrid {
  const { year, month } = ref;
  if (!Number.isInteger(year) || year < 1970 || year > 2200) throw new RangeError(`Ano inválido: ${year}`);
  if (!Number.isInteger(month) || month < 1 || month > 12) throw new RangeError(`Mês inválido: ${month}`);
  if (!Number.isInteger(weekStart) || weekStart < 0 || weekStart > 6) throw new RangeError(`Início de semana inválido: ${weekStart}`);

  const firstMs = Date.UTC(year, month - 1, 1);
  const lead = (new Date(firstMs).getUTCDay() - weekStart + 7) % 7;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const total = Math.ceil((lead + daysInMonth) / 7) * 7;
  const startMs = firstMs - lead * DAY_MS;
  const days = Array.from({ length: total }, (_, i) => keyFromUtcMs(startMs + i * DAY_MS));
  const weeks = Array.from({ length: total / 7 }, (_, w) => days.slice(w * 7, w * 7 + 7));
  return { year, month, weeks, days, first: days[0]!, last: days[days.length - 1]! };
}

/**
 * Janela de consulta (ISO, UTC) que cobre TODA a grade em qualquer fuso real
 * (de UTC-12 a UTC+14): 1 dia antes do primeiro dia e 2 dias depois do último.
 * Sem esse padding, uma reserva perto da meia-noite do fuso do negócio cairia
 * no dia certo em `groupByDay` mas ficaria fora do intervalo buscado.
 */
export function gridQueryRange(grid: Pick<MonthGrid, "first" | "last">): { fromISO: string; toISO: string } {
  return {
    fromISO: new Date(keyToUtcMs(grid.first) - DAY_MS).toISOString(),
    toISO: new Date(keyToUtcMs(grid.last) + 2 * DAY_MS).toISOString(),
  };
}

/** Dia ("YYYY-MM-DD") de um instante no fuso informado. */
export function dayKeyInTimezone(value: Date | string | number, timezone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date(value));
}

/** Agrupa por dia local do estabelecimento, cada dia em ordem de horário. */
export function groupByDay<T extends { startAt: string }>(items: T[], timezone: string): Record<string, T[]> {
  const format = new Intl.DateTimeFormat("en-CA", { timeZone: timezone });
  const groups: Record<string, T[]> = {};
  for (const item of items) {
    const key = format.format(new Date(item.startAt));
    (groups[key] ??= []).push(item);
  }
  for (const list of Object.values(groups)) list.sort((a, b) => a.startAt.localeCompare(b.startAt));
  return groups;
}

/** Primeiro dia da semana do idioma (0 = domingo). Usa a informação do Intl
 *  quando o ambiente tem; senão (ou com idioma inválido) usa domingo, que é
 *  o padrão do Brasil. */
export function weekStartForLocale(locale: string): WeekStart {
  try {
    const intlLocale = new Intl.Locale(locale) as Intl.Locale & {
      getWeekInfo?: () => { firstDay: number };
      weekInfo?: { firstDay: number };
    };
    const info = intlLocale.getWeekInfo?.() ?? intlLocale.weekInfo;
    // Stryker disable next-line ConditionalExpression: equivalente. Sem `info`, acessar info.firstDay lança TypeError e o catch devolve o mesmo padrão (0).
    if (info) return info.firstDay % 7; // Intl usa 1 = segunda ... 7 = domingo
  } catch {
    // locale inválido: usa o padrão abaixo
  }
  return 0;
}
