import { z } from "zod";
import { DAY_MS } from "./month-grid";

/** Maior intervalo que a agenda aceita buscar de uma vez. Uma grade mensal de
 *  6 semanas com padding ocupa 45 dias; 62 cobre isso com folga sem permitir
 *  que um cliente (ou um bug) peça o histórico inteiro do tenant. */
export const MAX_AGENDA_RANGE_DAYS = 62;

export const agendaRangeSchema = z
  .object({
    fromISO: z.string().datetime(),
    toISO: z.string().datetime(),
  })
  .refine((range) => Date.parse(range.toISO) > Date.parse(range.fromISO), {
    message: "toISO deve ser depois de fromISO",
    path: ["toISO"],
  })
  .refine((range) => Date.parse(range.toISO) - Date.parse(range.fromISO) <= MAX_AGENDA_RANGE_DAYS * DAY_MS, {
    message: `O intervalo máximo é de ${MAX_AGENDA_RANGE_DAYS} dias`,
    path: ["toISO"],
  });

export type AgendaRange = z.infer<typeof agendaRangeSchema>;
