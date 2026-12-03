"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { authClient } from "@/lib/auth-client";
import { Button } from "@/app/_components/ui/button";

/**
 * Encerra a sessão atual e recarrega /sign-in, que sem sessão volta a mostrar o
 * formulário de login. Sem isso, quem está logado numa conta sem negócio (ou
 * com a conta errada) fica preso num cartão sem saída.
 */
export function SwitchAccountButton() {
  const t = useTranslations("signIn");
  const [isPending, setIsPending] = useState(false);

  async function onClick() {
    setIsPending(true);
    try {
      await authClient.signOut();
    } finally {
      window.location.assign("/sign-in");
    }
  }

  return (
    <Button variant="outline" onClick={onClick} disabled={isPending}>
      {isPending ? t("switchingAccount") : t("switchAccount")}
    </Button>
  );
}
