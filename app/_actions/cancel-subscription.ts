"use server";
import { ActionError, staffActionClient } from "@/lib/safe-action";
import { checkRateLimit } from "@/lib/rate-limit";
import { getStripe } from "@/lib/stripe";
import { logAuditEvent } from "@/lib/services/audit-service";

/**
 * Pede ao Stripe para (des)agendar o cancelamento no fim do período. A
 * subscription vem SEMPRE da organização resolvida pelo host (nunca do
 * input) e a action não grava `cancelAtPeriodEnd`: quem espelha o estado é o
 * webhook de billing, mantendo o Stripe como fonte da verdade. Repetir a
 * chamada é seguro, o Stripe trata `cancel_at_period_end` como idempotente.
 */
async function setCancelAtPeriodEnd(
  ctx: {
    organization: { id: string; stripeSubscriptionId: string | null };
    user: { id: string };
  },
  cancelAtPeriodEnd: boolean,
) {
  const subscriptionId = ctx.organization.stripeSubscriptionId;
  if (!subscriptionId) throw new ActionError("Nenhuma assinatura encontrada.");
  const { allowed } = await checkRateLimit(`cancel-subscription:${ctx.organization.id}`, {
    windowSeconds: 3600,
    max: 5,
  });
  if (!allowed) {
    throw new ActionError("Muitas tentativas. Aguarde um pouco e tente novamente.");
  }
  await getStripe().subscriptions.update(subscriptionId, { cancel_at_period_end: cancelAtPeriodEnd });
  await logAuditEvent({
    entity: "Organization",
    action: cancelAtPeriodEnd ? "SUBSCRIPTION_CANCEL_REQUESTED" : "SUBSCRIPTION_RESUMED",
    entityId: ctx.organization.id,
    organizationId: ctx.organization.id,
    actorId: ctx.user.id,
  });
  return { cancelAtPeriodEnd };
}

export const cancelSubscription = staffActionClient({ billing: ["manage"] }).action(({ ctx }) =>
  setCancelAtPeriodEnd(ctx, true),
);

export const resumeSubscription = staffActionClient({ billing: ["manage"] }).action(({ ctx }) =>
  setCancelAtPeriodEnd(ctx, false),
);
