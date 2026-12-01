"use client";

import { useRef, useState, type ReactNode } from "react";
import { format } from "date-fns";
import { CalendarClock } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/app/_components/ui/button";
import { Calendar } from "@/app/_components/ui/calendar";
import { Separator } from "@/app/_components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/app/_components/ui/sheet";

export type RescheduleSlot = { startAt: string; time: string };

type LoadResult = { slots: RescheduleSlot[] } | { error: string };
type ConfirmResult = { ok: true } | { ok: false; error: string };

type Props = {
  /** Texto do botão que abre o seletor (também é o nome acessível). */
  triggerLabel: string;
  triggerClassName?: string;
  /** Linha extra (ex.: "O sinal continua valendo..."), só texto. */
  note?: string;
  loadSlots: (dateISO: string) => Promise<LoadResult>;
  /** Recebe o ISO do novo início. O servidor revalida tudo; a UI só escolhe. */
  onConfirm: (startAtISO: string) => Promise<ConfirmResult>;
  /** Chamado depois de uma remarcação bem-sucedida, antes de fechar. */
  onDone?: (startAtISO: string) => void;
  children?: ReactNode;
};

/**
 * Seletor de novo horário para remarcação, reaproveitado pelo cliente e pelo
 * staff. Serviço e profissional não são escolhidos aqui: o servidor deriva os
 * dois da reserva (get-reschedule-availability.ts). Sheet = Radix Dialog:
 * título rotulado, foco preso, Esc fecha e o foco volta ao gatilho. Os
 * horários são botões reais (Tab/Enter/Espaço) com aria-pressed.
 */
export function RescheduleSheet({ triggerLabel, triggerClassName, note, loadSlots, onConfirm, onDone, children }: Props) {
  const t = useTranslations("reschedule");
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState<Date | undefined>();
  const [slots, setSlots] = useState<RescheduleSlot[] | null>(null);
  const [slotsError, setSlotsError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<RescheduleSlot | undefined>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Descarta resposta de um dia que o usuário já trocou (corrida de cliques).
  const requestId = useRef(0);

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  function reset() {
    requestId.current += 1;
    setDate(undefined);
    setSlots(null);
    setSlotsError(false);
    setLoading(false);
    setSelected(undefined);
    setPending(false);
    setError(null);
  }

  function handleOpenChange(next: boolean) {
    if (pending) return;
    setOpen(next);
    if (next) reset();
  }

  async function handleDateSelect(value: Date | undefined) {
    setDate(value);
    setSelected(undefined);
    setError(null);
    setSlots(null);
    setSlotsError(false);
    if (!value) return;
    const current = ++requestId.current;
    setLoading(true);
    const result = await loadSlots(format(value, "yyyy-MM-dd"));
    if (current !== requestId.current) return;
    setLoading(false);
    if ("error" in result) {
      setSlotsError(true);
      return;
    }
    setSlots(result.slots);
  }

  async function handleConfirm() {
    if (!selected) return;
    setPending(true);
    setError(null);
    const result = await onConfirm(selected.startAt);
    setPending(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    onDone?.(selected.startAt);
    setOpen(false);
  }

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetTrigger asChild>
        <button type="button" className={triggerClassName}>
          {children ?? <CalendarClock className="size-3" aria-hidden="true" />}
          {triggerLabel}
        </button>
      </SheetTrigger>
      <SheetContent className="w-full overflow-y-auto p-0 sm:max-w-sm">
        <div className="flex flex-col gap-5 pb-6">
          <SheetHeader className="px-5 pt-6">
            <SheetTitle className="text-lg font-bold">{t("title")}</SheetTitle>
            <SheetDescription>{t("description")}</SheetDescription>
          </SheetHeader>

          <div className="px-5">
            <Calendar mode="single" selected={date} onSelect={handleDateSelect} disabled={{ before: today }} className="w-full p-0" />
          </div>

          {date && (
            <>
              <Separator />
              <div className="px-5" aria-live="polite">
                {loading ? (
                  <p className="text-center text-sm text-muted-foreground">{t("loadingSlots")}</p>
                ) : slotsError ? (
                  <p role="alert" className="text-center text-sm text-destructive">{t("slotsError")}</p>
                ) : slots && slots.length === 0 ? (
                  <p className="text-center text-sm text-muted-foreground">{t("noSlots")}</p>
                ) : slots ? (
                  <div role="group" aria-label={t("slotsLabel")} className="flex flex-wrap gap-2">
                    {slots.map((slot) => (
                      <Button
                        key={slot.startAt}
                        type="button"
                        data-testid="reschedule-slot"
                        aria-pressed={selected?.startAt === slot.startAt}
                        variant={selected?.startAt === slot.startAt ? "default" : "outline"}
                        className="rounded-full px-4"
                        onClick={() => setSelected(slot)}
                      >
                        {slot.time}
                      </Button>
                    ))}
                  </div>
                ) : null}
              </div>
            </>
          )}

          {note && <p className="px-5 text-sm text-muted-foreground">{note}</p>}
          {error && <p role="alert" className="px-5 text-sm text-destructive">{error}</p>}

          <div className="px-5">
            <Button type="button" className="w-full rounded-full" disabled={!selected || pending} onClick={handleConfirm}>
              {pending ? t("confirming") : t("confirm")}
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
