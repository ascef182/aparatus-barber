import { describe, expect, test } from "vitest";
import { DAY_MS, buildMonthGrid, gridQueryRange } from "@/lib/agenda/month-grid";
import { MAX_AGENDA_RANGE_DAYS, agendaRangeSchema } from "@/lib/agenda/range";

const FROM = "2026-11-01T00:00:00.000Z";
const at = (offsetMs: number) => new Date(Date.parse(FROM) + offsetMs).toISOString();

describe("agendaRangeSchema (limite de intervalo da agenda)", () => {
  test("aceita a janela semanal usada hoje (9 dias)", () => {
    expect(agendaRangeSchema.safeParse({ fromISO: FROM, toISO: at(9 * DAY_MS) }).success).toBe(true);
  });

  test("aceita a janela de qualquer grade mensal, inclusive as de 6 semanas", () => {
    for (let month = 1; month <= 12; month++) {
      for (const weekStart of [0, 1]) {
        const range = gridQueryRange(buildMonthGrid({ year: 2027, month }, weekStart));
        expect(agendaRangeSchema.safeParse(range).success, `mês ${month} início ${weekStart}`).toBe(true);
      }
    }
  });

  test(`aceita exatamente ${MAX_AGENDA_RANGE_DAYS} dias e rejeita 1 ms a mais`, () => {
    const limit = MAX_AGENDA_RANGE_DAYS * DAY_MS;
    expect(agendaRangeSchema.safeParse({ fromISO: FROM, toISO: at(limit) }).success).toBe(true);
    const over = agendaRangeSchema.safeParse({ fromISO: FROM, toISO: at(limit + 1) });
    expect(over.success).toBe(false);
    if (!over.success) {
      expect(over.error.issues[0]?.path).toEqual(["toISO"]);
      expect(over.error.issues[0]?.message).toContain(String(MAX_AGENDA_RANGE_DAYS));
    }
  });

  test("rejeita pedir o histórico inteiro (anos de dados de um tenant)", () => {
    expect(agendaRangeSchema.safeParse({ fromISO: "2000-01-01T00:00:00.000Z", toISO: "2030-01-01T00:00:00.000Z" }).success).toBe(false);
  });

  test("rejeita intervalo vazio ou invertido", () => {
    expect(agendaRangeSchema.safeParse({ fromISO: FROM, toISO: FROM }).success).toBe(false);
    expect(agendaRangeSchema.safeParse({ fromISO: at(DAY_MS), toISO: FROM }).success).toBe(false);
  });

  test("rejeita datas que não são ISO de data e hora", () => {
    expect(agendaRangeSchema.safeParse({ fromISO: "2026-11-01", toISO: at(DAY_MS) }).success).toBe(false);
    expect(agendaRangeSchema.safeParse({ fromISO: "garbage", toISO: at(DAY_MS) }).success).toBe(false);
    expect(agendaRangeSchema.safeParse({ fromISO: FROM }).success).toBe(false);
    expect(agendaRangeSchema.safeParse({ fromISO: 1, toISO: 2 }).success).toBe(false);
  });
});

describe("mensagens e campo do erro de validação (a tela mostra estas mensagens)", () => {
  const issueOf = (fromISO: string, toISO: string) => agendaRangeSchema.safeParse({ fromISO, toISO }).error?.issues[0];

  test("intervalo invertido ou vazio acusa o campo toISO, com a mensagem em português", () => {
    expect(issueOf("2026-12-10T12:00:00.000Z", "2026-12-09T12:00:00.000Z")).toMatchObject({ path: ["toISO"], message: "toISO deve ser depois de fromISO" });
    expect(issueOf("2026-12-10T12:00:00.000Z", "2026-12-10T12:00:00.000Z")).toMatchObject({ path: ["toISO"], message: "toISO deve ser depois de fromISO" });
  });

  test("intervalo grande demais acusa o campo toISO e cita o máximo", () => {
    expect(issueOf("2026-01-01T00:00:00.000Z", "2026-12-31T00:00:00.000Z")).toMatchObject({ path: ["toISO"], message: `O intervalo máximo é de ${MAX_AGENDA_RANGE_DAYS} dias` });
  });
});
