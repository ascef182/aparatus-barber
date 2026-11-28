"use client";

import { useState } from "react";
import { useAction } from "next-safe-action/hooks";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { CalendarClock, Ban } from "lucide-react";
import { toast } from "sonner";
import { cancelBookingAsStaff } from "@/app/_actions/cancel-booking-as-staff";
import { rescheduleBookingAsStaff } from "@/app/_actions/reschedule-booking";
import { getStaffRescheduleAvailability } from "@/app/_actions/get-reschedule-availability";
import { RescheduleSheet } from "@/app/_components/reschedule-sheet";
import { Textarea } from "@/app/_components/ui/textarea";
import { Label } from "@/app/_components/ui/label";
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
import { hasPermission } from "@/lib/auth/permissions";
import { isStaffActionable, staffCancelRefundNoteKey } from "@/lib/booking/reschedule-ui";

/** Mesmo teto do Zod de cancelBookingAsStaff. */
export const CANCEL_REASON_MAX = 500;

const TRIGGER_CLASS = "inline-flex items-center gap-1 rounded px-1.5 py-1 text-[11px] font-medium text-muted-foreground hover:bg-muted";

type BookingForChange = {
  id: string;
  startAt: string;
  status: string;
  customer: string;
  hasOnlinePayment: boolean;
  paymentMode: string;
};

/**
 * "Remarcar" e "Cancelar reserva" por reserva na agenda. Só CONFIRMED/PENDING
 * e ainda não iniciada; esconde por permissão (booking:update / booking:cancel).
 * É conveniência de UI: as actions reforçam RBAC, posse e estado no servidor.
 */
export function BookingChangeActions({ booking, role, nowISO }: { booking: BookingForChange; role: string; nowISO: string }) {
  const t = useTranslations("dashboard.agenda");
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");

  const actionable = isStaffActionable({ status: booking.status, startAt: new Date(booking.startAt) }, new Date(nowISO));
  const canReschedule = actionable && hasPermission(role, { booking: ["update"] });
  const canCancel = actionable && hasPermission(role, { booking: ["cancel"] });

  const cancel = useAction(cancelBookingAsStaff, {
    onSuccess: () => {
      toast.success(t("cancelBookingDone"));
      void queryClient.invalidateQueries({ queryKey: ["dashboard-agenda"] });
    },
    onError: ({ error }) => toast.error(error.serverError ?? t("operationError")),
  });

  if (!canReschedule && !canCancel) return null;

  return (
    <div className="mt-1 flex flex-wrap gap-1.5">
      {canReschedule && (
        <RescheduleSheet
          triggerLabel={t("reschedule")}
          triggerClassName={TRIGGER_CLASS}
          note={booking.hasOnlinePayment ? t("rescheduleDepositNote") : undefined}
          loadSlots={async (dateISO) => {
            const result = await getStaffRescheduleAvailability({ bookingId: booking.id, dateISO });
            return result?.data ? { slots: result.data } : { error: result?.serverError ?? "" };
          }}
          onConfirm={async (newStartAt) => {
            const result = await rescheduleBookingAsStaff({ bookingId: booking.id, newStartAt });
            if (result?.data) return { ok: true };
            return { ok: false, error: result?.serverError ?? t("rescheduleError") };
          }}
          onDone={() => {
            toast.success(t("rescheduled"));
            void queryClient.invalidateQueries({ queryKey: ["dashboard-agenda"] });
          }}
        >
          <CalendarClock className="size-3" aria-hidden="true" />
        </RescheduleSheet>
      )}
      {canCancel && (
        <AlertDialog onOpenChange={(open) => open && setReason("")}>
          <AlertDialogTrigger asChild>
            <button type="button" disabled={cancel.isPending} className={TRIGGER_CLASS}>
              <Ban className="size-3" aria-hidden="true" />
              {t("cancelBooking")}
            </button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t("cancelBookingTitle")}</AlertDialogTitle>
              <AlertDialogDescription>
                {t("cancelBookingBody", { customer: booking.customer })}
                {booking.hasOnlinePayment && <> {t(staffCancelRefundNoteKey(booking.paymentMode))}</>}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className="grid gap-1.5">
              <Label htmlFor={`cancel-reason-${booking.id}`}>{t("cancelReasonLabel")}</Label>
              <Textarea
                id={`cancel-reason-${booking.id}`}
                value={reason}
                maxLength={CANCEL_REASON_MAX}
                onChange={(event) => setReason(event.target.value)}
                aria-describedby={`cancel-reason-count-${booking.id}`}
              />
              <p id={`cancel-reason-count-${booking.id}`} className="text-xs text-muted-foreground">
                {t("cancelReasonCount", { count: reason.length, max: CANCEL_REASON_MAX })}
              </p>
            </div>
            <AlertDialogFooter>
              <AlertDialogCancel>{t("cancelBookingBack")}</AlertDialogCancel>
              <AlertDialogAction onClick={() => cancel.execute({ bookingId: booking.id, reason: reason.trim() || undefined })}>
                {t("cancelBooking")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </div>
  );
}
