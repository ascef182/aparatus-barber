"use client";

import { useState } from "react";
import { useAction } from "next-safe-action/hooks";
import { motion } from "motion/react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { completeBooking, markBookingNoShow } from "@/app/_actions/dashboard-operations";
import { cardV, viewV } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { BookingCard } from "./booking-card";
import { BOARD_COLUMNS, canOperate, isOperable, moveTargetFor, type AgendaItem, type BoardColumnId, type MoveTarget } from "./booking-status";
import { dayTimeLabel } from "./dates";

/** Quadro por status (estilo kanban do template). Arrastar um cartão de
 *  Pendentes/Confirmados para Concluídos ou Faltas chama as mesmas ações de
 *  servidor dos botões do cartão (completeBooking / markBookingNoShow). A
 *  mudança aparece na hora (otimista) e é refeita pelo servidor se falhar. */
export function BoardView({
  bookings,
  timezone,
  locale,
  role,
  onPatch,
  onChanged,
}: {
  bookings: AgendaItem[];
  timezone: string;
  locale: string;
  role: string;
  onPatch: (id: string, status: MoveTarget) => void;
  onChanged: () => void;
}) {
  const t = useTranslations("dashboard.agenda");
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<BoardColumnId | null>(null);

  const settle = (message?: string) => () => {
    if (message) toast.success(message);
    onChanged();
  };
  const failed = ({ error }: { error: { serverError?: string } }) => {
    toast.error(error.serverError ?? t("operationError"));
    onChanged();
  };
  const complete = useAction(completeBooking, { onSuccess: settle(t("completed")), onError: failed });
  const noShow = useAction(markBookingNoShow, { onSuccess: settle(t("noShowMarked")), onError: failed });

  const dragged = dragId ? bookings.find((b) => b.id === dragId) : undefined;
  const operator = canOperate(role);

  const move = (booking: AgendaItem, target: MoveTarget) => {
    onPatch(booking.id, target);
    (target === "COMPLETED" ? complete : noShow).execute({ bookingId: booking.id });
  };

  const endDrag = () => {
    setDragId(null);
    setOver(null);
  };

  return (
    <>
      {operator && <p className="mb-3 px-1 text-sm text-muted-foreground">{t("boardHint")}</p>}
      <motion.div variants={viewV} initial="hidden" animate="show" className="fy-kanban fy-scroll">
        {BOARD_COLUMNS.map((column) => {
          const items = bookings.filter((b) => (column.statuses as string[]).includes(b.status));
          const droppable = !!dragged && moveTargetFor(dragged.status, column.id) !== null;
          const isOver = over === column.id && droppable;
          return (
            <motion.section
              key={column.id}
              variants={cardV}
              aria-label={`${t(column.labelKey)}, ${items.length}`}
              onDragOver={(e) => {
                if (!droppable) return;
                e.preventDefault();
                setOver(column.id);
              }}
              onDragLeave={() => setOver((current) => (current === column.id ? null : current))}
              onDrop={(e) => {
                e.preventDefault();
                const booking = bookings.find((b) => b.id === (e.dataTransfer.getData("text/plain") || dragId));
                endDrag();
                if (!booking) return;
                const target = moveTargetFor(booking.status, column.id);
                if (!target) {
                  toast.error(t("notAllowed"));
                  return;
                }
                move(booking, target);
              }}
              className={cn(
                "flex min-h-[420px] min-w-0 flex-col rounded-[20px] p-3.5 transition-[background-color,box-shadow] duration-200",
                isOver
                  ? "bg-[var(--fy-soft)] shadow-[inset_0_0_0_2px_var(--fy-400)]"
                  : droppable
                    ? "bg-[color-mix(in_srgb,var(--card)_55%,transparent)] shadow-[inset_0_0_0_1.5px_var(--fy-400)]"
                    : "bg-[color-mix(in_srgb,var(--card)_55%,transparent)] shadow-[inset_0_0_0_1px_var(--border)]",
              )}
            >
              <div className="flex items-center gap-2.5 px-1 pt-1 pb-3">
                <span className="size-2.5 rounded-full" style={{ background: column.dot }} />
                <h2 className="text-[15px] font-semibold">{t(column.labelKey)}</h2>
                <span className="ml-auto min-w-7 rounded-full bg-card px-2 py-0.5 text-center text-[12.5px] font-semibold shadow-[inset_0_0_0_1px_var(--border)]">
                  {items.length}
                </span>
              </div>
              <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-3">
                {items.map((item) => {
                  const draggable = operator && isOperable(item.status);
                  return (
                    <BookingCard
                      key={item.id}
                      booking={item}
                      time={dayTimeLabel(item.startAt, locale, timezone)}
                      role={role}
                      onChanged={onChanged}
                      dragging={dragId === item.id}
                      dragProps={
                        draggable
                          ? {
                              draggable: true,
                              onDragStart: (e) => {
                                e.dataTransfer.setData("text/plain", item.id);
                                e.dataTransfer.effectAllowed = "move";
                                setDragId(item.id);
                              },
                              onDragEnd: endDrag,
                            }
                          : undefined
                      }
                    />
                  );
                })}
                {items.length === 0 && (
                  <p className="rounded-[14px] px-2.5 py-5 text-center text-[13px] text-[var(--fy-faint)] shadow-[inset_0_0_0_1.5px_var(--border)]">
                    {t("dropHere")}
                  </p>
                )}
              </div>
            </motion.section>
          );
        })}
      </motion.div>
    </>
  );
}
