"use client";

import { useCallback, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { getAgendaBookings } from "@/app/_actions/get-agenda-bookings";
import { POLL_INTERVAL_MS } from "@/lib/realtime";
import { Button } from "@/app/_components/ui/button";
import { PageContainer, PageHeader } from "@/app/_components/ui/page";
import { Seg } from "@/app/_components/ui/seg";
import { NewBookingSheet } from "./agenda/new-booking-sheet";
import { BoardView } from "./agenda/board-view";
import { MonthView } from "./agenda/month-view";
import { WeekView } from "./agenda/week-view";
import { localDay } from "./agenda/dates";
import type { AgendaItem, MoveTarget } from "./agenda/booking-status";
import { AgendaNowContext } from "./agenda/now-context";

type ServiceOption = { id: string; name: string; durationMinutes: number; priceInCents: number; currency: string };
type StaffOption = { id: string; displayName: string; serviceIds: string[] };
type AgendaView = "week" | "month" | "board";

const DAY_MS = 86400000;

export function Agenda({
  bookings: initialBookings,
  timezone,
  locale,
  nowISO,
  role,
  services,
  staff,
}: {
  bookings: AgendaItem[];
  timezone: string;
  locale: string;
  nowISO: string;
  role: string;
  currency: string;
  services: ServiceOption[];
  staff: StaffOption[];
}) {
  const t = useTranslations("dashboard.agenda");
  const queryClient = useQueryClient();
  const [offset, setOffset] = useState(0);
  const [view, setView] = useState<AgendaView>("week");
  const now = useMemo(() => new Date(nowISO).getTime(), [nowISO]);
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => new Date(now + (offset * 7 + i) * DAY_MS)), [now, offset]);
  const todayKey = useMemo(() => localDay(new Date(now), timezone), [now, timezone]);
  const canCreateWalkIn = ["owner", "manager", "receptionist"].includes(role);

  // Padding de 1 dia pra fora da janela visível: agenda/page.tsx (SSR)
  // busca com o mesmo padding, então a janela do primeiro render (offset=0)
  // bate exatamente com a do polling — sem isso, um booking perto da borda
  // do fuso do tenant podia cair no dia certo em localDay() mas ficar fora
  // do range buscado.
  const fromISO = useMemo(() => new Date(days[0]!.getTime() - DAY_MS).toISOString(), [days]);
  const toISO = useMemo(() => new Date(days[6]!.getTime() + DAY_MS).toISOString(), [days]);
  const queryKey = useMemo(() => ["dashboard-agenda", fromISO, toISO], [fromISO, toISO]);

  const { data: bookings = [] } = useQuery({
    queryKey,
    queryFn: async () => {
      const result = await getAgendaBookings({ fromISO, toISO });
      if (!result?.data) throw new Error("failed to load agenda");
      return result.data;
    },
    initialData: offset === 0 ? initialBookings : undefined,
    refetchInterval: POLL_INTERVAL_MS.agenda,
  });

  const refresh = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey });
  }, [queryClient, queryKey]);

  // Atualização otimista do quadro: troca o status no cache e deixa o
  // servidor confirmar (refresh) ou desfazer (refresh em caso de erro).
  const patchStatus = useCallback(
    (id: string, status: MoveTarget) => {
      queryClient.setQueryData<AgendaItem[]>(queryKey, (current) =>
        current?.map((item) => (item.id === id ? { ...item, status } : item)),
      );
    },
    [queryClient, queryKey],
  );

  return (
    <AgendaNowContext.Provider value={nowISO}>
    <PageContainer>
      <PageHeader
        eyebrow={t("operation")}
        title={t("title")}
        description={t("description")}
        actions={
          <>
            <Seg<AgendaView>
              id="agenda-view"
              label={t("viewLabel")}
              value={view}
              onChange={setView}
              options={[
                { id: "week", label: t("viewWeek") },
                { id: "month", label: t("viewMonth") },
                { id: "board", label: t("viewBoard") },
              ]}
            />
            {/* O mês tem navegação própria dentro do cartão do calendário. */}
            {view !== "month" && (
              <div className="flex gap-2">
                <Button variant="outline" size="icon" aria-label={t("previous")} onClick={() => setOffset((value) => value - 1)}>
                  <ChevronLeft className="size-4" />
                </Button>
                <Button variant="outline" onClick={() => setOffset(0)}>
                  {t("today")}
                </Button>
                <Button variant="outline" size="icon" aria-label={t("next")} onClick={() => setOffset((value) => value + 1)}>
                  <ChevronRight className="size-4" />
                </Button>
              </div>
            )}
            {canCreateWalkIn && <NewBookingSheet services={services} staff={staff} />}
          </>
        }
      />

      {view === "week" ? (
        <WeekView days={days} bookings={bookings} timezone={timezone} locale={locale} todayKey={todayKey} role={role} onChanged={refresh} />
      ) : view === "month" ? (
        <MonthView timezone={timezone} locale={locale} nowISO={nowISO} role={role} />
      ) : (
        <BoardView bookings={bookings} timezone={timezone} locale={locale} role={role} onPatch={patchStatus} onChanged={refresh} />
      )}
    </PageContainer>
    </AgendaNowContext.Provider>
  );
}
