import Stripe from "stripe";
import { logger } from "@/lib/logger";

export function getStripe() {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error("STRIPE_SECRET_KEY is not configured");
  return new Stripe(key);
}

export const SaaSPlans = {
  SOLO: { priceId: process.env.STRIPE_PRICE_SOLO_MONTHLY, locations: 1, staff: 1 },
  EQUIPE: { priceId: process.env.STRIPE_PRICE_EQUIPE_MONTHLY, locations: 1, staff: 3 },
  BARBEARIA: { priceId: process.env.STRIPE_PRICE_BARBEARIA_MONTHLY, locations: 1, staff: 6 },
} as const;

/**
 * Checkout da assinatura. O cálculo automático de imposto (Stripe Tax) fica
 * DESLIGADO por padrão: o serviço não atende o país da conta atual. Ligue com
 * STRIPE_TAX_ENABLED=true só com registro fiscal ativo no Stripe. O cliente
 * paga o valor do preço; nota fiscal e impostos são tratados fora do Stripe.
 *
 * Com o imposto ligado: Stripe rejeita a criação inteira da sessão se a conta conectada estiver em
 * um país sem suporte a Stripe Tax (ex.: contas de teste fora da UE/EUA) —
 * sem isso, o checkout inteiro fica bloqueado em vez de só não calcular
 * imposto. Cai para sem automatic_tax só nesse caso específico; qualquer
 * outro erro do Stripe continua propagando normalmente.
 */
export async function createTaxAwareSubscriptionCheckout(
  params: Omit<
    Stripe.Checkout.SessionCreateParams,
    "mode" | "automatic_tax" | "tax_id_collection" | "billing_address_collection"
  >,
) {
  const stripe = getStripe();
  const base: Stripe.Checkout.SessionCreateParams = {
    ...params,
    mode: "subscription",
    billing_address_collection: "required",
  };
  if (process.env.STRIPE_TAX_ENABLED !== "true") return stripe.checkout.sessions.create(base);
  const withTax: Stripe.Checkout.SessionCreateParams = {
    ...base,
    automatic_tax: { enabled: true },
    tax_id_collection: { enabled: true },
  };
  try {
    return await stripe.checkout.sessions.create(withTax);
  } catch (error) {
    if (error instanceof Stripe.errors.StripeInvalidRequestError && error.code === "stripe_tax_inactive") {
      logger().warn({ err: error }, "stripe.automatic_tax_unsupported_fallback");
      return stripe.checkout.sessions.create(base);
    }
    throw error;
  }
}
