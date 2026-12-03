"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/app/_components/ui/button";
import { Input } from "@/app/_components/ui/input";

/**
 * Plumbing mínima da indicação "Early-Access" (idea #79) — só link +
 * copiar + a frase fixa do pedido informal. Sem lista de indicações, sem
 * status, sem comissão: isso é o programa formal (idea #137), fora de
 * escopo até existir base retida (docs/marketing/plan.md §7).
 */
export function ReferralSection({ url }: { url: string }) {
  const t = useTranslations("dashboard.settings");

  return (
    <div className="grid gap-3">
      <p className="text-muted-foreground text-sm">{t("referralHint")}</p>
      <div className="flex gap-2">
        <Input readOnly value={url} onFocus={(e) => e.currentTarget.select()} />
        <Button
          type="button"
          variant="outline"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(url);
            } catch {
              // Alguns navegadores/apps desktop recusam a Clipboard API —
              // o select() no onFocus do Input acima já deixa o copiar manual
              // (Ctrl/Cmd+C) disponível como fallback.
            }
            toast.success(t("referralCopied"));
          }}
        >
          {t("referralCopy")}
        </Button>
      </div>
    </div>
  );
}
