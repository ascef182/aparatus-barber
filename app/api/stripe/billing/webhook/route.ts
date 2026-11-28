import Stripe from "stripe";
import * as Sentry from "@sentry/nextjs";
import { NextResponse } from "next/server";
import { getStripe } from "@/lib/stripe";
import { logger } from "@/lib/logger";
import type { SubscriptionPlan } from "@/generated/prisma/client";
import {
  claimStripeEvent,
  markStripeEventFailed,
  markStripeEventProcessed,
} from "@/lib/services/stripe-event-service";
import {
  GRACE_PERIOD_DAYS,
  getOrganizationByStripeSubscriptionId,
  updateSubscriptionFromStripe,
} from "@/lib/services/organization-service";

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
      ].includes(event.type)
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
        await updateSubscriptionFromStripe(orgId, {
          plan: subscription.metadata.plan as SubscriptionPlan,
          stripeSubscriptionId: subscription.id,
          status,
          currentPeriodEnd: new Date(
            subscription.items.data[0]?.current_period_end * 1000,
          ),
          cancelAtPeriodEnd: subscription.cancel_at_period_end === true,
          gracePeriodEndsAt:
            status === "PAST_DUE"
              ? new Date(Date.now() + GRACE_PERIOD_DAYS * 86400000)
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
