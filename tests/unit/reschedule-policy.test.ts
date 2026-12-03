import { describe, expect, test } from "vitest";
import { MAX_RESCHEDULES, checkReschedule } from "@/lib/rules/policies/reschedule";
import { defaultRules as getDefaultRules } from "@/lib/rules/schemas";

const defaultRules = getDefaultRules();

const HOUR = 3_600_000;
const startAt = new Date("2026-09-10T12:00:00.000Z");
const windowHours = defaultRules.cancellation.freeUntilHoursBefore;
const insideNow = new Date(startAt.getTime() - (windowHours + 1) * HOUR);
const outsideNow = new Date(startAt.getTime() - (windowHours - 1) * HOUR);

const booking = (overrides: Partial<Parameters<typeof checkReschedule>[0]> = {}) => ({
  startAt,
  status: "CONFIRMED" as const,
  rescheduleCount: 0,
  ...overrides,
});

describe("checkReschedule", () => {
  test("MAX_RESCHEDULES e 2", () => {
    expect(MAX_RESCHEDULES).toBe(2);
  });

  test("cliente dentro da janela e count 0: permitido", () => {
    expect(checkReschedule(booking(), defaultRules, insideNow, "customer")).toEqual({ allowed: true });
  });

  test("PENDING tambem pode ser remarcada", () => {
    expect(checkReschedule(booking({ status: "PENDING" }), defaultRules, insideNow, "customer")).toEqual({ allowed: true });
  });

  test("cliente com count 1 ainda pode (abaixo do limite)", () => {
    expect(checkReschedule(booking({ rescheduleCount: MAX_RESCHEDULES - 1 }), defaultRules, insideNow, "customer")).toEqual({ allowed: true });
  });

  test("cliente fora da janela: outside_window", () => {
    expect(checkReschedule(booking(), defaultRules, outsideNow, "customer")).toEqual({ allowed: false, reason: "outside_window" });
  });

  test("limite: exatamente no limite da janela e permitido, 1 ms depois nao", () => {
    const edge = new Date(startAt.getTime() - windowHours * HOUR);
    expect(checkReschedule(booking(), defaultRules, edge, "customer")).toEqual({ allowed: true });
    expect(checkReschedule(booking(), defaultRules, new Date(edge.getTime() + 1), "customer")).toEqual({ allowed: false, reason: "outside_window" });
  });

  test("cliente com rescheduleCount 2: limit_reached", () => {
    expect(checkReschedule(booking({ rescheduleCount: 2 }), defaultRules, insideNow, "customer")).toEqual({ allowed: false, reason: "limit_reached" });
  });

  test("staff com count 5 fora da janela: permitido", () => {
    expect(checkReschedule(booking({ rescheduleCount: 5 }), defaultRules, outsideNow, "staff")).toEqual({ allowed: true });
  });

  test("now >= startAt: already_started (inclusive no instante exato)", () => {
    expect(checkReschedule(booking(), defaultRules, startAt, "customer")).toEqual({ allowed: false, reason: "already_started" });
    expect(checkReschedule(booking(), defaultRules, new Date(startAt.getTime() + HOUR), "staff")).toEqual({ allowed: false, reason: "already_started" });
    expect(checkReschedule(booking(), defaultRules, new Date(startAt.getTime() - 1), "staff")).toEqual({ allowed: true });
  });

  test.each(["COMPLETED", "CANCELLED", "NO_SHOW", "PENDING_PAYMENT"] as const)(
    "status %s: invalid_status (cliente e staff)",
    (status) => {
      expect(checkReschedule(booking({ status }), defaultRules, insideNow, "customer")).toEqual({ allowed: false, reason: "invalid_status" });
      expect(checkReschedule(booking({ status }), defaultRules, insideNow, "staff")).toEqual({ allowed: false, reason: "invalid_status" });
    },
  );

  describe("ordem dos motivos: invalid_status, already_started, limit_reached, outside_window", () => {
    test("status invalido vence iniciada", () => {
      expect(checkReschedule(booking({ status: "COMPLETED" }), defaultRules, new Date(startAt.getTime() + HOUR), "customer")).toEqual({ allowed: false, reason: "invalid_status" });
    });
    test("iniciada vence limite e janela", () => {
      expect(checkReschedule(booking({ rescheduleCount: 2 }), defaultRules, new Date(startAt.getTime() + HOUR), "customer")).toEqual({ allowed: false, reason: "already_started" });
    });
    test("limite vence janela", () => {
      expect(checkReschedule(booking({ rescheduleCount: 2 }), defaultRules, outsideNow, "customer")).toEqual({ allowed: false, reason: "limit_reached" });
    });
  });
});
