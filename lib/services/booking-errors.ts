import { revalidatePath } from "next/cache";

/** Mensagem segura para exibir quando o slot foi tomado por outra reserva. */
export const SLOT_TAKEN_MESSAGE = "Este horário não está mais disponível.";

/**
 * O insert perdeu a corrida pelo slot (booking_no_overlap). Nem sempre chega
 * como violação da exclusion constraint: dois inserts concorrentes que se
 * sobrepõem inserem as duas tuplas e cada um espera a transação do outro na
 * checagem da constraint, e o Postgres aborta um com "deadlock detected"
 * (40P01). O insert é uma transação de um comando só (set_config + insert),
 * então o único ciclo possível é esse. Checagem estrutural do código
 * (DriverAdapterError.cause), não instanceof, pelo mesmo motivo de
 * claimStripeEvent.
 */
export function isSlotConflictError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (/exclusion constraint/i.test(error.message)) return true;
  const cause = (error as { cause?: { originalCode?: unknown; code?: unknown } }).cause;
  return cause?.originalCode === "40P01" || cause?.code === "40P01";
}

/** Erro de negócio do cancelamento, com mensagem segura para exibir ao cliente. */
export class BookingCancelError extends Error {}

export function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

/**
 * Invalidação de cache do dashboard é best-effort: fora do lifecycle de uma
 * request Next real (Server Action/Route Handler) — como nos testes de
 * integração, que chamam createBooking()/confirmBookingFromCheckoutSession()
 * diretamente — revalidatePath lança "static generation store missing".
 * Nunca deixamos isso derrubar a criação/confirmação do booking em si.
 */
export function revalidateBookingCaches() {
  try {
    revalidatePath("/dashboard");
    revalidatePath("/dashboard/agenda");
  } catch {
    // sem request store ativo (ex.: chamada direta em teste/script) — ok, ignora.
  }
}
