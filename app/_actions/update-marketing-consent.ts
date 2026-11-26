"use server";

import { customerActionClient } from "@/lib/safe-action";
import { setMarketingConsent } from "@/lib/services/winback-service";
import { z } from "zod";

export const updateMarketingConsentAction = customerActionClient
  .inputSchema(z.object({ consent: z.boolean() }))
  .action(async ({ parsedInput, ctx }) => {
    await setMarketingConsent(ctx.customer.id, ctx.user.id, parsedInput.consent);
    return { ok: true };
  });
