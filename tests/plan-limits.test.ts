import { describe, expect, test } from "vitest";
import { SubscriptionPlan } from "@/generated/prisma/client";
import { PLAN_LIMITS, SELLABLE_PLANS, assertPlanFitsCurrentUsage, assertStaffSlotAvailable, getPlanStaffLimit, isPlanLimitReached, isSellablePlan, planFromSlug } from "@/lib/billing/plan-limits";

describe("plan limits", () => {
  test("enforces Starter and Growth limits", () => { expect(isPlanLimitReached("STARTER", 1, "locations")).toBe(true); expect(isPlanLimitReached("STARTER", 4, "staff")).toBe(false); expect(isPlanLimitReached("GROWTH", 20, "staff")).toBe(true); });
  test("does not limit Pro", () => expect(isPlanLimitReached("PRO", 9999, "staff")).toBe(false));
  test("trial uses the Barbearia ceiling for staff", () => {
    expect(isPlanLimitReached(null, 5, "staff")).toBe(false);
    expect(isPlanLimitReached(null, 6, "staff")).toBe(true);
    expect(isPlanLimitReached(null, 1, "locations")).toBe(true);
  });
  test("enforces Solo, Equipe and Barbearia staff limits", () => {
    expect(isPlanLimitReached("SOLO", 1, "staff")).toBe(true);
    expect(isPlanLimitReached("SOLO", 0, "staff")).toBe(false);
    expect(isPlanLimitReached("EQUIPE", 3, "staff")).toBe(true);
    expect(isPlanLimitReached("EQUIPE", 2, "staff")).toBe(false);
    expect(isPlanLimitReached("BARBEARIA", 6, "staff")).toBe(true);
    expect(isPlanLimitReached("BARBEARIA", 5, "staff")).toBe(false);
    expect(isPlanLimitReached("SOLO", 1, "locations")).toBe(true);
  });
  test("new plan prices in cents", () => {
    expect(PLAN_LIMITS.SOLO.priceInCents).toBe(5990);
    expect(PLAN_LIMITS.EQUIPE.priceInCents).toBe(7490);
    expect(PLAN_LIMITS.BARBEARIA.priceInCents).toBe(9990);
  });
  test("getPlanStaffLimit", () => {
    expect(getPlanStaffLimit("EQUIPE")).toBe(3);
    expect(getPlanStaffLimit(null)).toBe(6);
    expect(getPlanStaffLimit("PRO")).toBeNull();
  });
  test("every SubscriptionPlan enum value has a defined limits entry", () => {
    for (const plan of Object.values(SubscriptionPlan)) expect(PLAN_LIMITS[plan]).toEqual(expect.objectContaining({ priceInCents: expect.any(Number) }));
  });
});

describe("assertPlanFitsCurrentUsage", () => {
  test("lanca quando o plano nao comporta os profissionais ativos", () => {
    expect(() => assertPlanFitsCurrentUsage("SOLO", 2)).toThrow(/2 profissionais.*Solo/);
  });
  test("nao lanca quando cabe", () => {
    expect(() => assertPlanFitsCurrentUsage("EQUIPE", 3)).not.toThrow();
  });
  test("plano ilimitado nunca lanca", () => {
    expect(() => assertPlanFitsCurrentUsage("PRO", 99)).not.toThrow();
  });
});

describe("assertStaffSlotAvailable", () => {
  test("lanca quando os ativos ja ocupam o limite do plano", () => {
    expect(() => assertStaffSlotAvailable("SOLO", 1)).toThrow("O limite de profissionais do seu plano foi atingido.");
    expect(() => assertStaffSlotAvailable("EQUIPE", 3)).toThrow();
  });
  test("nao lanca abaixo do limite, nem em plano ilimitado", () => {
    expect(() => assertStaffSlotAvailable("EQUIPE", 2)).not.toThrow();
    expect(() => assertStaffSlotAvailable("PRO", 999)).not.toThrow();
  });
  test("trial usa o teto Barbearia", () => {
    expect(() => assertStaffSlotAvailable(null, 5)).not.toThrow();
    expect(() => assertStaffSlotAvailable(null, 6)).toThrow();
  });
});

describe("planos oferecidos", () => {
  test("so Solo, Equipe e Barbearia, nessa ordem; legados ficam de fora", () => {
    expect([...SELLABLE_PLANS]).toEqual(["SOLO", "EQUIPE", "BARBEARIA"]);
    expect(isSellablePlan("STARTER")).toBe(false);
    expect(isSellablePlan("GROWTH")).toBe(false);
    expect(isSellablePlan("PRO")).toBe(false);
    expect(isSellablePlan(null)).toBe(false);
  });

  test("planFromSlug aceita so os slugs novos (qualquer caixa) e ignora o resto", () => {
    expect(planFromSlug("solo")).toBe("SOLO");
    expect(planFromSlug("Equipe")).toBe("EQUIPE");
    expect(planFromSlug("BARBEARIA")).toBe("BARBEARIA");
    expect(planFromSlug("starter")).toBeUndefined();
    expect(planFromSlug("pro")).toBeUndefined();
    expect(planFromSlug(undefined)).toBeUndefined();
  });
});
