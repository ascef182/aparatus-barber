import { describe, expect, test } from "vitest";
import {
  DAY_MS,
  buildMonthGrid,
  dayKeyInTimezone,
  gridQueryRange,
  groupByDay,
  isInMonth,
  keyToUtcMs,
  shiftMonth,
  weekStartForLocale,
} from "@/lib/agenda/month-grid";

/**
 * Valores esperados conferidos contra `cal` do sistema (fonte independente da
 * implementação): nov/2026 começa no domingo; fev/2026 tem exatamente 4
 * semanas; fev/2028 é bissexto; jan/2027 precisa de 6 semanas.
 */

describe("buildMonthGrid", () => {
  test("nov/2026, semana começando no domingo: 5 semanas de 1/nov a 5/dez", () => {
    const grid = buildMonthGrid({ year: 2026, month: 11 }, 0);
    expect(grid.weeks).toHaveLength(5);
    expect(grid.first).toBe("2026-11-01");
    expect(grid.last).toBe("2026-12-05");
    expect(grid.weeks[4]).toEqual(["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"]);
  });

  test("nov/2026, semana começando na segunda: o mesmo mês precisa de 6 semanas (26/out a 6/dez)", () => {
    const grid = buildMonthGrid({ year: 2026, month: 11 }, 1);
    expect(grid.weeks).toHaveLength(6);
    expect(grid.first).toBe("2026-10-26");
    expect(grid.last).toBe("2026-12-06");
  });

  test("fev/2026 no domingo: exatamente 4 semanas, sem dias de outros meses", () => {
    const grid = buildMonthGrid({ year: 2026, month: 2 }, 0);
    expect(grid.weeks).toHaveLength(4);
    expect(grid.days.every((day) => isInMonth(grid, day))).toBe(true);
  });

  test("fev/2028 (bissexto) contém o dia 29 e começa em 30/jan", () => {
    const grid = buildMonthGrid({ year: 2028, month: 2 }, 0);
    expect(grid.days).toContain("2028-02-29");
    expect(grid.first).toBe("2028-01-30");
    expect(grid.weeks).toHaveLength(5);
  });

  test("virada de ano: dez/2026 termina em 2/jan/2027; jan/2027 precisa de 6 semanas", () => {
    expect(buildMonthGrid({ year: 2026, month: 12 }, 0).last).toBe("2027-01-02");
    const jan = buildMonthGrid({ year: 2027, month: 1 }, 0);
    expect(jan.weeks).toHaveLength(6);
    expect(jan.first).toBe("2026-12-27");
    expect(jan.last).toBe("2027-02-06");
  });

  test("propriedades para todo mês de 2024 a 2030 e todo início de semana", () => {
    for (let year = 2024; year <= 2030; year++) {
      for (let month = 1; month <= 12; month++) {
        const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
        for (let weekStart = 0; weekStart <= 6; weekStart++) {
          const grid = buildMonthGrid({ year, month }, weekStart);
          const label = `${year}-${month} semana começa em ${weekStart}`;

          // Semanas inteiras, entre 4 e 6.
          expect(grid.days.length % 7, label).toBe(0);
          expect(grid.weeks.length, label).toBeGreaterThanOrEqual(4);
          expect(grid.weeks.length, label).toBeLessThanOrEqual(6);

          // A primeira coluna é sempre o dia da semana escolhido.
          expect(new Date(keyToUtcMs(grid.first)).getUTCDay(), label).toBe(weekStart);

          // Dias consecutivos, sem buraco nem repetição.
          for (let i = 1; i < grid.days.length; i++) {
            expect(keyToUtcMs(grid.days[i]!) - keyToUtcMs(grid.days[i - 1]!), label).toBe(DAY_MS);
          }

          // Cada dia do mês aparece exatamente uma vez.
          const inMonth = grid.days.filter((day) => isInMonth(grid, day));
          expect(inMonth, label).toHaveLength(daysInMonth);

          // Nenhuma semana inteira de outro mês (a grade é a menor possível).
          expect(grid.weeks.every((week) => week.some((day) => isInMonth(grid, day))), label).toBe(true);
        }
      }
    }
  });

  test("entradas inválidas são rejeitadas em vez de gerar uma grade errada", () => {
    expect(() => buildMonthGrid({ year: 2026, month: 0 }, 0)).toThrow(RangeError);
    expect(() => buildMonthGrid({ year: 2026, month: 13 }, 0)).toThrow(RangeError);
    expect(() => buildMonthGrid({ year: 2026, month: 1.5 }, 0)).toThrow(RangeError);
    expect(() => buildMonthGrid({ year: 1800, month: 1 }, 0)).toThrow(RangeError);
    expect(() => buildMonthGrid({ year: 2026, month: 1 }, 7)).toThrow(RangeError);
    expect(() => buildMonthGrid({ year: 2026, month: 1 }, -1)).toThrow(RangeError);
  });
});

describe("shiftMonth", () => {
  test("atravessa a virada de ano nos dois sentidos", () => {
    expect(shiftMonth({ year: 2026, month: 12 }, 1)).toEqual({ year: 2027, month: 1 });
    expect(shiftMonth({ year: 2027, month: 1 }, -1)).toEqual({ year: 2026, month: 12 });
  });

  test("saltos maiores que um ano e delta zero", () => {
    expect(shiftMonth({ year: 2026, month: 11 }, 13)).toEqual({ year: 2027, month: 12 });
    expect(shiftMonth({ year: 2026, month: 3 }, -15)).toEqual({ year: 2024, month: 12 });
    expect(shiftMonth({ year: 2026, month: 6 }, 0)).toEqual({ year: 2026, month: 6 });
  });
});

describe("gridQueryRange", () => {
  test("cobre todos os dias da grade em qualquer fuso real (UTC-12 a UTC+14), para todo mês de 2026 e 2027", () => {
    for (const year of [2026, 2027]) {
      for (let month = 1; month <= 12; month++) {
        for (const weekStart of [0, 1]) {
          const grid = buildMonthGrid({ year, month }, weekStart);
          const { fromISO, toISO } = gridQueryRange(grid);
          const from = Date.parse(fromISO);
          const to = Date.parse(toISO);
          for (let offsetHours = -12; offsetHours <= 14; offsetHours++) {
            // O dia local D, em um fuso com esse deslocamento, ocupa
            // [UTC(D) - offset, UTC(D) + 24h - offset).
            const firstDayStart = keyToUtcMs(grid.first) - offsetHours * 3_600_000;
            const lastDayEnd = keyToUtcMs(grid.last) + DAY_MS - offsetHours * 3_600_000;
            const label = `${year}-${month} início ${weekStart} UTC${offsetHours >= 0 ? "+" : ""}${offsetHours}`;
            expect(firstDayStart, label).toBeGreaterThanOrEqual(from);
            expect(lastDayEnd, label).toBeLessThanOrEqual(to);
          }
        }
      }
    }
  });

  test("a janela fica pequena: no máximo 45 dias (6 semanas + padding)", () => {
    for (let month = 1; month <= 12; month++) {
      const { fromISO, toISO } = gridQueryRange(buildMonthGrid({ year: 2027, month }, 0));
      expect((Date.parse(toISO) - Date.parse(fromISO)) / DAY_MS).toBeLessThanOrEqual(45);
    }
  });
});

describe("groupByDay (dia no fuso do estabelecimento)", () => {
  test("uma reserva às 01:30 UTC cai no dia ANTERIOR em São Paulo (UTC-3) e no mesmo dia em Berlim", () => {
    const item = { id: "a", startAt: "2026-11-28T01:30:00.000Z" };
    expect(Object.keys(groupByDay([item], "America/Sao_Paulo"))).toEqual(["2026-11-27"]);
    expect(Object.keys(groupByDay([item], "Europe/Berlin"))).toEqual(["2026-11-28"]);
    expect(Object.keys(groupByDay([item], "UTC"))).toEqual(["2026-11-28"]);
  });

  test("respeita o horário de verão: a meia-noite de Berlim muda de 22:00Z para 23:00Z após 25/out/2026", () => {
    const beforeEnd = { id: "cest", startAt: "2026-10-24T22:30:00.000Z" }; // CEST (+2) => 00:30 de 25/out
    const afterEnd = { id: "cet", startAt: "2026-10-25T23:30:00.000Z" }; // CET (+1) => 00:30 de 26/out
    const groups = groupByDay([beforeEnd, afterEnd], "Europe/Berlin");
    expect(groups["2026-10-25"]?.map((i) => i.id)).toEqual(["cest"]);
    expect(groups["2026-10-26"]?.map((i) => i.id)).toEqual(["cet"]);
  });

  test("ordena por horário dentro do dia sem alterar a lista original", () => {
    const items = [
      { id: "tarde", startAt: "2026-11-27T17:00:00.000Z" },
      { id: "manha", startAt: "2026-11-27T12:00:00.000Z" },
      { id: "meio", startAt: "2026-11-27T15:00:00.000Z" },
    ];
    const groups = groupByDay(items, "America/Sao_Paulo");
    expect(groups["2026-11-27"]?.map((i) => i.id)).toEqual(["manha", "meio", "tarde"]);
    expect(items.map((i) => i.id)).toEqual(["tarde", "manha", "meio"]);
  });

  test("lista vazia gera objeto vazio", () => {
    expect(groupByDay([], "America/Sao_Paulo")).toEqual({});
  });
});

describe("dayKeyInTimezone", () => {
  test("converte um instante para o dia local", () => {
    expect(dayKeyInTimezone("2026-11-28T01:30:00.000Z", "America/Sao_Paulo")).toBe("2026-11-27");
    expect(dayKeyInTimezone(Date.parse("2026-11-28T01:30:00.000Z"), "Asia/Tokyo")).toBe("2026-11-28");
  });
});

describe("weekStartForLocale", () => {
  test("português do Brasil e inglês dos EUA começam no domingo; inglês britânico e francês na segunda", () => {
    expect(weekStartForLocale("pt")).toBe(0);
    expect(weekStartForLocale("pt-BR")).toBe(0);
    expect(weekStartForLocale("en")).toBe(0);
    expect(weekStartForLocale("en-US")).toBe(0);
    expect(weekStartForLocale("en-GB")).toBe(1);
    expect(weekStartForLocale("fr-FR")).toBe(1);
  });

  test("idioma inválido não quebra e cai no domingo", () => {
    expect(weekStartForLocale("not a locale!!")).toBe(0);
  });
});
