"use client";

import { useAction } from "next-safe-action/hooks";
import { useQueryClient } from "@tanstack/react-query";
import { HandCoins, Undo2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { settleLateCancelledDeposit } from "@/app/_actions/settle-deposit";
import { hasPermission } from "@/lib/auth/permissions";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/app/_components/ui/alert-dialog";
import type { AgendaItem } from "./booking-status";

/**
 * Selos de sinal (derivados no servidor) + decisão do sinal retido. Só
 * aparece para quem tem booking:refund (owner/manager); é conveniência de UI,
 * o servidor reforça a permissão e recalcula o valor (nada de valor aqui).
 */
export function DepositNotice({ booking, role }: { booking: AgendaItem; role: string }) {
  const t = useTranslations("dashboard.agenda");
  const tBooking = useTranslations("booking");
  const queryClient = useQueryClient();
  const settle = useAction(settleLateCancelledDeposit, {
    onSuccess: ({ data }) => {
      // Mensagem por resultado: só "refunded" é sucesso de fato agora.
      const outcome = data?.outcome;
      if (outcome === "refunded") toast.success(t("refundOutcome.refunded"));
      else if (outcome === "kept") toast.success(t("depositKept"));
      else if (outcome) toast.info(t(`refundOutcome.${outcome}`));
      void queryClient.invalidateQueries({ queryKey: ["dashboard-agenda"] });
    },
    onError: ({ error }) => toast.error(error.serverError ?? t("operationError")),
  });
  if (!booking.depositNotice || !hasPermission(role, { booking: ["refund"] })) return null;

  const choices = booking.depositNotice === "refund_pending" ? [
    { decision: "refund" as const, label: t("retryRefund"), title: t("retryRefundDialogTitle"), body: t("retryRefundDialogBody"), Icon: Undo2 },
  ] : [
    { decision: "refund" as const, label: t("refundDeposit"), title: t("refundDialogTitle"), body: t("refundDialogBody"), Icon: Undo2 },
    { decision: "keep" as const, label: t("keepDeposit"), title: t("keepDialogTitle"), body: t("keepDialogBody"), Icon: HandCoins },
  ];
  return (
    <div className="mt-2">
      {booking.depositNotice === "refund_pending" ? (
        <p className="inline-flex items-center gap-1 rounded bg-destructive/10 px-1.5 py-0.5 text-[11px] font-medium text-destructive">
          <Undo2 className="size-3" aria-hidden="true" />
          {tBooking("refundPending")}
        </p>
      ) : (
        <p className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-medium text-amber-900 dark:text-amber-200">
          <HandCoins className="size-3" aria-hidden="true" />
          {tBooking("depositRetained")}
        </p>
      )}
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {choices.map(({ decision, label, title, body, Icon }) => (
          <AlertDialog key={decision}>
            <AlertDialogTrigger asChild>
              <button type="button" disabled={settle.isPending} className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-[11px] font-medium text-muted-foreground hover:bg-muted">
                <Icon className="size-3" aria-hidden="true" />
                {label}
              </button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{title}</AlertDialogTitle>
                <AlertDialogDescription>{body}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
                <AlertDialogAction onClick={() => settle.execute({ bookingId: booking.id, decision })}>{label}</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        ))}
      </div>
    </div>
  );
}
