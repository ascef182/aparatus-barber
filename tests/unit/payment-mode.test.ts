import { describe, expect, test } from "vitest";
import { requiresOnlinePayment, resolvePaymentMode } from "@/lib/rules/policies/payment-mode";

describe("requiresOnlinePayment", () => {
  test.each([
    ["ON_SITE", "DEPOSIT", false],
    ["DEPOSIT", "ON_SITE", true],
    ["FULL_PREPAYMENT", "ON_SITE", true],
    [null, "ON_SITE", false],
    [undefined, "ON_SITE", false],
    [null, "DEPOSIT", true],
    [null, "FULL_PREPAYMENT", true],
  ] as const)("serviço %s, regras %s -> %s", (service, rules, expected) => {
    expect(requiresOnlinePayment(service, rules)).toBe(expected);
  });

  test("resolvePaymentMode: serviço vence, regras são fallback", () => {
    expect(resolvePaymentMode("ON_SITE", "DEPOSIT")).toBe("ON_SITE");
    expect(resolvePaymentMode(null, "FULL_PREPAYMENT")).toBe("FULL_PREPAYMENT");
  });
});
