"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Ellipsis, X } from "lucide-react";
import { SPRING } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { isNavActive, type NavGroupLabels, type NavItem } from "./sidebar-nav";

const MAIN_COUNT = 3;

/** Tab bar flutuante do template (< lg): três destinos principais e um
 *  botão "Mais" que abre uma folha com o restante do menu. */
export function MobileNav({
  items,
  groupLabels,
  navLabel,
  moreLabel,
  closeLabel,
}: {
  items: NavItem[];
  groupLabels: NavGroupLabels;
  navLabel: string;
  moreLabel: string;
  closeLabel: string;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [openedForPathname, setOpenedForPathname] = useState(pathname);
  const moreRef = useRef<HTMLButtonElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const sheetId = useId();

  // Fecha a folha ao navegar (ajuste de estado na renderização, sem useEffect).
  if (pathname !== openedForPathname) {
    setOpenedForPathname(pathname);
    if (open) setOpen(false);
  }

  const main = items.slice(0, MAIN_COUNT);
  const rest = items.slice(MAIN_COUNT);
  const moreActive = rest.some((item) => isNavActive(pathname, item.href));

  useEffect(() => {
    if (!open) return;
    sheetRef.current?.querySelector<HTMLElement>("a")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        moreRef.current?.focus();
      }
    };
    const mq = window.matchMedia("(min-width: 1024px)");
    const onWide = () => {
      if (mq.matches) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    mq.addEventListener("change", onWide);
    return () => {
      document.removeEventListener("keydown", onKey);
      mq.removeEventListener("change", onWide);
    };
  }, [open]);

  const close = () => {
    setOpen(false);
    moreRef.current?.focus();
  };

  const cell = (on: boolean) =>
    cn(
      "fy-focus-in relative flex h-14 w-full flex-col items-center justify-center gap-1 rounded-full text-[11.5px] leading-none font-semibold transition-colors sm:text-[12.5px]",
      on ? "text-[#f2f8f4]" : "text-muted-foreground hover:text-foreground",
    );
  const pill = (
    <motion.span layoutId="dash-tab-pill" className="fy-primary absolute inset-0 rounded-full" transition={SPRING} />
  );

  return (
    <div className="lg:hidden">
      <AnimatePresence>
        {open ? (
          <motion.button
            key="scrim"
            type="button"
            tabIndex={-1}
            aria-label={closeLabel}
            onClick={close}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[39] cursor-default bg-[rgb(13_24_17/0.32)] backdrop-blur-[2px]"
          />
        ) : null}
      </AnimatePresence>

      <AnimatePresence>
        {open ? (
          <motion.div
            key="sheet"
            ref={sheetRef}
            id={sheetId}
            role="dialog"
            aria-modal="true"
            aria-label={moreLabel}
            initial={{ opacity: 0, y: 16, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.98, transition: { duration: 0.16 } }}
            transition={SPRING}
            className="fixed inset-x-4 bottom-[calc(92px+env(safe-area-inset-bottom))] z-[41] mx-auto max-w-[360px] origin-bottom-right rounded-[22px] bg-card p-2.5 shadow-[var(--fy-pop)]"
          >
            <div className="flex items-center justify-between px-2.5 pb-1 pt-1">
              <p className="text-[15px] font-semibold">{moreLabel}</p>
              <button
                type="button"
                onClick={close}
                aria-label={closeLabel}
                className="fy-focus grid size-9 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="size-[18px]" />
              </button>
            </div>
            {(["menu", "general"] as const).map((groupId) => {
              const groupItems = rest.filter((item) => item.group === groupId);
              if (groupItems.length === 0) return null;
              return (
                <nav key={groupId} aria-labelledby={groupLabels[groupId] ? `${sheetId}-${groupId}` : undefined} className="mt-1">
                  {groupLabels[groupId] ? (
                    <p
                      id={`${sheetId}-${groupId}`}
                      className="px-3 pb-1.5 pt-2 text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--fy-faint)]"
                    >
                      {groupLabels[groupId]}
                    </p>
                  ) : null}
                  <ul className="grid gap-0.5">
                    {groupItems.map((item) => {
                      const on = isNavActive(pathname, item.href);
                      return (
                        <li key={item.href}>
                          <Link
                            href={item.href}
                            aria-current={on ? "page" : undefined}
                            className={cn(
                              "fy-focus-in flex h-12 w-full items-center gap-3 rounded-[14px] px-3 text-left text-[15px] transition-colors [&_svg]:size-5 [&_svg]:flex-none",
                              on
                                ? "bg-[var(--fy-soft)] font-semibold text-foreground"
                                : "text-muted-foreground hover:bg-muted hover:text-foreground",
                            )}
                          >
                            <span className={cn("grid place-items-center", on && "text-[var(--fy-mark)]")}>{item.icon}</span>
                            {item.label}
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </nav>
              );
            })}
          </motion.div>
        ) : null}
      </AnimatePresence>

      <nav
        aria-label={navLabel}
        className="fixed inset-x-0 bottom-3 z-40 flex justify-center px-4 pb-[env(safe-area-inset-bottom)]"
      >
        <ul className="grid w-full max-w-[360px] grid-cols-4 gap-1 rounded-full bg-card p-1.5 shadow-[0_0_0_1px_var(--border),0_18px_40px_-14px_rgb(19_26_21/0.35)]">
          {main.map((item) => {
            const on = isNavActive(pathname, item.href);
            return (
              <li key={item.href}>
                <Link href={item.href} aria-current={on ? "page" : undefined} className={cn(cell(on), "[&_svg]:size-5")}>
                  {on ? pill : null}
                  <span className="relative grid place-items-center">{item.icon}</span>
                  <span className="relative max-w-full truncate px-1">{item.label}</span>
                </Link>
              </li>
            );
          })}
          <li>
            <button
              ref={moreRef}
              type="button"
              aria-haspopup="dialog"
              aria-expanded={open}
              aria-controls={open ? sheetId : undefined}
              onClick={() => setOpen((o) => !o)}
              className={cell(moreActive)}
            >
              {moreActive ? pill : null}
              <Ellipsis className="relative size-5" strokeWidth={1.8} />
              <span className="relative">{moreLabel}</span>
            </button>
          </li>
        </ul>
      </nav>
    </div>
  );
}
