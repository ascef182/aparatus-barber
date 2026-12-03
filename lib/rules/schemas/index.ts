import { bookingRulesV1Schema } from "./v1";
import { bookingRulesV2Schema, type BookingRulesV2 } from "./v2";

export const CURRENT_SETTINGS_VERSION = 2;

export type ResolvedRules = BookingRulesV2;

/**
 * Parseia settings persistidos de qualquer versão para a versão atual.
 * Ao criar v3: adicionar migrate(v2 -> v3) aqui — tenant antigo nunca quebra.
 */
export function parseSettings(version: number, data: unknown): ResolvedRules {
  switch (version) {
    case 1:
      // v1 é um subconjunto estrito de v2; `.extend` + `.prefault({})` em
      // `winback` preenche o default (enabled: false) pra quem nunca salvou.
      return bookingRulesV2Schema.parse(bookingRulesV1Schema.parse(data ?? {}));
    case 2:
      return bookingRulesV2Schema.parse(data ?? {});
    default:
      throw new Error(`Versão de settings desconhecida: ${version}`);
  }
}

/** Defaults completos (tenant sem settings salvos). */
export function defaultRules(): ResolvedRules {
  return bookingRulesV2Schema.parse({});
}
