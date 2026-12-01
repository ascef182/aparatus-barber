import { describe, expect, test } from "vitest";
import { defaultRules as getDefaultRules } from "@/lib/rules/schemas";
import { checkReschedule } from "@/lib/rules/policies/reschedule";
import { isStaffActionable, staffCancelRefundNoteKey, toRescheduleUiState } from "@/lib/booking/reschedule-ui";

const rules = getDefaultRules();
const HOUR = 3_600_000;
const startAt = new Date("2026-09-10T12:00:00.000Z");
const hoursBefore = (h: number) => new Date(startAt.getTime() - h * HOUR);
const windowHours = rules.cancellation.freeUntilHoursBefore;

describe("toRescheduleUiState", () => {
  test("permitido vira enabled", () => {
    expect(toRescheduleUiState({ allowed: true })).toEqual({ kind: "enabled" });
  });

  test("fora da janela vira disabled com motivo", () => {
    expect(toRescheduleUiState({ allowed: false, reason: "outside_window" })).toEqual({ kind: "disabled", reason: "outside_window" });
  });

  test("limite atingido vira disabled com motivo", () => {
    expect(toRescheduleUiState({ allowed: false, reason: "limit_reached" })).toEqual({ kind: "disabled", reason: "limit_reached" });
  });

  test("status invalido e reserva iniciada escondem o botao", () => {
    expect(toRescheduleUiState({ allowed: false, reason: "invalid_status" })).toEqual({ kind: "hidden" });
    expect(toRescheduleUiState({ allowed: false, reason: "already_started" })).toEqual({ kind: "hidden" });
  });

  test("integrado com checkReschedule do cliente", () => {
    const base = { startAt, status: "CONFIRMED" as const, rescheduleCount: 0 };
    expect(toRescheduleUiState(checkReschedule(base, rules, hoursBefore(windowHours + 1), "customer")).kind).toBe("enabled");
    expect(toRescheduleUiState(checkReschedule(base, rules, hoursBefore(windowHours - 1), "customer"))).toEqual({ kind: "disabled", reason: "outside_window" });
    expect(toRescheduleUiState(checkReschedule({ ...base, rescheduleCount: 2 }, rules, hoursBefore(windowHours + 1), "customer"))).toEqual({ kind: "disabled", reason: "limit_reached" });
    expect(toRescheduleUiState(checkReschedule({ ...base, status: "COMPLETED" }, rules, hoursBefore(windowHours + 1), "customer")).kind).toBe("hidden");
  });
});

describe("isStaffActionable", () => {
  test("so CONFIRMED/PENDING e ainda nao iniciada", () => {
    expect(isStaffActionable({ status: "CONFIRMED", startAt }, hoursBefore(1))).toBe(true);
    expect(isStaffActionable({ status: "PENDING", startAt }, hoursBefore(1))).toBe(true);
    expect(isStaffActionable({ status: "CONFIRMED", startAt }, startAt)).toBe(false);
    expect(isStaffActionable({ status: "PENDING_PAYMENT", startAt }, hoursBefore(1))).toBe(false);
    expect(isStaffActionable({ status: "CANCELLED", startAt }, hoursBefore(1))).toBe(false);
    expect(isStaffActionable({ status: "COMPLETED", startAt }, hoursBefore(1))).toBe(false);
  });
});

describe("staffCancelRefundNoteKey", () => {
  test("pré-pagamento integral fala em pagamento, não em sinal", () => {
    expect(staffCancelRefundNoteKey("FULL_PREPAYMENT")).toBe("cancelBookingRefundFull");
  });
  test("sinal (e qualquer outro modo) mantém o texto do sinal", () => {
    expect(staffCancelRefundNoteKey("DEPOSIT")).toBe("cancelBookingRefund");
  });
});
