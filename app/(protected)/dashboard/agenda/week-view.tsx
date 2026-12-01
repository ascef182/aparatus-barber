"use client";

import { motion } from "motion/react";
import { useTranslations } from "next-intl";
import { cardV, viewV } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { BookingCard } from "./booking-card";
import type { AgendaItem } from "./booking-status";
import { localDay, timeLabel } from "./dates";

/** Visão semanal: uma coluna por dia, no estilo de card do template. O dia de
 *  hoje ganha o gradiente do acento no cabeçalho. */
export function WeekView({
  days,
  bookings,
  timezone,
  locale,
  todayKey,
  role,
  onChanged,
}: {
  days: Date[];
  bookings: AgendaItem[];
  timezone: string;
  locale: string;
  todayKey: string;
  role: string;
  onChanged: () => void;
}) {
  const t = useTranslations("dashboard.agenda");
  const dayFormat = new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short", timeZone: timezone });

  return (
    <motion.div
      variants={viewV}
      initial="hidden"
      animate="show"
      className="fy-scroll grid snap-x snap-mandatory auto-cols-[minmax(232px,1fr)] grid-flow-col items-start gap-3 overflow-x-auto pb-2 sm:gap-4 [&>*]:snap-start"
    >
      {days.map((day) => {
        const key = localDay(day, timezone);
        const dayBookings = bookings.filter((item) => localDay(item.startAt, timezone) === key);
        const isToday = key === todayKey;
        return (
          <motion.section
            // Chave pelo dia local, nunca pelo timestamp: os dias são recalculados a
            // partir de "agora" a cada revalidação, e uma chave que muda remonta a
            // coluna e engole o toast da action (tests/e2e/reschedule.spec.ts).
            key={key}
            variants={cardV}
            aria-label={dayFormat.format(day)}
            className="min-h-56 min-w-0 rounded-card bg-card p-2 shadow-[var(--fy-shadow)]"
          >
            <h2
              className={cn(
                "flex items-center justify-between gap-2 rounded-[14px] px-3 py-2.5 text-sm font-semibold first-letter:uppercase",
                isToday ? "fy-primary" : "bg-muted",
              )}
            >
              {dayFormat.format(day)}
              <span
                className={cn(
                  "grid min-w-6 place-items-center rounded-full px-1.5 text-xs font-semibold",
                  isToday ? "bg-white/20" : "bg-card shadow-[inset_0_0_0_1px_var(--border)]",
                )}
              >
                {dayBookings.length}
              </span>
            </h2>
            <div className="mt-2 grid grid-cols-[minmax(0,1fr)] gap-2">
              {dayBookings.map((item) => (
                <BookingCard key={item.id} booking={item} time={timeLabel(item.startAt, locale, timezone)} role={role} onChanged={onChanged} />
              ))}
              {!dayBookings.length && <p className="px-2 py-6 text-center text-xs text-[var(--fy-faint)]">{t("noAppointments")}</p>}
            </div>
          </motion.section>
        );
      })}
    </motion.div>
  );
}
