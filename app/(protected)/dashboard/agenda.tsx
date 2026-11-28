"use client";

import { useMemo, useState } from "react";
import { useAction } from "next-safe-action/hooks";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronLeft, ChevronRight, CircleDollarSign, HandCoins, Undo2, UserRoundX } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { completeBooking, markBookingNoShow, recordOnSitePayment } from "@/app/_actions/dashboard-operations";
import { getAgendaBookings } from "@/app/_actions/get-agenda-bookings";
import { settleLateCancelledDeposit } from "@/app/_actions/settle-deposit";
import { hasPermission } from "@/lib/auth/permissions";
import { POLL_INTERVAL_MS } from "@/lib/realtime";
import { Button } from "@/app/_components/ui/button";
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
import { NewBookingSheet } from "./agenda/new-booking-sheet";
import { BookingChangeActions } from "./agenda/booking-change-actions";

type Item = { id: string; startAt: string; customer: string; service: string; staff: string; status: string; priceInCents: number; discountInCents: number; paymentReceivedInCents: number; referencePhotoUrls: string[]; depositNotice: "refund_pending" | "retained_decision" | null; hasOnlinePayment: boolean; paymentMode: string };
function localDay(value: Date | string, timezone: string) { return new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date(value)); }

function BookingActions({ booking, role }: { booking: Item; role: string }) {
  const t = useTranslations("dashboard.agenda"); const canOperate = ["owner", "manager", "professional", "receptionist"].includes(role) && !["COMPLETED", "CANCELLED", "NO_SHOW", "PENDING_PAYMENT"].includes(booking.status);
  const complete = useAction(completeBooking, { onSuccess: () => toast.success(t("completed")), onError: ({ error }) => toast.error(error.serverError ?? t("operationError")) });
  const noShow = useAction(markBookingNoShow, { onSuccess: () => toast.success(t("noShowMarked")), onError: ({ error }) => toast.error(error.serverError ?? t("operationError")) });
  const pay = useAction(recordOnSitePayment, { onSuccess: () => toast.success(t("paymentRecorded")), onError: ({ error }) => toast.error(error.serverError ?? t("operationError")) });
  if (!canOperate) return null; const outstanding = booking.priceInCents - booking.discountInCents - booking.paymentReceivedInCents;
  return <div className="mt-3 flex flex-wrap gap-1.5 border-t border-border/70 pt-2"><button type="button" onClick={() => complete.execute({ bookingId: booking.id })} disabled={complete.isPending} className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-[11px] font-medium text-primary hover:bg-primary/10"><Check className="size-3" />{t("complete")}</button>{outstanding > 0 && <button type="button" onClick={() => pay.execute({ bookingId: booking.id })} disabled={pay.isPending} className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-[11px] font-medium text-muted-foreground hover:bg-muted"><CircleDollarSign className="size-3" />{t("recordPayment")}</button>}<button type="button" onClick={() => noShow.execute({ bookingId: booking.id })} disabled={noShow.isPending} className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-[11px] font-medium text-muted-foreground hover:bg-muted"><UserRoundX className="size-3" />{t("noShow")}</button></div>;
}

/**
 * Selos de sinal (derivados no servidor) + decisão do sinal retido. Só
 * aparece para quem tem booking:refund (owner/manager); é conveniência de UI,
 * o servidor reforça a permissão e recalcula o valor (nada de valor aqui).
 */
function DepositNotice({ booking, role }: { booking: Item; role: string }) {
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

function ReferencePhotoThumbs({ urls }: { urls: string[] }) {
  const t = useTranslations("dashboard.agenda");
  if (!urls.length) return null;
  return (
    <div className="mt-1.5 flex gap-1" title={t("referencePhotosTooltip")}>
      {urls.map((url) => (
        // eslint-disable-next-line @next/next/no-img-element -- miniatura de anexo do Cloudinary, sem next/image por simplicidade (mesmo padrão de outras imagens de tenant neste arquivo)
        <img key={url} src={url} alt="" className="size-8 rounded object-cover" />
      ))}
    </div>
  );
}

type ServiceOption = { id: string; name: string; durationMinutes: number; priceInCents: number; currency: string };
type StaffOption = { id: string; displayName: string; serviceIds: string[] };

export function Agenda({ bookings: initialBookings, timezone, locale, nowISO, role, services, staff }: { bookings: Item[]; timezone: string; locale: string; nowISO: string; role: string; currency: string; services: ServiceOption[]; staff: StaffOption[] }) {
  const t = useTranslations("dashboard.agenda"); const [offset, setOffset] = useState(0); const now = useMemo(() => new Date(nowISO).getTime(), [nowISO]); const days = useMemo(() => Array.from({ length: 7 }, (_, i) => new Date(now + (offset * 7 + i) * 86400000)), [now, offset]); const formatter = new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short", timeZone: timezone });
  const canCreateWalkIn = ["owner", "manager", "receptionist"].includes(role);

  // Padding de 1 dia pra fora da janela visível: agenda/page.tsx (SSR)
  // busca com o mesmo padding, então a janela do primeiro render (offset=0)
  // bate exatamente com a do polling — sem isso, um booking perto da borda
  // do fuso do tenant podia cair no dia certo em localDay() mas ficar fora
  // do range buscado.
  const fromISO = useMemo(() => new Date(days[0]!.getTime() - 86400000).toISOString(), [days]);
  const toISO = useMemo(() => new Date(days[6]!.getTime() + 86400000).toISOString(), [days]);
  const { data: bookings = [] } = useQuery({
    queryKey: ["dashboard-agenda", fromISO, toISO],
    queryFn: async () => {
      const result = await getAgendaBookings({ fromISO, toISO });
      if (!result?.data) throw new Error("failed to load agenda");
      return result.data;
    },
    initialData: offset === 0 ? initialBookings : undefined,
    refetchInterval: POLL_INTERVAL_MS.agenda,
  });
  return <section className="p-5 md:p-8"><header className="mb-7 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between"><div><p className="text-sm font-medium text-primary">{t("operation")}</p><h1 className="mt-1 text-3xl font-semibold tracking-tight">{t("title")}</h1></div><div className="flex gap-2"><Button variant="outline" size="sm" aria-label={t("previous")} onClick={() => setOffset((value) => value - 1)}><ChevronLeft className="size-4" /></Button><Button variant="outline" size="sm" onClick={() => setOffset(0)}>{t("today")}</Button><Button variant="outline" size="sm" aria-label={t("next")} onClick={() => setOffset((value) => value + 1)}><ChevronRight className="size-4" /></Button>{canCreateWalkIn && <NewBookingSheet services={services} staff={staff} />}</div></header><div className="grid gap-3 lg:grid-cols-7">{days.map((day) => { const dayBookings = bookings.filter((item) => localDay(item.startAt, timezone) === localDay(day, timezone)); return <div className="min-h-56 rounded-xl border bg-card" key={localDay(day, timezone)}><h2 className="border-b px-3 py-3 text-sm font-semibold capitalize">{formatter.format(day)}<span className="ml-2 text-xs font-normal text-muted-foreground">{dayBookings.length}</span></h2><div className="grid gap-2 p-2">{dayBookings.map((item) => <article className="rounded-lg bg-muted/60 p-2.5 text-xs" key={item.id}><div className="flex items-start justify-between gap-2"><b>{new Intl.DateTimeFormat(locale, { timeStyle: "short", timeZone: timezone }).format(new Date(item.startAt))}</b><span className="rounded bg-background px-1.5 py-0.5 text-[10px] text-muted-foreground">{item.status}</span></div><p className="mt-1 font-medium">{item.service}</p><p className="mt-0.5 text-muted-foreground">{item.customer} · {item.staff}</p><ReferencePhotoThumbs urls={item.referencePhotoUrls} /><DepositNotice booking={item} role={role} /><BookingActions booking={item} role={role} /><BookingChangeActions booking={item} role={role} nowISO={nowISO} /></article>)}{!dayBookings.length && <p className="px-2 py-5 text-xs text-muted-foreground">{t("noAppointments")}</p>}</div></div>; })}</div></section>;
}
