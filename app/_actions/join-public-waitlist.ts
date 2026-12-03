"use server";

import { z } from "zod";
import { publicTenantActionClient, ActionError } from "@/lib/safe-action";
import { joinWaitlist } from "@/lib/services/waitlist-service";
import { publicBookingCustomerSchema } from "./create-public-booking.schemas";

/** Entrar na fila de espera sem login — mesmo formulário de contato do
 * wizard de reserva pública (publicBookingCustomerSchema), reaproveitado
 * em vez de duplicado. */
export const joinPublicWaitlist = publicTenantActionClient
  .inputSchema(
    z.object({
      serviceId: z.uuid(),
      staffId: z.uuid().optional(),
      desiredFrom: z.coerce.date(),
      desiredUntil: z.coerce.date(),
      customer: publicBookingCustomerSchema,
    }),
  )
  .action(async ({ parsedInput }) => {
    try {
      return await joinWaitlist(parsedInput);
    } catch (error) {
      if (error instanceof Error) throw new ActionError(error.message);
      throw error;
    }
  });
