"use server";

import { ActionError, customerBookingActionClient } from "@/lib/safe-action";
import { createBooking } from "@/lib/services/booking-service";
import { createBookingUploadToken } from "@/lib/booking-upload-token";
import { z } from "zod";

/** Reserva feita por um cliente logado na área de conta — identidade vem
 * da sessão (ctx.customer, já resolvido pelo customerBookingActionClient), o
 * cliente nunca informa nome/e-mail de novo. */
export const createCustomerBooking = customerBookingActionClient
  .inputSchema(
    z.object({
      serviceId: z.uuid(),
      staffId: z.uuid(),
      startAt: z.coerce.date(),
      couponCode: z.string().trim().min(1).max(32).optional(),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    try {
      const booking = await createBooking({
        ...parsedInput,
        customerUser: {
          id: ctx.user.id,
          name: ctx.user.name,
          email: ctx.user.email,
          emailVerified: ctx.user.emailVerified,
        },
        source: "WEB",
      });
      return { booking, upload: createBookingUploadToken(booking.id) };
    } catch (error) {
      if (error instanceof Error) throw new ActionError(error.message);
      throw error;
    }
  });
