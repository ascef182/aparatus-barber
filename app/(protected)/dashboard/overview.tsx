"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { motion } from "motion/react";
import { ArrowUpRight, CalendarDays, CircleAlert, CircleCheck, Users } from "lucide-react";
import { useTranslations } from "next-intl";
import { getDashboardMetricsAction } from "@/app/_actions/get-dashboard-metrics";
import { POLL_INTERVAL_MS } from "@/lib/realtime";
import { cardV, E_INOUT, SPRING, viewV } from "@/lib/motion";
import type { DashboardRange } from "@/lib/services/dashboard-metrics-service";
import { PageContainer, PageHeader } from "@/app/_components/ui/page";
import { CardContent, CardDescription, CardHeader, CardTitle } from "@/app/_components/ui/card";
import { Gauge } from "@/app/_components/ui/gauge";
import { MotionCard, StatCard } from "@/app/_components/ui/stat-card";
import { cn } from "@/lib/utils";

type Metrics = Awaited<ReturnType<typeof import("@/lib/services/dashboard-metrics-service").getDashboardMetrics>>;

function money(value: number, locale: string, currency: string) {
  return new Intl.NumberFormat(locale, { style: "currency", currency, maximumFractionDigits: 0 }).format(value / 100);
}

const RANGE_OPTIONS: DashboardRange[] = [1, 7, 30, 90];

/** Seletor de período no estilo "Seg" do template: pílula de acento que
 *  desliza até a opção ativa. Mantém links (o período vive na URL). */
function RangeTabs({ active, labelFor }: { active: DashboardRange; labelFor: (range: DashboardRange) => string }) {
  return (
    <div className="fy-noscroll relative inline-flex max-w-full gap-0.5 overflow-x-auto rounded-full bg-card p-[5px] shadow-[var(--fy-shadow)]">
      {RANGE_OPTIONS.map((range) => {
        const on = range === active;
        return (
          <Link
            key={range}
            href={`/dashboard?range=${range}`}
            aria-current={on ? "true" : undefined}
            className={cn(
              "fy-focus-in relative grid h-10 flex-none place-items-center rounded-full px-[18px] text-sm font-medium whitespace-nowrap transition-colors duration-200",
              on ? "text-[#f2f8f4]" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {on ? <motion.span layoutId="overview-range-pill" className="fy-primary absolute inset-0 rounded-full" transition={SPRING} /> : null}
            <span className="relative">{labelFor(range)}</span>
          </Link>
        );
      })}
    </div>
  );
}

function RevenueChart({ series, locale, currency }: { series: Metrics["series"]; locale: string; currency: string }) {
  const max = Math.max(1, ...series.flatMap((day) => [day.planned, day.received]));
  const coords = (key: "planned" | "received") =>
    series.map((day, index) => [series.length === 1 ? 50 : (index / (series.length - 1)) * 100, 92 - (day[key] / max) * 78] as const);
  const line = (key: "planned" | "received") => coords(key).map(([x, y]) => `${x},${y}`).join(" ");
  const area = `${line("received")} 100,92 0,92`;
  const dateLabel = (date: string | undefined) =>
    new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(new Date(`${date}T12:00:00`));

  return (
    <div className="mt-6" aria-label="Evolução de receita">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-52 w-full overflow-visible">
        <path d="M0 92H100" style={{ stroke: "var(--border)" }} strokeWidth=".7" vectorEffect="non-scaling-stroke" />
        <motion.polygon
          points={area}
          style={{ fill: "var(--fy-soft)" }}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.8, delay: 0.9 }}
        />
        <polyline
          points={line("planned")}
          fill="none"
          strokeWidth="1.5"
          strokeDasharray="4 4"
          vectorEffect="non-scaling-stroke"
          style={{ stroke: "var(--fy-hatch)" }}
        />
        <motion.polyline
          points={line("received")}
          fill="none"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
          style={{ stroke: "var(--fy-700)" }}
          initial={{ pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 1.3, ease: E_INOUT, delay: 0.5 }}
        />
      </svg>
      <div className="mt-2 flex justify-between text-xs text-[var(--fy-faint)]">
        <span>{dateLabel(series[0]?.date)}</span>
        <span>{money(max, locale, currency)}</span>
        <span>{dateLabel(series.at(-1)?.date)}</span>
      </div>
    </div>
  );
}

export function DashboardOverview({
  metrics: initialMetrics,
  role,
  locale,
  currency,
}: {
  metrics: Metrics;
  role: string;
  locale: string;
  currency: string;
}) {
  const t = useTranslations("dashboard.overview");
  const financial = role === "owner";
  const { data: metrics } = useQuery({
    queryKey: ["dashboard-metrics", initialMetrics.range],
    queryFn: async () => {
      const result = await getDashboardMetricsAction({ range: initialMetrics.range });
      if (!result?.data) throw new Error("failed to load dashboard metrics");
      return result.data;
    },
    initialData: initialMetrics,
    refetchInterval: POLL_INTERVAL_MS.overview,
  });

  const asMoney = (v: number) => money(v, locale, currency);
  const asPercent = (v: number) => `${Math.round(v)}%`;
  const occupancy =
    metrics.occupancyRate === null
      ? { value: 0, format: () => "—" }
      : { value: Math.round(metrics.occupancyRate * 100), format: asPercent };

  type Stat = { label: string; value: number; format?: (v: number) => string; trend: number | null; href: string };
  const stats: Stat[] = financial
    ? [
        { label: t("received"), value: metrics.receivedRevenue, format: asMoney, trend: metrics.trends.receivedRevenue, href: "/dashboard/agenda" },
        { label: t("avgTicket"), value: metrics.avgTicketInCents, format: asMoney, trend: metrics.trends.avgTicketInCents, href: "/dashboard/agenda" },
        { label: t("newCustomers"), value: metrics.newCustomersCount, trend: metrics.trends.newCustomersCount, href: "/dashboard/customers" },
        { label: t("completed"), value: metrics.completedCount, trend: metrics.trends.completedCount, href: "/dashboard/agenda" },
        { label: t("occupancy"), ...occupancy, trend: metrics.trends.occupancyRate, href: "/dashboard/agenda" },
      ]
    : [
        { label: t("appointments"), value: metrics.bookingCount, trend: metrics.trends.bookingCount, href: "/dashboard/agenda" },
        { label: t("completed"), value: metrics.completedCount, trend: metrics.trends.completedCount, href: "/dashboard/agenda" },
        { label: t("noShows"), value: Math.round(metrics.noShowRate * 100), format: asPercent, trend: null, href: "/dashboard/agenda" },
        { label: t("pendingPayments"), value: metrics.pendingPayments.length, trend: null, href: "/dashboard/agenda" },
        { label: t("occupancy"), ...occupancy, trend: metrics.trends.occupancyRate, href: "/dashboard/agenda" },
      ];

  return (
    <PageContainer>
      <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
        <PageHeader
          eyebrow={role === "owner" ? t("businessPulse") : t("operationsPulse")}
          title={t("title")}
          description={t(role === "owner" ? "ownerDescription" : "managerDescription")}
        />
        <RangeTabs active={metrics.range} labelFor={(range) => (range === 1 ? t("today") : t("days", { count: range }))} />
      </div>

      <motion.div variants={viewV} initial="hidden" animate="show" className="grid gap-3 sm:gap-4">
        <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-5">
          {stats.map((stat, index) => (
            <StatCard
              key={stat.label}
              title={stat.label}
              value={stat.value}
              format={stat.format}
              trend={stat.trend}
              hero={index === 0}
              href={stat.href}
              openLabel={t("openAgenda")}
              className={index === 0 ? "col-span-2 xl:col-span-1" : undefined}
            />
          ))}
        </div>

        <div className="grid gap-3 sm:gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(19rem,1fr)]">
          <MotionCard variants={cardV}>
            <CardHeader className="grid-cols-[1fr_auto]">
              <div>
                <CardTitle>{financial ? t("revenueEvolution") : t("dailyVolume")}</CardTitle>
                <CardDescription className="mt-1">{financial ? t("chartDescription") : t("dailyVolumeDescription")}</CardDescription>
              </div>
              <ArrowUpRight className="size-5 text-[var(--fy-faint)]" aria-hidden="true" />
            </CardHeader>
            <CardContent>
              <RevenueChart series={metrics.series} locale={locale} currency={currency} />
              <div className="mt-5 flex gap-5 text-[13px] text-muted-foreground">
                <span className="flex items-center gap-2">
                  <i className="size-4 rounded-full bg-[var(--fy-700)]" />
                  {financial ? t("received") : t("appointments")}
                </span>
                <span className="flex items-center gap-2">
                  <i className="fy-sw-hatch size-4 rounded-full" />
                  {financial ? t("planned") : t("completed")}
                </span>
              </div>
            </CardContent>
          </MotionCard>

          <MotionCard variants={cardV}>
            <CardHeader className="grid-cols-[1fr_auto]">
              <div>
                <CardTitle>{t("teamPerformance")}</CardTitle>
                <CardDescription className="mt-1">{t("teamPerformanceDescription")}</CardDescription>
              </div>
              <Users className="size-5 text-[var(--fy-faint)]" aria-hidden="true" />
            </CardHeader>
            <CardContent>
              <ol className="space-y-4">
                {metrics.topStaff.length ? (
                  metrics.topStaff.map((member, index) => (
                    <li key={member.name} className="flex items-center gap-3.5">
                      <span className="grid size-[42px] flex-none place-items-center rounded-full bg-[var(--fy-soft)] text-[15px] font-semibold text-[var(--fy-text)]">
                        {index + 1}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[15px] font-medium">{member.name}</span>
                      <span className="text-right text-xs text-[var(--fy-faint)]">
                        <b className="block text-[15px] font-semibold text-foreground">{member.completed}</b>
                        {t("completedShort")}
                      </span>
                    </li>
                  ))
                ) : (
                  <li className="py-8 text-center text-sm text-[var(--fy-faint)]">{t("noData")}</li>
                )}
              </ol>
            </CardContent>
          </MotionCard>
        </div>

        <div className="grid gap-3 sm:gap-4 lg:grid-cols-2 xl:grid-cols-3">
          <MotionCard variants={cardV}>
            <CardHeader className="flex-row items-center gap-2.5">
              <CircleAlert className="size-5 text-[var(--fy-amber)]" aria-hidden="true" />
              <CardTitle>{t("attention")}</CardTitle>
            </CardHeader>
            <CardContent>
              {metrics.pendingPayments.length ? (
                <ul className="divide-y divide-[var(--border)]">
                  {metrics.pendingPayments.slice(0, 4).map((booking) => (
                    <li className="flex items-center justify-between gap-3 py-3" key={booking.id}>
                      <span className="min-w-0">
                        <b className="block truncate text-[15px] font-medium">{booking.customer}</b>
                        <span className="text-xs text-[var(--fy-faint)]">{booking.service}</span>
                      </span>
                      <Link href="/dashboard/agenda" className="fy-focus rounded-md text-sm font-semibold text-[var(--fy-text)] hover:underline hover:underline-offset-[3px]">
                        {t("openAgenda")}
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">{t("allClear")}</p>
              )}
            </CardContent>
          </MotionCard>

          <MotionCard variants={cardV}>
            <CardHeader>
              <CardTitle>{t("statusMix")}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-1 flex-col">
              <Gauge
                percent={metrics.bookingCount ? (metrics.completedCount / metrics.bookingCount) * 100 : 0}
                caption={t("statusMixCenter")}
                segments={[
                  { key: "completed", value: metrics.completedCount, color: "var(--fy-700)" },
                  { key: "open", value: Math.max(0, metrics.bookingCount - metrics.completedCount - metrics.noShowCount), color: "var(--fy-strong)" },
                  { key: "noShow", value: metrics.noShowCount, hatch: true },
                ]}
              />
              <ul className="mt-5 flex flex-wrap justify-center gap-x-4 gap-y-2 text-[13px] text-muted-foreground">
                <li className="inline-flex items-center gap-2">
                  <span aria-hidden="true" className="size-4 rounded-full bg-[var(--fy-700)]" />
                  {t("completed")}
                </li>
                <li className="inline-flex items-center gap-2">
                  <span aria-hidden="true" className="size-4 rounded-full bg-[var(--fy-strong)]" />
                  {t("upcoming")}
                </li>
                <li className="inline-flex items-center gap-2">
                  <span aria-hidden="true" className="fy-sw-hatch size-4 rounded-full" />
                  {t("noShows")}
                </li>
              </ul>
            </CardContent>
          </MotionCard>

          <MotionCard variants={cardV} className="fy-swirl">
            <CardHeader className="flex-row items-center gap-2.5">
              <CircleCheck className="size-5" aria-hidden="true" />
              <CardTitle>{t("nextStep")}</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm leading-6 text-[#cfe3d6]">{metrics.noShowCount ? t("noShowPrompt") : t("healthyPrompt")}</p>
              <Link
                href="/dashboard/agenda"
                className="mt-5 inline-flex h-11 items-center gap-2 rounded-full bg-[#f1f8f3] px-5 text-sm font-semibold text-[var(--fy-950)] transition-colors hover:bg-[var(--fy-400)] focus-visible:shadow-[0_0_0_3px_var(--fy-deep),0_0_0_5px_#f1f8f3] focus-visible:outline-none"
              >
                <CalendarDays className="size-4" aria-hidden="true" />
                {t("viewAgenda")}
              </Link>
            </CardContent>
          </MotionCard>
        </div>
      </motion.div>
    </PageContainer>
  );
}
