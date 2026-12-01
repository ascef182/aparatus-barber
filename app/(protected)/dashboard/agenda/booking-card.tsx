"use client";

import { useAction } from "next-safe-action/hooks";
import { Check, CircleDollarSign, UserRoundX } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { completeBooking, markBookingNoShow, recordOnSitePayment } from "@/app/_actions/dashboard-operations";
import { cn } from "@/lib/utils";
import { canOperate, isOperable, STATUS_CHIP, type AgendaItem, type BookingStatus } from "./booking-status";
import { BookingChangeActions } from "./booking-change-actions";
import { DepositNotice } from "./deposit-notice";
import { useAgendaNow } from "./now-context";

const actionBtn =
  "fy-focus inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium whitespace-nowrap transition-colors disabled:opacity-50";

function BookingActions({ booking, role, onChanged }: { booking: AgendaItem; role: string; onChanged: () => void }) {
  const t = useTranslations("dashboard.agenda");
  const done = (message: string) => () => {
    toast.success(message);
    onChanged();
  };
  const fail = ({ error }: { error: { serverError?: string } }) => toast.error(error.serverError ?? t("operationError"));
  const complete = useAction(completeBooking, { onSuccess: done(t("completed")), onError: fail });
  const noShow = useAction(markBookingNoShow, { onSuccess: done(t("noShowMarked")), onError: fail });
  const pay = useAction(recordOnSitePayment, { onSuccess: done(t("paymentRecorded")), onError: fail });

  if (!canOperate(role) || !isOperable(booking.status)) return null;
  const outstanding = booking.priceInCents - booking.discountInCents - booking.paymentReceivedInCents;

  return (
    <div className="mt-3 flex flex-wrap gap-1.5 border-t border-[var(--border)] pt-3">
      <button
        type="button"
        onClick={() => complete.execute({ bookingId: booking.id })}
        disabled={complete.isPending}
        className={cn(actionBtn, "bg-[var(--fy-soft)] text-[var(--fy-text)] hover:brightness-95")}
      >
        <Check className="size-3.5" strokeWidth={2.4} />
        {t("complete")}
      </button>
      {outstanding > 0 && (
        <button
          type="button"
          onClick={() => pay.execute({ bookingId: booking.id })}
          disabled={pay.isPending}
          className={cn(actionBtn, "text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)] hover:bg-muted")}
        >
          <CircleDollarSign className="size-3.5" />
          {t("recordPayment")}
        </button>
      )}
      <button
        type="button"
        onClick={() => noShow.execute({ bookingId: booking.id })}
        disabled={noShow.isPending}
        className={cn(actionBtn, "text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)] hover:bg-muted")}
      >
        <UserRoundX className="size-3.5" />
        {t("noShow")}
      </button>
    </div>
  );
}

function ReferencePhotoThumbs({ urls }: { urls: string[] }) {
  const t = useTranslations("dashboard.agenda");
  if (!urls.length) return null;
  return (
    <div className="mt-2 flex gap-1" title={t("referencePhotosTooltip")}>
      {urls.map((url) => (
        // eslint-disable-next-line @next/next/no-img-element -- miniatura de anexo do Cloudinary, sem next/image por simplicidade (mesmo padrão de outras imagens de tenant)
        <img key={url} src={url} alt="" className="size-9 rounded-lg object-cover" />
      ))}
    </div>
  );
}

export function StatusChip({ status }: { status: string }) {
  const t = useTranslations("dashboard.agenda");
  const known = status in STATUS_CHIP;
  return (
    <span
      className={cn(
        "rounded-full px-2.5 py-[3px] text-[11px] font-semibold whitespace-nowrap",
        known ? STATUS_CHIP[status as BookingStatus] : "bg-muted text-muted-foreground",
      )}
    >
      {known ? t(`status${status}`) : status}
    </span>
  );
}

export function BookingCard({
  booking,
  time,
  role,
  onChanged,
  dragProps,
  dragging,
}: {
  booking: AgendaItem;
  time: string;
  role: string;
  onChanged: () => void;
  dragProps?: React.HTMLAttributes<HTMLElement> & { draggable?: boolean };
  dragging?: boolean;
}) {
  const nowISO = useAgendaNow();
  return (
    <article
      {...dragProps}
      className={cn(
        "rounded-2xl bg-card p-3.5 text-[13px] shadow-[var(--fy-shadow)] transition-opacity",
        dragProps?.draggable && "cursor-grab active:cursor-grabbing",
        dragging && "opacity-40",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        <b className="text-[15px] font-semibold tracking-[-0.01em] whitespace-nowrap">{time}</b>
        <StatusChip status={booking.status} />
      </div>
      <p className="mt-2 text-[14.5px] leading-snug font-semibold tracking-[-0.01em]">{booking.service}</p>
      <p className="mt-0.5 text-muted-foreground">
        {booking.customer} · {booking.staff}
      </p>
      <ReferencePhotoThumbs urls={booking.referencePhotoUrls} />
      <DepositNotice booking={booking} role={role} />
      <BookingActions booking={booking} role={role} onChanged={onChanged} />
      <BookingChangeActions booking={booking} role={role} nowISO={nowISO} />
    </article>
  );
}
