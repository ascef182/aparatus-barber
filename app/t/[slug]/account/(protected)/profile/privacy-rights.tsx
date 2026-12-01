"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/app/_components/ui/button";

/**
 * Direitos do titular (LGPD, Art. 18): baixar uma cópia dos dados (acesso e
 * portabilidade) e pedir a eliminação. Usa as rotas /api/gdpr/*, que já
 * existiam mas não tinham tela, só uma instrução de fazer POST na API.
 * Apagar é irreversível: pede uma segunda confirmação aqui e a rota exige
 * `confirm: true` e Origin do mesmo site.
 */
export function PrivacyRights() {
  const t = useTranslations("account.profile");
  const [pending, setPending] = useState<"export" | "erase" | null>(null);
  const [confirming, setConfirming] = useState(false);

  async function exportData() {
    setPending("export");
    try {
      const response = await fetch("/api/gdpr/export");
      if (!response.ok) throw new Error(String(response.status));
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = "bladiq-meus-dados.json";
      link.click();
      URL.revokeObjectURL(url);
    } catch {
      toast.error(t("exportError"));
    } finally {
      setPending(null);
    }
  }

  async function eraseData() {
    setPending("erase");
    const response = await fetch("/api/gdpr/erase", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ confirm: true }),
    });
    if (!response.ok) {
      toast.error(response.status === 429 ? t("eraseTooMany") : t("eraseError"));
      setPending(null);
      return;
    }
    toast.success(t("erased"));
    window.location.assign("/");
  }

  return (
    <section aria-labelledby="privacy-title" className="mt-10 border-t pt-6">
      <h2 id="privacy-title" className="text-base font-semibold">{t("privacyTitle")}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{t("privacyHint")}</p>
      <div className="mt-4 flex flex-wrap gap-3">
        <Button type="button" variant="outline" onClick={exportData} disabled={pending !== null}>
          {pending === "export" ? t("exporting") : t("exportCta")}
        </Button>
        {!confirming && (
          <Button type="button" variant="outline" onClick={() => setConfirming(true)} disabled={pending !== null}>
            {t("eraseCta")}
          </Button>
        )}
      </div>
      {confirming && (
        <div role="alertdialog" aria-labelledby="erase-title" className="mt-4 rounded-xl border border-destructive/40 bg-destructive/5 p-4">
          <h3 id="erase-title" className="text-sm font-semibold">{t("eraseConfirmTitle")}</h3>
          <p className="mt-1 text-sm text-muted-foreground">{t("eraseConfirmBody")}</p>
          <div className="mt-3 flex flex-wrap gap-3">
            <Button type="button" variant="destructive" onClick={eraseData} disabled={pending !== null}>
              {pending === "erase" ? t("erasing") : t("eraseConfirmCta")}
            </Button>
            <Button type="button" variant="outline" onClick={() => setConfirming(false)} disabled={pending !== null}>
              {t("eraseCancel")}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
