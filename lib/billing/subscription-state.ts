import type { SubscriptionStatus } from "@/generated/prisma/client";

/** Há uma assinatura no Stripe que ainda cobra (ou tenta cobrar) este negócio. */
export function hasLiveSubscription(organization: {
  stripeSubscriptionId: string | null;
  subscriptionStatus: SubscriptionStatus;
}): boolean {
  return Boolean(organization.stripeSubscriptionId) && organization.subscriptionStatus !== "CANCELED";
}
