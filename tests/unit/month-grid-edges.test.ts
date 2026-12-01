import { describe, expect, test } from "vitest";
import { buildMonthGrid, keyToUtcMs, monthOfKey, weekStartForLocale, type WeekStart } from "@/lib/agenda/month-grid";

/** Limites e entradas inválidas da grade do mês (o caminho feliz está em month-grid.test.ts). */

describe("keyToUtcMs", () => {
  test("converte uma chave válida para o início do dia em UTC", () => {
    expect(keyToUtcMs("2026-12-10")).toBe(Date.UTC(2026, 11, 10));
    expect(keyToUtcMs("2024-02-29")).toBe(Date.UTC(2024, 1, 29));
  });

  test.each(["2026-12-10x", "x2026-12-10", " 2026-12-10", "2026-12-10 ", "2026-1-1", "26-12-10", "2026/12/10", "20261210", "", "abc"])(
    "recusa %j com RangeError e a mensagem 'Dia inválido: <chave>'",
    (key) => {
      expect(() => keyToUtcMs(key)).toThrow(RangeError);
      expect(() => keyToUtcMs(key)).toThrow(`Dia inválido: ${key}`);
    },
  );
});

describe("monthOfKey", () => {
  test("devolve o ano e o mês de 1 a 12 (não de 0 a 11)", () => {
    expect(monthOfKey("2026-12-10")).toEqual({ year: 2026, month: 12 });
    expect(monthOfKey("2026-01-31")).toEqual({ year: 2026, month: 1 });
    expect(monthOfKey("2027-06-15")).toEqual({ year: 2027, month: 6 });
  });
});

describe("buildMonthGrid recusa o que não faz sentido", () => {
  const ok = { year: 2026, month: 6 };

  test("anos nos limites 1970 e 2200 são aceitos, e fora deles ou não inteiros não", () => {
    expect(buildMonthGrid({ year: 1970, month: 1 }, 0).year).toBe(1970);
    expect(buildMonthGrid({ year: 2200, month: 12 }, 0).year).toBe(2200);
    expect(() => buildMonthGrid({ year: 1969, month: 12 }, 0)).toThrow("Ano inválido: 1969");
    expect(() => buildMonthGrid({ year: 2201, month: 1 }, 0)).toThrow("Ano inválido: 2201");
    expect(() => buildMonthGrid({ year: 2026.5, month: 1 }, 0)).toThrow("Ano inválido: 2026.5");
    expect(() => buildMonthGrid({ year: Number.NaN, month: 1 }, 0)).toThrow(RangeError);
  });

  test("meses 1 e 12 são aceitos, e 0, 13 ou fracionário não", () => {
    expect(buildMonthGrid({ year: 2026, month: 1 }, 0).month).toBe(1);
    expect(buildMonthGrid({ year: 2026, month: 12 }, 0).month).toBe(12);
    expect(() => buildMonthGrid({ year: 2026, month: 0 }, 0)).toThrow("Mês inválido: 0");
    expect(() => buildMonthGrid({ year: 2026, month: 13 }, 0)).toThrow("Mês inválido: 13");
    expect(() => buildMonthGrid({ year: 2026, month: 1.5 }, 0)).toThrow("Mês inválido: 1.5");
  });

  test("início de semana de 0 a 6 é aceito, e -1, 7 ou fracionário não", () => {
    for (const weekStart of [0, 1, 2, 3, 4, 5, 6] as WeekStart[]) expect(() => buildMonthGrid(ok, weekStart)).not.toThrow();
    expect(() => buildMonthGrid(ok, -1 as WeekStart)).toThrow("Início de semana inválido: -1");
    expect(() => buildMonthGrid(ok, 7 as WeekStart)).toThrow("Início de semana inválido: 7");
    expect(() => buildMonthGrid(ok, 1.5 as WeekStart)).toThrow("Início de semana inválido: 1.5");
  });
});

describe("weekStartForLocale", () => {
  test.each([
    ["pt-BR", 0, "Brasil: domingo"],
    ["en-US", 0, "Estados Unidos: domingo"],
    ["de-DE", 1, "Alemanha: segunda"],
    ["fr-FR", 1, "França: segunda"],
  ])("%s começa a semana no dia %i (%s)", (locale, expected) => {
    expect(weekStartForLocale(locale)).toBe(expected);
  });

  test("idioma inválido cai no padrão do Brasil (domingo) em vez de lançar erro", () => {
    expect(weekStartForLocale("isto não é um idioma!!")).toBe(0);
    expect(weekStartForLocale("")).toBe(0);
  });
});
