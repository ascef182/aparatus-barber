"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { platformAdminActionClient } from "@/lib/safe-action";
import { markReferralConverted } from "@/lib/services/referral-service";

export const markReferralConvertedAction = platformAdminActionClient
  .inputSchema(z.object({ referralId: z.string().min(1) }))
  .action(async ({ parsedInput, ctx }) => {
    await markReferralConverted(parsedInput.referralId, ctx.user.id);
    revalidatePath("/superadmin/referrals");
    return { ok: true };
  });
