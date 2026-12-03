import type { PaymentMode } from "@/generated/prisma/client";

/** Modo efetivo: o do serviço, ou o das regras do tenant como fallback. */
export function resolvePaymentMode(
  servicePaymentMode: PaymentMode | null | undefined,
  rulesPaymentMode: PaymentMode,
): PaymentMode {
  return servicePaymentMode ?? rulesPaymentMode;
}

/** Cobra algo online na reserva? (Reserva do dashboard nunca cobra: quem
 * chama createBooking acrescenta essa condição.) Compartilhado entre o
 * servidor e a UI para que a regra mostrada ao cliente não divirja. */
export function requiresOnlinePayment(
  servicePaymentMode: PaymentMode | null | undefined,
  rulesPaymentMode: PaymentMode,
): boolean {
  return resolvePaymentMode(servicePaymentMode, rulesPaymentMode) !== "ON_SITE";
}
