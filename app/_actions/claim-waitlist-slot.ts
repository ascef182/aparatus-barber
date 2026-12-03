"use server";

import { z } from "zod";
import { ActionError, customerBookingActionClient } from "@/lib/safe-action";
import { claimWaitlistSlot } from "@/lib/services/waitlist-service";
import { createBookingUploadToken } from "@/lib/booking-upload-token";

/** Reivindicar a vaga logado na área de conta — identidade vem da sessão
 * (ctx.user), mesmo padrão de createCustomerBooking. */
export const claimWaitlistSlotAction = customerBookingActionClient
  .inputSchema(z.object({ waitlistEntryId: z.uuid() }))
  .action(async ({ parsedInput, ctx }) => {
    try {
      const booking = await claimWaitlistSlot(
        parsedInput.waitlistEntryId,
        ctx.customer.id,
        {
          customerUser: {
            id: ctx.user.id,
            name: ctx.user.name,
            email: ctx.user.email,
            emailVerified: ctx.user.emailVerified,
          },
        },
      );
      return { booking, upload: createBookingUploadToken(booking.id) };
    } catch (error) {
      if (error instanceof Error) throw new ActionError(error.message);
      throw error;
    }
  });
