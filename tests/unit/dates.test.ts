import { describe, expect, test } from "vitest";
import {
  addMinutes,
  formatDateInTenantTz,
  formatTimeInTenantTz,
  overlaps,
  tenantDayEndUtc,
  tenantDayStartUtc,
  tenantTimeToUtc,
  tenantWeekday,
} from "@/lib/dates";

/**
 * lib/dates.ts é o ÚNICO ponto de conversão entre o fuso do negócio e UTC: um
 * erro aqui marca horário errado, abre ou fecha o dia no momento errado e
 * deixa duas reservas se sobreporem. Os valores esperados são contas feitas à
 * mão (São Paulo é UTC-3 o ano todo; Berlim e Nova York mudam com o horário de
 * verão). Os testes não dependem do fuso da máquina que roda a suíte.
 */

const SP = "America/Sao_Paulo";
const iso = (date: Date) => date.toISOString();
const utc = (value: string) => new Date(value);

describe("tenantTimeToUtc", () => {
  test("São Paulo é UTC-3: 09:30 locais são 12:30 UTC", () => {
    expect(iso(tenantTimeToUtc("2026-07-15", "09:30", SP))).toBe("2026-07-15T12:30:00.000Z");
    expect(iso(tenantTimeToUtc("2026-12-10", "00:00", SP))).toBe("2026-12-10T03:00:00.000Z");
  });

  test("Berlim muda com o horário de verão: 09:30 são 07:30 UTC no verão e 08:30 UTC no inverno", () => {
    expect(iso(tenantTimeToUtc("2026-07-15", "09:30", "Europe/Berlin"))).toBe("2026-07-15T07:30:00.000Z");
    expect(iso(tenantTimeToUtc("2026-01-15", "09:30", "Europe/Berlin"))).toBe("2026-01-15T08:30:00.000Z");
  });

  test("mês e dia de um dígito, e hora de um dígito, são lidos como números (não como texto)", () => {
    expect(iso(tenantTimeToUtc("2026-03-05", "07:05", SP))).toBe("2026-03-05T10:05:00.000Z");
  });
});

describe("tenantDayStartUtc e tenantDayEndUtc (o dia é [início, fim))", () => {
  test("em São Paulo o dia 10/12 vai de 03:00 UTC do dia 10 até 03:00 UTC do dia 11", () => {
    expect(iso(tenantDayStartUtc("2026-12-10", SP))).toBe("2026-12-10T03:00:00.000Z");
    expect(iso(tenantDayEndUtc("2026-12-10", SP))).toBe("2026-12-11T03:00:00.000Z");
  });

  test("o fim do último dia do mês e do ano cai no dia 1 do mês seguinte", () => {
    expect(iso(tenantDayEndUtc("2026-12-31", SP))).toBe("2027-01-01T03:00:00.000Z");
    expect(iso(tenantDayEndUtc("2026-02-28", SP))).toBe("2026-03-01T03:00:00.000Z");
    expect(iso(tenantDayEndUtc("2028-02-28", SP))).toBe("2028-02-29T03:00:00.000Z"); // ano bissexto
  });

  test("no dia em que o relógio adianta (Nova York, 08/03/2026) o dia tem 23 horas", () => {
    const start = tenantDayStartUtc("2026-03-08", "America/New_York");
    const end = tenantDayEndUtc("2026-03-08", "America/New_York");
    expect(iso(start)).toBe("2026-03-08T05:00:00.000Z");
    expect(iso(end)).toBe("2026-03-09T04:00:00.000Z");
    expect((end.getTime() - start.getTime()) / 3_600_000).toBe(23);
  });

  test("no dia em que o relógio atrasa (Nova York, 01/11/2026) o dia tem 25 horas", () => {
    const start = tenantDayStartUtc("2026-11-01", "America/New_York");
    const end = tenantDayEndUtc("2026-11-01", "America/New_York");
    expect((end.getTime() - start.getTime()) / 3_600_000).toBe(25);
  });

  test("o fim de um dia é exatamente o início do dia seguinte (sem lacuna nem sobra)", () => {
    expect(iso(tenantDayEndUtc("2026-12-10", SP))).toBe(iso(tenantDayStartUtc("2026-12-11", SP)));
    expect(iso(tenantDayEndUtc("2026-03-08", "America/New_York"))).toBe(iso(tenantDayStartUtc("2026-03-09", "America/New_York")));
  });
});

describe("tenantWeekday (0 = domingo ... 6 = sábado)", () => {
  test.each([
    ["2026-12-13", 0, "domingo"],
    ["2026-12-10", 4, "quinta"],
    ["2026-12-12", 6, "sábado"],
    ["2026-07-15", 3, "quarta"],
  ])("%s é %i (%s)", (date, expected) => {
    expect(tenantWeekday(date, SP)).toBe(expected);
  });
});

describe("formatTimeInTenantTz", () => {
  test("mostra HH:mm no fuso do negócio, com zero à esquerda", () => {
    expect(formatTimeInTenantTz(utc("2026-12-10T12:05:00Z"), SP)).toBe("09:05");
    expect(formatTimeInTenantTz(utc("2026-12-10T03:00:00Z"), SP)).toBe("00:00");
    expect(formatTimeInTenantTz(utc("2026-12-11T02:59:00Z"), SP)).toBe("23:59");
    expect(formatTimeInTenantTz(utc("2026-12-10T12:00:00Z"), "Europe/Berlin")).toBe("13:00");
  });
});

describe("formatDateInTenantTz", () => {
  test("mostra YYYY-MM-DD no fuso do negócio, com zero à esquerda no mês e no dia", () => {
    expect(formatDateInTenantTz(utc("2026-03-05T12:00:00Z"), SP)).toBe("2026-03-05");
    expect(formatDateInTenantTz(utc("2026-12-10T12:00:00Z"), SP)).toBe("2026-12-10");
  });

  test("a data civil acompanha o fuso: 02:00 UTC ainda é o dia anterior em São Paulo", () => {
    expect(formatDateInTenantTz(utc("2026-12-10T02:00:00Z"), SP)).toBe("2026-12-09");
    expect(formatDateInTenantTz(utc("2026-12-10T03:00:00Z"), SP)).toBe("2026-12-10");
    expect(formatDateInTenantTz(utc("2026-12-31T23:30:00Z"), "Asia/Tokyo")).toBe("2027-01-01");
  });
});

describe("addMinutes", () => {
  const base = utc("2026-12-10T12:00:00Z");
  test("soma e subtrai minutos exatos", () => {
    expect(iso(addMinutes(base, 90))).toBe("2026-12-10T13:30:00.000Z");
    expect(iso(addMinutes(base, -30))).toBe("2026-12-10T11:30:00.000Z");
    expect(iso(addMinutes(base, 0))).toBe(iso(base));
    expect(iso(addMinutes(base, 24 * 60))).toBe("2026-12-11T12:00:00.000Z");
  });
  test("não altera a data de entrada", () => {
    addMinutes(base, 10);
    expect(iso(base)).toBe("2026-12-10T12:00:00.000Z");
  });
});

describe("overlaps: intervalos semiabertos [início, fim) (é o que impede duas reservas no mesmo horário)", () => {
  const t = (hhmm: string) => utc(`2026-12-10T${hhmm}:00Z`);

  test.each([
    ["sobreposição parcial", "10:00", "11:00", "10:30", "11:30", true],
    ["um contém o outro", "10:00", "12:00", "10:30", "11:00", true],
    ["idênticos", "10:00", "11:00", "10:00", "11:00", true],
    ["um começa antes e termina depois", "10:30", "11:00", "10:00", "12:00", true],
    ["encostados (um termina quando o outro começa) NÃO se sobrepõem", "10:00", "11:00", "11:00", "12:00", false],
    ["encostados no outro sentido", "11:00", "12:00", "10:00", "11:00", false],
    ["separados", "10:00", "11:00", "12:00", "13:00", false],
    ["separados no outro sentido", "12:00", "13:00", "10:00", "11:00", false],
  ])("%s", (_name, aStart, aEnd, bStart, bEnd, expected) => {
    expect(overlaps(t(aStart), t(aEnd), t(bStart), t(bEnd))).toBe(expected);
    expect(overlaps(t(bStart), t(bEnd), t(aStart), t(aEnd)), "simétrico").toBe(expected);
  });

  test("1 milissegundo de sobreposição já conta", () => {
    expect(overlaps(t("10:00"), new Date(t("11:00").getTime() + 1), t("11:00"), t("12:00"))).toBe(true);
  });
});
