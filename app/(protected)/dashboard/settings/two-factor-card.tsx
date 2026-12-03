"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Copy, Download, ShieldCheck } from "lucide-react";
import { authClient } from "@/lib/auth-client";
import { logMfaChange } from "@/app/_actions/log-mfa-change";
import { backupCodesToText, groupSecret, normalizeOtpInput } from "@/lib/totp-format";
import { Button } from "@/app/_components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/app/_components/ui/card";
import { Input } from "@/app/_components/ui/input";
import { TotpQr } from "./totp-qr";

type Step = "idle" | "password" | "scan" | "backup";
type PasswordAction = "disable" | "regenerate";

const OTP_LENGTH = 6;
const BACKUP_FILE_NAME = "bladiq-codigos-de-backup.txt";

function extractSecret(totpURI: string): string {
  try {
    return new URL(totpURI).searchParams.get("secret") ?? totpURI;
  } catch {
    return totpURI;
  }
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function downloadTextFile(fileName: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: "text/plain;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * Ativação do 2FA (TOTP) no padrão que Google, GitHub e Microsoft usam:
 *  1. escanear o QR (ou digitar o segredo em blocos de 4, com botão de copiar);
 *  2. confirmar com um código de 6 dígitos do app (só números, preenchimento
 *     automático do código por SMS/app no celular);
 *  3. SÓ DEPOIS de confirmar, receber os códigos de backup, que podem ser
 *     copiados ou baixados, e só concluir marcando que foram guardados.
 * Desativar e gerar novos códigos pedem a senha num campo próprio (nada de
 * window.prompt, que mostraria a senha em texto claro).
 *
 * Contas criadas via Google não têm senha: o campo é opcional e é o servidor
 * (allowPasswordless em lib/auth.ts) quem decide se a senha é exigida.
 */
export function TwoFactorCard({ twoFactorEnabled }: { twoFactorEnabled: boolean }) {
  const t = useTranslations("dashboard.settings");
  const [step, setStep] = useState<Step>("idle");
  const [enabled, setEnabled] = useState(twoFactorEnabled);
  const [isPending, setIsPending] = useState(false);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [totpUri, setTotpUri] = useState<string | null>(null);
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [savedConfirmed, setSavedConfirmed] = useState(false);
  const [passwordAction, setPasswordAction] = useState<PasswordAction | null>(null);
  const [actionPassword, setActionPassword] = useState("");

  const secret = totpUri ? extractSecret(totpUri) : null;

  function resetSetup() {
    setStep("idle");
    setPassword("");
    setCode("");
    setTotpUri(null);
    setBackupCodes([]);
    setSavedConfirmed(false);
  }

  async function startEnable(event: React.FormEvent) {
    event.preventDefault();
    setIsPending(true);
    const result = await authClient.twoFactor.enable(password ? { password } : {});
    setIsPending(false);
    if (result.error) {
      toast.error(result.error.message ?? t("wrongPassword"));
      return;
    }
    if (result.data.method !== "totp") {
      toast.error(t("wrongPassword"));
      return;
    }
    // Os códigos de backup já existem, mas só são mostrados depois que o
    // código de 6 dígitos for confirmado.
    setTotpUri(result.data.totpURI);
    setBackupCodes(result.data.backupCodes);
    setStep("scan");
  }

  async function confirmCode(event: React.FormEvent) {
    event.preventDefault();
    setIsPending(true);
    const result = await authClient.twoFactor.verifyTotp({ code });
    setIsPending(false);
    if (result.error) {
      toast.error(t("invalidCode"));
      return;
    }
    setEnabled(true);
    setTotpUri(null);
    setCode("");
    setStep("backup");
    toast.success(t("twoFactorEnabled"));
    void logMfaChange({ enabled: true }).catch(() => {});
  }

  async function submitPasswordAction(event: React.FormEvent) {
    event.preventDefault();
    if (!passwordAction) return;
    setIsPending(true);
    const credentials = actionPassword ? { password: actionPassword } : {};
    if (passwordAction === "disable") {
      const result = await authClient.twoFactor.disable(credentials);
      setIsPending(false);
      if (result.error) {
        toast.error(result.error.message ?? t("wrongPassword"));
        return;
      }
      setEnabled(false);
      toast.success(t("twoFactorDisabled"));
      void logMfaChange({ enabled: false }).catch(() => {});
    } else {
      const result = await authClient.twoFactor.generateBackupCodes(credentials as { password: string });
      setIsPending(false);
      if (result.error) {
        toast.error(result.error.message ?? t("wrongPassword"));
        return;
      }
      setBackupCodes(result.data.backupCodes);
      setSavedConfirmed(false);
      setStep("backup");
    }
    setPasswordAction(null);
    setActionPassword("");
  }

  async function copyBackupCodes() {
    const copied = await copyToClipboard(backupCodes.join("\n"));
    toast[copied ? "success" : "error"](copied ? t("copied") : t("copyError"));
  }

  async function copySecret() {
    if (!secret) return;
    const copied = await copyToClipboard(secret);
    toast[copied ? "success" : "error"](copied ? t("copied") : t("copyError"));
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("securityTitle")}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <p className="text-muted-foreground flex items-center gap-2 text-sm">
          {enabled && <ShieldCheck className="size-4 text-green-600" aria-hidden="true" />}
          <span>
            {t("twoFactorLabel")}{" "}
            <span className={enabled ? "text-green-600" : "text-amber-600"}>
              {enabled ? t("twoFactorActive") : t("twoFactorInactive")}
            </span>
          </span>
        </p>

        {enabled && step === "idle" && !passwordAction && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setPasswordAction("regenerate")}>
              {t("regenerateCodes")}
            </Button>
            <Button variant="outline" onClick={() => setPasswordAction("disable")}>
              {t("disable2fa")}
            </Button>
          </div>
        )}

        {passwordAction && (
          <form className="flex flex-col gap-2" onSubmit={submitPasswordAction}>
            <p className="text-sm font-medium">
              {passwordAction === "disable" ? t("disableTitle") : t("regenerateTitle")}
            </p>
            <Input
              type="password"
              autoComplete="current-password"
              aria-label={t("yourPassword")}
              placeholder={t("yourPassword")}
              value={actionPassword}
              onChange={(event) => setActionPassword(event.target.value)}
            />
            <p className="text-muted-foreground text-xs">{t("passwordOptionalHint")}</p>
            <div className="flex gap-2">
              <Button type="submit" variant={passwordAction === "disable" ? "destructive" : "default"} disabled={isPending}>
                {isPending ? "..." : t("confirm")}
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setPasswordAction(null);
                  setActionPassword("");
                }}
              >
                {t("cancel")}
              </Button>
            </div>
          </form>
        )}

        {!enabled && step === "idle" && (
          <Button onClick={() => setStep("password")}>{t("enable2fa")}</Button>
        )}

        {!enabled && step === "password" && (
          <form className="flex flex-col gap-2" onSubmit={startEnable}>
            <Input
              type="password"
              autoComplete="current-password"
              aria-label={t("yourPassword")}
              placeholder={t("yourPassword")}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            <p className="text-muted-foreground text-xs">{t("passwordOptionalHint")}</p>
            <div className="flex gap-2">
              <Button type="submit" disabled={isPending}>
                {isPending ? "..." : t("continueLabel")}
              </Button>
              <Button type="button" variant="ghost" onClick={resetSetup}>
                {t("cancel")}
              </Button>
            </div>
          </form>
        )}

        {step === "scan" && totpUri && secret && (
          <form className="flex flex-col gap-4" onSubmit={confirmCode}>
            <div className="flex flex-col gap-2">
              <p className="text-sm font-medium">{t("step1Title")}</p>
              <p className="text-muted-foreground text-sm">{t("scanQr")}</p>
              <TotpQr uri={totpUri} label={t("qrAlt")} />
            </div>

            <div className="bg-muted/40 flex flex-col gap-2 rounded-md border p-3">
              <p className="text-muted-foreground text-xs">{t("addManually")}</p>
              <div className="flex items-center justify-between gap-2">
                <code data-testid="totp-secret" className="font-mono text-sm tracking-wider break-all">
                  {groupSecret(secret)}
                </code>
                <Button type="button" variant="outline" size="sm" onClick={copySecret} aria-label={t("copySecret")}>
                  <Copy className="size-4" aria-hidden="true" />
                </Button>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <p className="text-sm font-medium">{t("step2Title")}</p>
              <Input
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                placeholder={t("sixDigitCode")}
                aria-label={t("sixDigitCode")}
                className="font-mono tracking-[0.4em]"
                value={code}
                onChange={(event) => setCode(normalizeOtpInput(event.target.value))}
                required
              />
            </div>

            <div className="flex gap-2">
              <Button type="submit" disabled={isPending || code.length !== OTP_LENGTH}>
                {isPending ? "..." : t("confirm")}
              </Button>
              <Button type="button" variant="ghost" onClick={resetSetup}>
                {t("cancel")}
              </Button>
            </div>
          </form>
        )}

        {step === "backup" && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1">
              <p className="text-sm font-medium">{t("backupTitle")}</p>
              <p className="text-muted-foreground text-sm">{t("backupCodesHint")}</p>
            </div>
            <ul
              data-testid="backup-codes"
              className="bg-muted/40 grid grid-cols-2 gap-x-6 gap-y-2 rounded-md border p-3 font-mono text-sm"
            >
              {backupCodes.map((backupCode) => (
                <li key={backupCode}>{backupCode}</li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" onClick={copyBackupCodes}>
                <Copy className="size-4" aria-hidden="true" />
                {t("copyCodes")}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => downloadTextFile(BACKUP_FILE_NAME, backupCodesToText(backupCodes, new Date()))}
              >
                <Download className="size-4" aria-hidden="true" />
                {t("downloadCodes")}
              </Button>
            </div>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 size-4"
                checked={savedConfirmed}
                onChange={(event) => setSavedConfirmed(event.target.checked)}
              />
              <span>{t("savedCodesConfirm")}</span>
            </label>
            <Button type="button" disabled={!savedConfirmed} onClick={resetSetup}>
              {t("finish")}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
