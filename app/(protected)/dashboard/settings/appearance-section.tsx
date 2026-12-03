"use client";

import { useRef, useSyncExternalStore } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, Moon, Sun, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useTheme } from "next-themes";
import { ACCENTS, ACCENT_EVENT, DEFAULT_ACCENT, readAccent, writeAccent, type AccentId } from "@/lib/accent";
import { E_OUT } from "@/lib/motion";
import { cn } from "@/lib/utils";

type Option<T extends string> = { id: T; label: string; hex?: string; icon?: LucideIcon };

/** Grupo de rádios em pílulas, com navegação por setas (padrão ARIA radiogroup). */
function RadioPills<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: Option<T>[];
  value: T | undefined;
  onChange: (value: T) => void;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const current = options.findIndex((option) => option.id === value);

  const onKey = (event: React.KeyboardEvent, index: number) => {
    const steps: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    const step = steps[event.key];
    const next =
      step !== undefined ? (index + step + options.length) % options.length : event.key === "Home" ? 0 : event.key === "End" ? options.length - 1 : -1;
    if (next < 0) return;
    event.preventDefault();
    onChange(options[next]!.id);
    refs.current[next]?.focus();
  };

  return (
    <div>
      <p className="text-[13.5px] font-semibold text-muted-foreground">{label}</p>
      <div role="radiogroup" aria-label={label} className="mt-3 flex flex-wrap gap-2.5">
        {options.map((option, index) => {
          const on = index === current;
          const Icon = option.icon;
          return (
            <button
              key={option.id}
              ref={(el) => {
                refs.current[index] = el;
              }}
              type="button"
              role="radio"
              aria-checked={on}
              tabIndex={on || (current < 0 && index === 0) ? 0 : -1}
              onClick={() => onChange(option.id)}
              onKeyDown={(event) => onKey(event, index)}
              className={cn(
                "fy-focus inline-flex h-11 items-center gap-2.5 rounded-full text-[14.5px] font-medium transition-[background-color,box-shadow,color] duration-300",
                option.hex || Icon ? "pr-4 pl-2" : "px-5",
                on
                  ? "bg-[var(--fy-soft)] text-foreground shadow-[inset_0_0_0_2px_var(--fy-600)]"
                  : "bg-muted text-muted-foreground shadow-[inset_0_0_0_1.5px_var(--border)] hover:text-foreground",
              )}
            >
              {option.hex ? (
                <span className="relative grid size-7 flex-none place-items-center rounded-full text-white" style={{ background: option.hex }}>
                  <AnimatePresence initial={false}>
                    {on ? (
                      <motion.span
                        key="check"
                        initial={{ opacity: 0, scale: 0.7 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.7 }}
                        transition={{ duration: 0.35, ease: E_OUT }}
                        className="grid"
                      >
                        <Check className="size-4" strokeWidth={2.6} aria-hidden="true" />
                      </motion.span>
                    ) : null}
                  </AnimatePresence>
                </span>
              ) : Icon ? (
                <span className={cn("grid size-7 flex-none place-items-center rounded-full transition-colors duration-300", on ? "fy-primary" : "bg-card")}>
                  <Icon className="size-4" strokeWidth={2} aria-hidden="true" />
                </span>
              ) : null}
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function subscribeAccent(callback: () => void) {
  window.addEventListener(ACCENT_EVENT, callback);
  return () => window.removeEventListener(ACCENT_EVENT, callback);
}
const subscribeNoop = () => () => {};

export function AppearanceSection() {
  const t = useTranslations("dashboard.settings");
  const { theme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(subscribeNoop, () => true, () => false);
  const accent = useSyncExternalStore(subscribeAccent, readAccent, () => DEFAULT_ACCENT);

  return (
    <div className="grid gap-7">
      <div>
        <h2 className="text-[20px] font-semibold tracking-[-0.02em]">{t("appearanceTitle")}</h2>
        <p className="mt-0.5 text-[14px] text-muted-foreground">{t("appearanceDescription")}</p>
      </div>
      <RadioPills<"light" | "dark">
        label={t("themeLabel")}
        value={mounted ? (theme === "dark" ? "dark" : "light") : undefined}
        onChange={setTheme}
        options={[
          { id: "light", label: t("themeLight"), icon: Sun },
          { id: "dark", label: t("themeDark"), icon: Moon },
        ]}
      />
      <RadioPills<AccentId>
        label={t("accentLabel")}
        value={accent}
        onChange={writeAccent}
        options={ACCENTS.map((item) => ({ id: item.id, hex: item.hex, label: t(`accent${item.id}`) }))}
      />
      <p className="text-[13px] text-[var(--fy-faint)]">{t("accentNote")}</p>
    </div>
  );
}
