"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { getAgendaBookings } from "@/app/_actions/get-agenda-bookings";
import { POLL_INTERVAL_MS } from "@/lib/realtime";
import {
  buildMonthGrid,
  gridQueryRange,
  groupByDay,
  isInMonth,
  keyToUtcMs,
  monthOfKey,
  shiftMonth,
  weekStartForLocale,
  type MonthRef,
} from "@/lib/agenda/month-grid";
import { E_IN, E_OUT, cardV, viewV } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { BookingCard } from "./booking-card";
import type { AgendaItem, BookingStatus } from "./booking-status";
import { localDay, timeLabel } from "./dates";

/** Reaproveita as cores de evento do template (fy-k-*) para os status. */
const STATUS_KIND: Record<BookingStatus, string> = {
  CONFIRMED: "fy-k-meeting",
  PENDING: "fy-k-review",
  PENDING_PAYMENT: "fy-k-review",
  COMPLETED: "fy-k-done",
  NO_SHOW: "fy-k-deadline",
  CANCELLED: "fy-k-social",
};
const kindOf = (status: string) => STATUS_KIND[status as BookingStatus] ?? "fy-k-social";
const LEGEND: BookingStatus[] = ["CONFIRMED", "PENDING", "COMPLETED", "NO_SHOW"];
const FINISHED = ["COMPLETED", "CANCELLED", "NO_SHOW"];

const pad = (n: number) => String(n).padStart(2, "0");
/** Data de calendário (sem fuso) formatada: usa meio-dia UTC para nunca
 *  escorregar de dia, independente do fuso do navegador. */
const calendarDate = (key: string) => new Date(keyToUtcMs(key) + 12 * 3_600_000);

export function MonthView({
  timezone,
  locale,
  nowISO,
  role,
}: {
  timezone: string;
  locale: string;
  nowISO: string;
  role: string;
}) {
  const t = useTranslations("dashboard.agenda");
  const queryClient = useQueryClient();
  const todayKey = useMemo(() => localDay(nowISO, timezone), [nowISO, timezone]);
  const weekStart = useMemo(() => weekStartForLocale(locale), [locale]);
  const [ref, setRef] = useState<MonthRef>(() => monthOfKey(todayKey));
  const [sel, setSel] = useState(todayKey);
  const [dir, setDir] = useState(1);
  const pendingFocus = useRef(false);
  const gridRef = useRef<HTMLDivElement | null>(null);

  const grid = useMemo(() => buildMonthGrid(ref, weekStart), [ref, weekStart]);
  const { fromISO, toISO } = useMemo(() => gridQueryRange(grid), [grid]);
  const queryKey = useMemo(() => ["dashboard-agenda", fromISO, toISO], [fromISO, toISO]);

  const { data: bookings = [], isFetching } = useQuery({
    queryKey,
    queryFn: async () => {
      const result = await getAgendaBookings({ fromISO, toISO });
      if (!result?.data) throw new Error("failed to load agenda");
      return result.data as AgendaItem[];
    },
    placeholderData: keepPreviousData,
    refetchInterval: POLL_INTERVAL_MS.agenda,
  });
  const refresh = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["dashboard-agenda"] });
  }, [queryClient]);

  const byDay = useMemo(() => groupByDay(bookings, timezone), [bookings, timezone]);
  const upcoming = useMemo(
    () =>
      bookings
        .filter((b) => Date.parse(b.startAt) >= Date.parse(nowISO) && !FINISHED.includes(b.status))
        .slice(0, 5),
    [bookings, nowISO],
  );

  const fmt = useMemo(
    () => ({
      month: new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }),
      weekday: new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }),
      weekdayLong: new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" }),
      dayLong: new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", timeZone: "UTC" }),
      full: new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }),
      monthShort: new Intl.DateTimeFormat(locale, { month: "short", timeZone: "UTC" }),
    }),
    [locale],
  );
  // Nomes dos dias na ordem da grade, tirados de uma semana fixa
  // (4 a 10/jan/2026, que começa no domingo) só para o Intl dar o nome curto.
  const weekdayNames = Array.from({ length: 7 }, (_, i) => fmt.weekday.format(new Date(Date.UTC(2026, 0, 4 + ((weekStart + i) % 7), 12))));

  const goto = (key: string) => {
    const target = monthOfKey(key);
    if (target.year !== ref.year || target.month !== ref.month) {
      setDir(target.year * 12 + target.month > ref.year * 12 + ref.month ? 1 : -1);
      setRef(target);
    }
    setSel(key);
  };

  const step = (delta: number) => {
    const next = shiftMonth(ref, delta);
    const lastDay = new Date(Date.UTC(next.year, next.month, 0)).getUTCDate();
    const day = Math.min(Number(sel.slice(8, 10)), lastDay);
    setDir(delta);
    setRef(next);
    setSel(`${next.year}-${pad(next.month)}-${pad(day)}`);
  };

  // Devolve o foco ao dia selecionado depois de navegar com o teclado.
  // Ao trocar de mês a grade antiga ainda está na tela durante a animação de
  // saída, e o elemento antigo mantém o onAnimationComplete com os valores de
  // quando foi renderizado: se ele lesse `sel`/`monthKey` por closure, focaria
  // a célula antiga e consumiria o pedido de foco, e a grade nova entraria sem
  // foco. Por isso lê sempre o valor MAIS RECENTE (latest) e só foca quando a
  // grade renderizada é a do mês certo.
  const monthKey = `${ref.year}-${ref.month}`;
  const latest = useRef({ sel, monthKey });
  useEffect(() => {
    latest.current = { sel, monthKey };
  }, [sel, monthKey]);
  const focusSelected = useCallback(() => {
    const target = latest.current;
    if (!pendingFocus.current || gridRef.current?.dataset.month !== target.monthKey) return;
    const cell = gridRef.current.querySelector<HTMLButtonElement>(`[data-date="${target.sel}"]`);
    if (!cell) return;
    pendingFocus.current = false;
    cell.focus();
  }, []);
  useEffect(() => {
    focusSelected();
  }, [sel, monthKey, focusSelected]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    const moves: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    const move = moves[event.key];
    if (move === undefined) return;
    event.preventDefault();
    pendingFocus.current = true;
    goto(new Date(keyToUtcMs(sel) + move * 86_400_000).toISOString().slice(0, 10));
  };

  const selected = byDay[sel] ?? [];
  const monthTitle = fmt.month.format(new Date(Date.UTC(ref.year, ref.month - 1, 1, 12)));

  return (
    <motion.div variants={viewV} initial="hidden" animate="show" className="fy-cal">
      <motion.section variants={cardV} style={{ gridArea: "month" }} aria-label={t("calendarLabel")} className="flex min-w-0 flex-col rounded-card bg-card p-[18px] shadow-[var(--fy-shadow)] sm:p-5">
        <div className="flex items-center justify-between gap-3">
          <h2 aria-live="polite" className="text-[22px] font-semibold tracking-[-0.03em] first-letter:uppercase">
            {monthTitle}
          </h2>
          <div className="flex gap-2">
            <button type="button" onClick={() => goto(todayKey)} className="fy-ghost fy-focus h-10 rounded-full px-4 text-sm font-medium">
              {t("today")}
            </button>
            <button type="button" aria-label={t("previous")} onClick={() => step(-1)} className="fy-focus grid size-10 place-items-center rounded-full bg-muted transition-colors hover:bg-[var(--fy-soft)]">
              <ChevronLeft className="size-5" />
            </button>
            <button type="button" aria-label={t("next")} onClick={() => step(1)} className="fy-focus grid size-10 place-items-center rounded-full bg-muted transition-colors hover:bg-[var(--fy-soft)]">
              <ChevronRight className="size-5" />
            </button>
          </div>
        </div>

        <div aria-hidden="true" className="mt-4 mb-2 grid grid-cols-7 gap-1 md:gap-1.5">
          {weekdayNames.map((name, i) => (
            <span key={i} className="text-center text-xs font-semibold tracking-[0.06em] text-[var(--fy-faint)] uppercase">
              {name}
            </span>
          ))}
        </div>

        <div className="flex-1 overflow-hidden rounded-[14px]">
          <AnimatePresence mode="wait" initial={false} custom={dir}>
            <motion.div
              key={monthKey}
              data-month={monthKey}
              ref={gridRef}
              onAnimationComplete={focusSelected}
              custom={dir}
              variants={{
                enter: (d: number) => ({ x: `${d * 6}%`, opacity: 0 }),
                center: { x: "0%", opacity: 1, transition: { duration: 0.45, ease: E_OUT } },
                out: (d: number) => ({ x: `${-d * 6}%`, opacity: 0, transition: { duration: 0.2, ease: E_IN } }),
              }}
              initial="enter"
              animate="center"
              exit="out"
              onKeyDown={onKeyDown}
              className={cn("grid h-full auto-rows-[52px] grid-cols-7 gap-1 transition-opacity md:auto-rows-[minmax(84px,1fr)] md:gap-1.5", isFetching && "opacity-70")}
            >
              {grid.days.map((key) => {
                const list = byDay[key] ?? [];
                const out = !isInMonth(grid, key);
                const isToday = key === todayKey;
                const on = key === sel;
                const date = calendarDate(key);
                return (
                  <button
                    key={key}
                    type="button"
                    data-date={key}
                    aria-pressed={on}
                    tabIndex={on ? 0 : -1}
                    aria-label={t("ariaDay", { date: fmt.full.format(date), count: list.length })}
                    onClick={() => goto(key)}
                    className={cn(
                      "fy-focus relative flex min-w-0 flex-col items-center gap-[3px] rounded-[12px] p-1 text-left transition-[background-color,box-shadow] duration-200 md:items-start md:gap-1.5 md:rounded-[14px] md:p-2",
                      on ? "bg-card shadow-[inset_0_0_0_2px_var(--fy-600)]" : out ? "bg-transparent hover:bg-[var(--fy-soft)]" : "bg-muted hover:bg-[var(--fy-soft)]",
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "grid size-7 place-items-center rounded-full text-[13px] font-semibold md:size-[30px] md:text-sm",
                        isToday ? "bg-[var(--fy-700)] text-[#f2f8f4]" : out ? "text-[var(--fy-faint)] opacity-60" : "",
                      )}
                    >
                      {date.getUTCDate()}
                    </span>
                    <span aria-hidden="true" className="flex flex-wrap gap-1 md:hidden">
                      {list.slice(0, 3).map((b) => (
                        <span key={b.id} className={cn("size-[7px] rounded-full bg-[var(--c)]", kindOf(b.status))} />
                      ))}
                    </span>
                    <span aria-hidden="true" className="hidden w-full min-w-0 flex-col gap-1 md:flex">
                      {list.slice(0, 2).map((b) => (
                        <span key={b.id} className={cn("fy-evt block max-w-full truncate rounded-md px-1.5 py-0.5 text-[11px] font-semibold", kindOf(b.status))}>
                          {timeLabel(b.startAt, locale, timezone)} {b.service}
                        </span>
                      ))}
                      {list.length > 2 ? <span className="px-1.5 text-[11px] font-semibold text-muted-foreground">{t("moreCount", { count: list.length - 2 })}</span> : null}
                    </span>
                  </button>
                );
              })}
            </motion.div>
          </AnimatePresence>
        </div>

        <ul aria-label={t("legendLabel")} className="mt-4 flex flex-wrap gap-x-[18px] gap-y-1.5 text-[13px] text-muted-foreground">
          {LEGEND.map((status) => (
            <li key={status} className="inline-flex items-center gap-[7px]">
              <span aria-hidden="true" className={cn("size-2 rounded-full bg-[var(--c)]", kindOf(status))} />
              {t(`status${status}`)}
            </li>
          ))}
        </ul>
      </motion.section>

      <motion.section variants={cardV} style={{ gridArea: "agenda" }} aria-labelledby="month-agenda-h" className="min-w-0 rounded-card bg-card p-[18px] shadow-[var(--fy-shadow)] sm:p-5">
        <p className="text-[13px] font-semibold tracking-[0.06em] text-[var(--fy-text)] uppercase">
          {fmt.weekdayLong.format(calendarDate(sel))}
          {sel === todayKey ? ` · ${t("todayBadge")}` : ""}
        </p>
        <h2 id="month-agenda-h" className="mt-0.5 text-[28px] font-semibold tracking-[-0.035em]">
          {fmt.dayLong.format(calendarDate(sel))}
        </h2>
        {selected.length ? (
          <ol className="mt-4 grid gap-2.5">
            {selected.map((booking) => (
              <li key={booking.id}>
                <BookingCard booking={booking} time={timeLabel(booking.startAt, locale, timezone)} role={role} onChanged={refresh} />
              </li>
            ))}
          </ol>
        ) : (
          <p className="mt-4 text-[13.5px] text-[var(--fy-faint)]">{t("nothingScheduled")}</p>
        )}
      </motion.section>

      <motion.section variants={cardV} style={{ gridArea: "next" }} aria-labelledby="month-next-h" className="min-w-0 rounded-card bg-card p-[18px] shadow-[var(--fy-shadow)] sm:p-5">
        <h2 id="month-next-h" className="text-[18px] font-medium tracking-[-0.02em]">
          {t("comingUp")}
        </h2>
        <ol className="mt-3 grid gap-1">
          {upcoming.map((booking) => {
            const key = localDay(booking.startAt, timezone);
            const date = calendarDate(key);
            return (
              <li key={booking.id}>
                <button
                  type="button"
                  onClick={() => goto(key)}
                  aria-pressed={key === sel}
                  className={cn("fy-focus flex w-full items-center gap-3 rounded-xl p-2 text-left transition-colors hover:bg-muted", key === sel && "bg-muted")}
                >
                  <span className="grid size-[46px] flex-none place-items-center content-center rounded-xl bg-[var(--fy-soft)] leading-none text-[var(--fy-text)]">
                    <b className="text-[17px]">{date.getUTCDate()}</b>
                    <small className="text-[10.5px] font-semibold uppercase">{fmt.monthShort.format(date)}</small>
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold">{booking.service}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {timeLabel(booking.startAt, locale, timezone)} · {booking.customer}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
          {upcoming.length === 0 ? <li className="p-2 text-[13.5px] text-[var(--fy-faint)]">{t("noUpcoming")}</li> : null}
        </ol>
      </motion.section>
    </motion.div>
  );
}
