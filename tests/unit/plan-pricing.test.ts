import { describe, expect, test } from "vitest";
import { PLAN_LIMITS, isPlanLimitReached } from "@/lib/billing/plan-limits";

/** Preços e limites dos planos (PRODUCT.md: Starter R$ 79, Growth R$ 149, Pro R$ 249 por mês). */
describe("PLAN_LIMITS", () => {
  test("preços em centavos e limites de cada plano, exatamente como no PRODUCT.md", () => {
    expect(PLAN_LIMITS).toEqual({
      STARTER: { locations: 1, staff: 5, priceInCents: 7900 },
      GROWTH: { locations: 3, staff: 20, priceInCents: 14900 },
      PRO: { locations: null, staff: null, priceInCents: 24900 },
    });
  });
});

describe("isPlanLimitReached", () => {
  test.each([
    ["STARTER", "locations", 0, false], ["STARTER", "locations", 1, true],
    ["STARTER", "staff", 4, false], ["STARTER", "staff", 5, true], ["STARTER", "staff", 6, true],
    ["GROWTH", "locations", 2, false], ["GROWTH", "locations", 3, true],
    ["GROWTH", "staff", 19, false], ["GROWTH", "staff", 20, true],
  ] as const)("%s, %s, %i já cadastrados => limite atingido: %s", (plan, resource, count, expected) => {
    expect(isPlanLimitReached(plan, count, resource)).toBe(expected);
  });

  test("o plano PRO não tem limite de unidades nem de profissionais", () => {
    expect(isPlanLimitReached("PRO", 0, "locations")).toBe(false);
    expect(isPlanLimitReached("PRO", 1_000_000, "locations")).toBe(false);
    expect(isPlanLimitReached("PRO", 1_000_000, "staff")).toBe(false);
  });

  test("sem plano (período de teste) vale o limite do Starter", () => {
    expect(isPlanLimitReached(null, 1, "locations")).toBe(true);
    expect(isPlanLimitReached(null, 4, "staff")).toBe(false);
    expect(isPlanLimitReached(null, 5, "staff")).toBe(true);
  });
});
