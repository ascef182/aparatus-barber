import Stripe from "stripe";
import * as Sentry from "@sentry/nextjs";
import { NextResponse } from "next/server";
import { getStripe } from "@/lib/stripe";
import { logger } from "@/lib/logger";
import { z } from "zod";
import { SELLABLE_PLANS } from "@/lib/billing/plan-limits";
import {
  claimStripeEvent,
  markStripeEventFailed,
  markStripeEventProcessed,
} from "@/lib/services/stripe-event-service";
import {
  GRACE_PERIOD_DAYS,
  getOrganizationById,
  getOrganizationByStripeSubscriptionId,
  updateSubscriptionFromStripe,
} from "@/lib/services/organization-service";

/** Pré-lançamento: só planos vendáveis chegam por metadata (checkout próprio). */
const subscriptionPlanSchema = z.enum(SELLABLE_PLANS);

/**
 * Primeiro pagamento ainda não confirmado (3-D Secure, cartão recusado) ou
 * abandonado. Nada foi pago: a assinatura não é vinculada ao negócio e o teste
 * grátis segue como estava. Quando o pagamento passa, o Stripe manda "active".
 */
function isNeverPaid(subscription: Stripe.Subscription): boolean {
  return subscription.status === "incomplete" || subscription.status === "incomplete_expired";
}

export async function POST(request: Request) {
  const secret = process.env.STRIPE_BILLING_WEBHOOK_SECRET;
  const signature = request.headers.get("stripe-signature");
  if (!secret || !signature)
    return new NextResponse("Invalid webhook", { status: 400 });
  let event: Stripe.Event;
  try {
    event = getStripe().webhooks.constructEvent(
      await request.text(),
      signature,
      secret,
    );
  } catch {
    return new NextResponse("Invalid signature", { status: 400 });
  }
  let claim;
  try {
    claim = await claimStripeEvent({ id: event.id, type: event.type });
  } catch (err) {
    logger({ stripeEventId: event.id, stripeEventType: event.type }).error(
      { err },
      "stripe.billing_webhook.claim_failed",
    );
    return new NextResponse("Webhook claim error", { status: 500 });
  }
  if (claim === "processed") return NextResponse.json({ received: true });
  if (claim === "in_progress") {
    return new NextResponse("Webhook already processing", { status: 409 });
  }

  try {
    if (
      [
        "customer.subscription.created",
        "customer.subscription.updated",
        "customer.subscription.deleted",
      ].includes(event.type) &&
      !isNeverPaid(event.data.object as Stripe.Subscription)
    ) {
      const subscription = event.data.object as Stripe.Subscription;
      // O funil pré-cadastro (start-plan-checkout.ts) cria a subscription
      // ANTES de existir Organization, então sem organizationId no metadata
      // no momento da criação — create-organization.ts faz backfill do
      // metadata ao reivindicar, mas este fallback por stripeSubscriptionId
      // garante que eventos (cancelamento, past_due) nunca fiquem órfãos
      // mesmo se o backfill falhar ou o evento chegar antes dele.
      const orgId =
        subscription.metadata.organizationId ??
        (await getOrganizationByStripeSubscriptionId(subscription.id))?.id;
      if (orgId) {
        const status =
          subscription.status === "active"
            ? "ACTIVE"
            : subscription.status === "trialing"
              ? "TRIALING"
              : subscription.status === "past_due"
                ? "PAST_DUE"
                : "CANCELED";
        const organization = await getOrganizationById(orgId);
        // Evento de uma assinatura que não é a atual só vale se for uma que
        // passou a valer (troca ou recontratação). Um cancelamento atrasado da
        // antiga não pode derrubar a nova.
        const isStale =
          Boolean(organization?.stripeSubscriptionId) &&
          organization?.stripeSubscriptionId !== subscription.id &&
          status !== "ACTIVE" &&
          status !== "TRIALING";
        if (isStale) {
          await markStripeEventProcessed(event.id);
          return NextResponse.json({ received: true });
        }
        // metadata.plan vem do Stripe, não de código nosso no momento do
        // evento: valida antes de gravar. Plano inválido ou ausente não é
        // gravado (o atual fica), mas o resto do update (status, carência,
        // período) aplica e respondemos 200: reenviar o mesmo evento não
        // corrige o metadata, e um past_due/canceled não pode ficar parado
        // por causa do plano. Log + Sentry para investigar.
        const parsedPlan = subscriptionPlanSchema.safeParse(subscription.metadata.plan);
        if (!parsedPlan.success) {
          const context = { stripeEventId: event.id, stripeEventType: event.type, organizationId: orgId };
          logger(context).error({ planPresent: subscription.metadata.plan !== undefined }, "stripe.billing_webhook.invalid_plan");
          Sentry.captureMessage("stripe.billing_webhook.invalid_plan", { level: "error", extra: context });
        }
        // Carência não reinicia a cada update: mantém o prazo já aberto.
        await updateSubscriptionFromStripe(orgId, {
          plan: parsedPlan.success ? parsedPlan.data : undefined,
          stripeSubscriptionId: subscription.id,
          status,
          currentPeriodEnd: new Date(
            subscription.items.data[0]?.current_period_end * 1000,
          ),
          cancelAtPeriodEnd: subscription.cancel_at_period_end === true,
          gracePeriodEndsAt:
            status === "PAST_DUE"
              ? (organization?.gracePeriodEndsAt ?? new Date(Date.now() + GRACE_PERIOD_DAYS * 86400000))
              : null,
        });
      }
    }
    await markStripeEventProcessed(event.id);
  } catch (err) {
    await markStripeEventFailed(event.id, err).catch(() => undefined);
    const context = { stripeEventId: event.id, stripeEventType: event.type };
    logger(context).error({ err }, "stripe.billing_webhook.failed");
    Sentry.captureException(err, { extra: context });
    // 500 faz o Stripe re-tentar o evento; sem isso uma falha aqui deixava a
    // assinatura do tenant desatualizada (ex.: past_due nunca aplicado) sem
    // nenhum sinal de que algo deu errado.
    return new NextResponse("Webhook handler error", { status: 500 });
  }
  return NextResponse.json({ received: true });
}
