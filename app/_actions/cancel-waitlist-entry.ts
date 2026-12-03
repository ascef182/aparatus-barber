"use server";

import { z } from "zod";
import { ActionError, customerActionClient } from "@/lib/safe-action";
import { cancelWaitlistEntry } from "@/lib/services/waitlist-service";

export const cancelWaitlistEntryAction = customerActionClient
  .inputSchema(z.object({ waitlistEntryId: z.uuid() }))
  .action(async ({ parsedInput, ctx }) => {
    try {
      return await cancelWaitlistEntry(parsedInput.waitlistEntryId, ctx.customer.id);
    } catch (error) {
      if (error instanceof Error) throw new ActionError(error.message);
      throw error;
    }
  });
