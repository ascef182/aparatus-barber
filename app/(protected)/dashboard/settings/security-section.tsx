"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";
import { authClient } from "@/lib/auth-client";
import { logMfaChange } from "@/app/_actions/log-mfa-change";
import { setPasswordAction } from "@/app/_actions/set-password";
import { Button } from "@/app/_components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/app/_components/ui/card";
import { Input } from "@/app/_components/ui/input";
import { PasswordInput } from "@/app/_components/ui/password-input";
import { TotpQr } from "./totp-qr";

function extractSecret(totpURI: string): string {
  try {
    return new URL(totpURI).searchParams.get("secret") ?? totpURI;
  } catch {
    return totpURI;
  }
}

/**
 * Autoenrollment de MFA (TOTP). Mostra o QR code (gerado no navegador, ver
 * totp-qr.tsx) para escanear no app autenticador e, como alternativa para
 * quem não consegue escanear, o segredo para digitar à mão (todo app
 * relevante, Google/Microsoft/Authy..., suporta os dois). Enforcement é hoje só um banner (ver dashboard/layout.tsx) — um
 * redirect obrigatório sem esse fluxo já validado em produção arriscaria
 * trancar owners fora do próprio dashboard.
 *
 * Senha é sempre pedida aqui, mas o campo é opcional: contas criadas via
 * Google (socialProviders.google em lib/auth.ts) não têm credential
 * account, então não têm senha pra digitar. lib/auth.ts habilita
 * allowPasswordless no plugin two-factor, que só exige senha quando a
 * conta realmente tem uma pra validar — é o próprio servidor quem decide,
 * não o cliente. Antes disso tentávamos adivinhar aqui via
 * authClient.listAccounts() + checar providerId === "credential", mas
 * esse nome de provider não bate nesta versão do Better Auth: a detecção
 * errava pra contas COM senha, pulava o campo, e batia direto no erro de
 * senha incorreta sem nunca mostrar onde digitá-la.
 */
export function SecuritySection({
  twoFactorEnabled,
  hasPassword,
}: {
  twoFactorEnabled: boolean;
  hasPassword: boolean;
}) {
  const t = useTranslations("dashboard.settings");
  const [step, setStep] = useState<"idle" | "password" | "verify">("idle");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [secret, setSecret] = useState<string | null>(null);
  const [totpUri, setTotpUri] = useState<string | null>(null);
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [enabled, setEnabled] = useState(twoFactorEnabled);
  const [isPending, setIsPending] = useState(false);
  const [passwordSet, setPasswordSet] = useState(hasPassword);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const setPasswordActionState = useAction(setPasswordAction, {
    onSuccess: () => {
      setPasswordSet(true);
      setNewPassword("");
      setConfirmPassword("");
      toast.success(t("passwordSet"));
    },
    onError: ({ error }) => toast.error(error.serverError ?? t("passwordSetError")),
  });

  function submitSetPassword(event: React.FormEvent) {
    event.preventDefault();
    if (newPassword !== confirmPassword) {
      toast.error(t("passwordMismatch"));
      return;
    }
    setPasswordActionState.execute({ newPassword });
  }

  async function startEnable(event: React.FormEvent) {
    event.preventDefault();
    setIsPending(true);
    const result = await authClient.twoFactor.enable(
      password ? { password } : {},
    );
    setIsPending(false);
    if (result.error) {
      toast.error(result.error.message ?? t("wrongPassword"));
      return;
    }
    if (result.data.method !== "totp") {
      toast.error(t("wrongPassword"));
      return;
    }
    setSecret(extractSecret(result.data.totpURI));
    setTotpUri(result.data.totpURI);
    setBackupCodes(result.data.backupCodes);
    setStep("verify");
  }

  async function confirmVerify(event: React.FormEvent) {
    event.preventDefault();
    setIsPending(true);
    const result = await authClient.twoFactor.verifyTotp({ code });
    setIsPending(false);
    if (result.error) {
      toast.error(t("invalidCode"));
      return;
    }
    setEnabled(true);
    setStep("idle");
    toast.success(t("twoFactorEnabled"));
    void logMfaChange({ enabled: true }).catch(() => {});
  }

  async function disable() {
    // window.prompt retorna null só no Cancelar — string vazia (OK sem
    // digitar nada) é uma escolha válida pra quem não tem senha (conta
    // Google), então só null aborta o fluxo.
    const pwd = window.prompt(t("disablePrompt"));
    if (pwd === null) return;
    const result = await authClient.twoFactor.disable(pwd ? { password: pwd } : {});
    if (result.error) {
      toast.error(result.error.message ?? t("wrongPassword"));
      return;
    }
    setEnabled(false);
    toast.success(t("twoFactorDisabled"));
    void logMfaChange({ enabled: false }).catch(() => {});
  }

  return (
    <div className="flex max-w-md flex-col gap-6">
      {!passwordSet && (
        <Card>
          <CardHeader>
            <CardTitle>{t("setPasswordTitle")}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <p className="text-sm text-muted-foreground">{t("setPasswordHint")}</p>
            <form className="flex flex-col gap-3" onSubmit={submitSetPassword}>
              <PasswordInput
                label={t("newPassword")}
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                autoComplete="new-password"
                minLength={8}
                required
              />
              <PasswordInput
                label={t("confirmPassword")}
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                autoComplete="new-password"
                minLength={8}
                required
              />
              <Button type="submit" disabled={setPasswordActionState.isPending}>
                {setPasswordActionState.isPending ? "..." : t("setPasswordCta")}
              </Button>
            </form>
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader>
          <CardTitle>{t("securityTitle")}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <p className="text-sm text-muted-foreground">
            {t("twoFactorLabel")}{" "}
            <span className={enabled ? "text-green-600" : "text-amber-600"}>
              {enabled ? t("twoFactorActive") : t("twoFactorInactive")}
            </span>
          </p>

          {enabled && (
            <Button variant="outline" onClick={disable}>
              {t("disable2fa")}
            </Button>
          )}

          {!enabled && step === "idle" && (
            <Button onClick={() => setStep("password")} disabled={isPending}>
              {isPending ? "..." : t("enable2fa")}
            </Button>
          )}

          {!enabled && step === "password" && (
            <form className="flex flex-col gap-2" onSubmit={startEnable}>
              <Input
                type="password"
                placeholder={t("yourPassword")}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
              <p className="text-xs text-muted-foreground">{t("passwordOptionalHint")}</p>
              <Button type="submit" disabled={isPending}>
                {isPending ? "..." : t("continueLabel")}
              </Button>
            </form>
          )}

          {!enabled && step === "verify" && secret && (
            <form className="flex flex-col gap-3" onSubmit={confirmVerify}>
              {totpUri && (
                <div className="flex flex-col gap-2">
                  <p className="text-sm">{t("scanQr")}</p>
                  <TotpQr uri={totpUri} label={t("qrAlt")} />
                </div>
              )}
              <div className="rounded-md border bg-muted/40 p-3 text-xs">
                <p className="mb-1 text-muted-foreground">
                  {t("addManually")}
                </p>
                <p className="font-mono break-all">{secret}</p>
              </div>
              {backupCodes && (
                <div className="rounded-md border bg-muted/40 p-3 text-xs">
                  <p className="mb-1 text-muted-foreground">
                    {t("backupCodesHint")}
                  </p>
                  <p className="font-mono break-all">{backupCodes.join(" · ")}</p>
                </div>
              )}
              <Input
                placeholder={t("sixDigitCode")}
                value={code}
                onChange={(event) => setCode(event.target.value)}
                maxLength={6}
                required
              />
              <Button type="submit" disabled={isPending}>
                {isPending ? "..." : t("confirm")}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
