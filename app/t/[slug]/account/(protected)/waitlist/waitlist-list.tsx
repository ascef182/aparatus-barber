"use client";

import { useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/app/_components/ui/button";
import { claimWaitlistSlotAction } from "@/app/_actions/claim-waitlist-slot";
import { cancelWaitlistEntryAction } from "@/app/_actions/cancel-waitlist-entry";

type Entry = {
  id: string;
  serviceName: string;
  status: "ACTIVE" | "NOTIFIED" | "CLAIMED" | "EXPIRED" | "CANCELLED";
  notifyExpiresAt: string | null;
};

export function WaitlistList({
  entries,
  locale,
  timezone,
}: {
  entries: Entry[];
  locale: string;
  timezone: string;
}) {
  const t = useTranslations("account.waitlist");
  const router = useRouter();
  const timeFormatter = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short", timeZone: timezone });

  const claim = useAction(claimWaitlistSlotAction, {
    onSuccess: () => {
      toast.success(t("claimed"));
      router.refresh();
    },
    onError: ({ error }) => toast.error(error.serverError ?? t("claimError")),
  });
  const cancel = useAction(cancelWaitlistEntryAction, {
    onSuccess: () => {
      toast.success(t("cancelled"));
      router.refresh();
    },
    onError: ({ error }) => toast.error(error.serverError ?? t("cancelError")),
  });

  if (!entries.length) {
    return <p className="text-sm text-muted-foreground">{t("empty")}</p>;
  }

  return (
    <div className="grid gap-3">
      {entries.map((entry) => (
        <article key={entry.id} className="flex items-center justify-between gap-3 rounded-xl border bg-card p-4">
          <div className="min-w-0">
            <p className="font-medium">{entry.serviceName}</p>
            {entry.status === "NOTIFIED" ? (
              <>
                <p className="text-sm font-medium text-primary">{t("notifiedTitle")}</p>
                {entry.notifyExpiresAt && (
                  <p className="text-sm text-muted-foreground">
                    {t("notifiedBody", { time: timeFormatter.format(new Date(entry.notifyExpiresAt)) })}
                  </p>
                )}
              </>
            ) : (
              <p className="text-sm text-muted-foreground">{t("waitingFor", { service: entry.serviceName })}</p>
            )}
          </div>
          <div className="flex shrink-0 gap-2">
            {entry.status === "NOTIFIED" && (
              <Button
                size="sm"
                disabled={claim.isPending}
                onClick={() => claim.execute({ waitlistEntryId: entry.id })}
              >
                {claim.isPending ? t("claiming") : t("claim")}
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              disabled={cancel.isPending}
              onClick={() => cancel.execute({ waitlistEntryId: entry.id })}
            >
              {cancel.isPending ? t("cancelling") : t("cancel")}
            </Button>
          </div>
        </article>
      ))}
    </div>
  );
}
