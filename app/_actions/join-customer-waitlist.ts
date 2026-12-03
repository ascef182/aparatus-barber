"use server";

import { z } from "zod";
import { ActionError, customerBookingActionClient } from "@/lib/safe-action";
import { joinWaitlist } from "@/lib/services/waitlist-service";

/** Entrar na fila de espera logado na área de conta — identidade vem da
 * sessão (ctx.user), mesmo padrão de createCustomerBooking. */
export const joinCustomerWaitlist = customerBookingActionClient
  .inputSchema(
    z.object({
      serviceId: z.uuid(),
      staffId: z.uuid().optional(),
      desiredFrom: z.coerce.date(),
      desiredUntil: z.coerce.date(),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    try {
      return await joinWaitlist({
        ...parsedInput,
        customerUser: {
          id: ctx.user.id,
          name: ctx.user.name,
          email: ctx.user.email,
          emailVerified: ctx.user.emailVerified,
        },
      });
    } catch (error) {
      if (error instanceof Error) throw new ActionError(error.message);
      throw error;
    }
  });
