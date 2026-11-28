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

/**
 * Planos oferecidos a novas assinaturas, na ordem de exibição. STARTER,
 * GROWTH e PRO continuam no enum do banco (um valor de enum não sai barato),
 * mas nenhuma UI os oferece nem nenhuma action os aceita para contratação.
 */
export const SELLABLE_PLANS = ["SOLO", "EQUIPE", "BARBEARIA"] as const;
export type SellablePlan = (typeof SELLABLE_PLANS)[number];

// Trial must not limit the evaluation, so it uses the highest current plan.
const TRIAL_PLAN: SubscriptionPlan = "BARBEARIA";

export function getPlanStaffLimit(plan: SubscriptionPlan | null): number | null {
  return PLAN_LIMITS[plan ?? TRIAL_PLAN].staff;
}

export function isPlanLimitReached(plan: SubscriptionPlan | null, count: number, resource: "locations" | "staff") {
  const limit = resource === "staff" ? getPlanStaffLimit(plan) : PLAN_LIMITS[plan ?? TRIAL_PLAN].locations;
  return limit !== null && count >= limit;
}

export const STAFF_LIMIT_REACHED_MESSAGE = "O limite de profissionais do seu plano foi atingido.";

/**
 * Trava de vaga: lança se `activeStaffCount` (só staff com isActive: true)
 * já ocupa o limite do plano. Chamada no cadastro e em TODA transição
 * isActive false -> true. Contar inativos no cadastro e ignorar a
 * reativação deixava um trial desativar, contratar Solo e reativar.
 * Error simples pelo mesmo motivo de assertPlanFitsCurrentUsage.
 */
export function assertStaffSlotAvailable(plan: SubscriptionPlan | null, activeStaffCount: number): void {
  if (isPlanLimitReached(plan, activeStaffCount, "staff")) {
    throw new Error(STAFF_LIMIT_REACHED_MESSAGE);
  }
}

export const PLAN_DISPLAY_NAMES: Record<SubscriptionPlan, string> = {
  SOLO: "Solo",
  EQUIPE: "Equipe",
  BARBEARIA: "Barbearia",
  STARTER: "Starter",
  GROWTH: "Growth",
  PRO: "Pro",
};

export function isSellablePlan(plan: string | null | undefined): plan is SellablePlan {
  return (SELLABLE_PLANS as readonly string[]).includes(plan ?? "");
}

/** Slug minúsculo usado em ?plan= (landing -> sign-up -> onboarding). */
export function planFromSlug(slug: string | null | undefined): SellablePlan | undefined {
  const upper = slug?.toUpperCase();
  return isSellablePlan(upper) ? upper : undefined;
}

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
