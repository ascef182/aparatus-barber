"use client";
import { useAction } from "next-safe-action/hooks";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { createSubscriptionCheckout } from "@/app/_actions/create-subscription-checkout";
import { createConnectOnboarding } from "@/app/_actions/create-connect-onboarding";
import { createBillingPortal } from "@/app/_actions/create-billing-portal";
import { cancelSubscription, resumeSubscription } from "@/app/_actions/cancel-subscription";
import { useRouter } from "next/navigation";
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
import { getVisitorId } from "@/lib/fingerprint-client";
import type { SubscriptionPlan } from "@/generated/prisma/client";
import { PLAN_DISPLAY_NAMES, SELLABLE_PLANS, type SellablePlan } from "@/lib/billing/plan-limits";

export function BillingControls({
  hasSubscription,
  cancelAtPeriodEnd,
  accessUntil,
  hasConnect,
  chargesEnabled,
  intendedPlan,
}: {
  hasSubscription: boolean;
  cancelAtPeriodEnd: boolean;
  accessUntil: string | null;
  hasConnect: boolean;
  chargesEnabled: boolean;
  intendedPlan?: SubscriptionPlan | null;
}) {
  const t = useTranslations("dashboard.billing");
  // Sem onError, uma action bloqueada (trial vencido, 2FA vencido, erro do
  // Stripe...) falha em silêncio total: result.data fica undefined e nada
  // acontece na tela, sem toast nem log — foi assim que "conectar Stripe"
  // parou de funcionar sem nenhuma mensagem visível.
  const onActionError = ({ error }: { error: { serverError?: string } }) =>
    toast.error(error.serverError ?? t("genericError"));
  const checkout = useAction(createSubscriptionCheckout, { onError: onActionError });
  const connect = useAction(createConnectOnboarding, { onError: onActionError });
  const portal = useAction(createBillingPortal, { onError: onActionError });
  const router = useRouter();
  // O estado cancelAtPeriodEnd só muda quando o webhook do Stripe chega;
  // refresh imediato pode ainda mostrar o valor antigo, então o toast é a
  // confirmação e a página reflete o estado assim que o webhook gravar.
  const cancel = useAction(cancelSubscription, {
    onError: onActionError,
    onSuccess: () => {
      toast.success(t("cancelRequestedToast"));
      router.refresh();
    },
  });
  const resume = useAction(resumeSubscription, {
    onError: onActionError,
    onSuccess: () => {
      toast.success(t("resumedToast"));
      router.refresh();
    },
  });
  async function subscribe(plan: SellablePlan) { const visitorId = await getVisitorId(); const result = await checkout.executeAsync({ plan, visitorId: visitorId ?? undefined }); if (result.data?.url) window.location.assign(result.data.url); }
  async function openPortal() { const result = await portal.executeAsync(); if (result.data?.url) window.location.assign(result.data.url); }
  async function onboard() { const result = await connect.executeAsync(); if (result.data?.url) window.location.assign(result.data.url); }
  return <div className="grid gap-4"><section className="rounded-lg border bg-background p-5"><h2 className="font-semibold">{t("saasSubscription")}</h2>{hasSubscription ? <div className="mt-3 grid gap-4"><div><button className="rounded-md border px-3 py-2" onClick={openPortal} disabled={portal.isPending}>{t("manageSubscription")}</button></div>{cancelAtPeriodEnd ? <div role="status" className="flex flex-wrap items-center gap-3 rounded-md border border-amber-600 p-3"><p className="text-sm font-medium"><span aria-hidden="true">⚠ </span>{accessUntil ? t("cancelScheduled", { date: accessUntil }) : t("cancelScheduledNoDate")}</p><button className="rounded-md border px-3 py-2" onClick={() => resume.execute()} disabled={resume.isPending}>{t("resumeSubscription")}</button></div> : <div><p className="mb-2 text-sm text-muted-foreground">{t("cancelHint")}</p><AlertDialog><AlertDialogTrigger asChild><button className="rounded-md border px-3 py-2 text-destructive" disabled={cancel.isPending}>{t("cancelSubscription")}</button></AlertDialogTrigger><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>{t("cancelDialogTitle")}</AlertDialogTitle><AlertDialogDescription>{accessUntil ? t("cancelDialogBody", { date: accessUntil }) : t("cancelDialogBodyNoDate")}</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>{t("cancelBack")}</AlertDialogCancel><AlertDialogAction onClick={() => cancel.execute()}>{t("cancelConfirm")}</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog></div>}</div> : <div className="mt-3 flex flex-wrap gap-2">{SELLABLE_PLANS.map((plan) => <button className={`rounded-md px-3 py-2 ${plan === intendedPlan ? "bg-primary text-primary-foreground ring-2 ring-primary ring-offset-2 ring-offset-background" : "border"}`} key={plan} onClick={() => subscribe(plan)} disabled={checkout.isPending}>{plan === intendedPlan ? t("subscribeToChosen", { plan: PLAN_DISPLAY_NAMES[plan] }) : t("subscribeTo", { plan: PLAN_DISPLAY_NAMES[plan] })}</button>)}</div>}</section><section className="rounded-lg border bg-background p-5"><h2 className="font-semibold">{t("customerPayments")}</h2><p className="mt-1 text-sm text-muted-foreground">{t("customerPaymentsDesc")}</p>{hasConnect && <p className={`mt-2 text-sm ${chargesEnabled ? "text-green-600" : "text-amber-600"}`}>{chargesEnabled ? t("connectActive") : t("connectPending")}</p>}<button className="mt-3 rounded-md border px-3 py-2" onClick={onboard} disabled={connect.isPending}>{hasConnect ? t("continueOnboarding") : t("connectStripe")}</button></section></div>;
}
