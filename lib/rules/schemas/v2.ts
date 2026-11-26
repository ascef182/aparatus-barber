import { z } from "zod";
import { bookingRulesV1Schema } from "./v1";

/**
 * Regras de negócio configuráveis por tenant — versão 2.
 * Adiciona `winback` (lembrete de reativação de cliente inativo). Todo
 * tenant sem settings salvos (ou ainda na v1) recebe `enabled: false` —
 * nenhum tenant é opt-in automaticamente por esta migração de schema.
 */
export const bookingRulesV2Schema = bookingRulesV1Schema.extend({
  winback: z
    .object({
      enabled: z.boolean().default(false),
      inactivityThresholdDays: z.number().int().min(7).max(365).default(60),
      cooldownDays: z.number().int().min(30).max(365).default(90),
    })
    .prefault({}),
});

export type BookingRulesV2 = z.infer<typeof bookingRulesV2Schema>;
