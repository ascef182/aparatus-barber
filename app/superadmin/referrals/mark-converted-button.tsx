"use client";

import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";
import { Button } from "@/app/_components/ui/button";
import { markReferralConvertedAction } from "@/app/_actions/mark-referral-converted";

export function MarkConvertedButton({ referralId }: { referralId: string }) {
  const { execute, isPending } = useAction(markReferralConvertedAction, {
    onError: ({ error }) => toast.error(error.serverError ?? "Erro inesperado."),
  });

  return (
    <Button
      size="sm"
      variant="outline"
      disabled={isPending}
      onClick={() => execute({ referralId })}
    >
      {isPending ? "Marcando…" : "Marcar como convertido"}
    </Button>
  );
}
