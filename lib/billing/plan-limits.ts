import type { SubscriptionPlan } from "@/generated/prisma/client";

type PlanLimits = { locations: number | null; staff: number | null; priceInCents: number };

export const PLAN_LIMITS: Record<SubscriptionPlan, PlanLimits> = {
  SOLO: { locations: 1, staff: 1, priceInCents: 5990 },
  EQUIPE: { locations: 1, staff: 3, priceInCents: 7490 },
  BARBEARIA: { locations: 1, staff: 6, priceInCents: 9990 },
  // Legacy plans: kept for grandfathered subscribers.
  STARTER: { locations: 1, staff: 5, priceInCents: 7900 },
  GROWTH: { locations: 3, staff: 20, priceInCents: 14900 },
  PRO: { locations: null, staff: null, priceInCents: 24900 },
};

// Trial must not limit the evaluation, so it uses the highest current plan.
const TRIAL_PLAN: SubscriptionPlan = "BARBEARIA";

export function getPlanStaffLimit(plan: SubscriptionPlan | null): number | null {
  return PLAN_LIMITS[plan ?? TRIAL_PLAN].staff;
}

export function isPlanLimitReached(plan: SubscriptionPlan | null, count: number, resource: "locations" | "staff") {
  const limit = resource === "staff" ? getPlanStaffLimit(plan) : PLAN_LIMITS[plan ?? TRIAL_PLAN].locations;
  return limit !== null && count >= limit;
}

const PLAN_DISPLAY_NAMES: Record<SubscriptionPlan, string> = {
  SOLO: "Solo",
  EQUIPE: "Equipe",
  BARBEARIA: "Barbearia",
  STARTER: "Starter",
  GROWTH: "Growth",
  PRO: "Pro",
};

/**
 * Trava de downgrade: impede contratar um plano que nao comporta os
 * profissionais ativos. Lanca Error simples (nao ActionError) para nao
 * acoplar este modulo puro a lib/safe-action; a action converte.
 */
export function assertPlanFitsCurrentUsage(plan: SubscriptionPlan, activeStaffCount: number): void {
  const limit = getPlanStaffLimit(plan);
  if (limit !== null && activeStaffCount > limit) {
    throw new Error(
      `Você tem ${activeStaffCount} profissionais ativos e o plano ${PLAN_DISPLAY_NAMES[plan]} permite no máximo ${limit}. Desative profissionais ou escolha um plano maior.`,
    );
  }
}
