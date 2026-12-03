"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { useAnimate, useReducedMotion } from "motion/react";
import { E_INOUT, E_OUT } from "@/lib/motion";
import { cn } from "@/lib/utils";

// `icon` é um elemento já renderizado (ex.: <Users className="size-4" />),
// não a função do componente: Server Components não podem passar
// referências de componente para Client Components, só JSX já resolvido.
export type NavGroupId = "menu" | "general";
export type NavItem = { href: string; label: string; icon: ReactNode; group: NavGroupId };
export type NavGroupLabels = Record<NavGroupId, string>;

// Rotas de índice: sem exact-match, "/dashboard" ficaria ativo em toda sub-rota.
const INDEX_ROUTES = new Set(["/dashboard", "/account"]);

export function isNavActive(pathname: string, href: string) {
  if (INDEX_ROUTES.has(href)) return pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
}

const GROUP_ORDER: NavGroupId[] = ["menu", "general"];

/** Menu lateral com o indicador deslizante do template: uma barra de 5px que
 *  desliza até o item ativo (e some quando nenhum item corresponde à rota). */
export function SidebarNav({ items, groupLabels }: { items: NavItem[]; groupLabels: NavGroupLabels }) {
  const pathname = usePathname();
  const reduce = useReducedMotion();
  const [scope, run] = useAnimate<HTMLSpanElement>();
  const refs = useRef<Record<string, HTMLAnchorElement | null>>({});
  const lastY = useRef<number | null>(null);

  const activeHref = items.find((item) => isNavActive(pathname, item.href))?.href ?? null;

  useLayoutEffect(() => {
    const rail = scope.current;
    const el = activeHref ? refs.current[activeHref] : null;
    if (!rail) return;
    if (!el) {
      run(rail, { opacity: 0 }, { duration: 0.2 });
      return;
    }
    const y = el.offsetTop + (el.offsetHeight - 40) / 2;
    if (lastY.current === null || reduce) {
      run(rail, { y, opacity: 1 }, { duration: 0 });
      if (lastY.current === null && !reduce) run(rail, { scaleY: [0, 1] }, { duration: 0.6, delay: 0.45, ease: E_OUT });
    } else {
      run(rail, { y, opacity: 1 }, { duration: 0.5, ease: E_INOUT });
    }
    lastY.current = y;
  }, [activeHref, reduce, run, scope]);

  return (
    <div className="relative mt-8">
      <span
        ref={scope}
        aria-hidden="true"
        className="pointer-events-none absolute left-0 top-0 z-[1] h-10 w-[5px] origin-center rounded-r-md bg-[var(--fy-700)] opacity-0"
      />
      {GROUP_ORDER.map((groupId, gi) => {
        const groupItems = items.filter((item) => item.group === groupId);
        if (groupItems.length === 0) return null;
        return (
          <nav key={groupId} aria-labelledby={groupLabels[groupId] ? `dash-nav-${groupId}` : undefined} className={gi ? "mt-5" : ""}>
            {groupLabels[groupId] ? (
              <p
                id={`dash-nav-${groupId}`}
                className="px-7 pb-3 text-xs font-medium uppercase tracking-[0.06em] text-[var(--fy-faint)]"
              >
                {groupLabels[groupId]}
              </p>
            ) : null}
            <ul>
              {groupItems.map((item) => {
                const active = item.href === activeHref;
                return (
                  <li key={item.href}>
                    <Link
                      ref={(el) => {
                        refs.current[item.href] = el;
                      }}
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "fy-focus-in relative flex w-full items-center gap-3.5 px-7 py-2.5 text-left text-base transition-colors duration-200 [&_svg]:size-[22px] [&_svg]:shrink-0",
                        active ? "font-semibold text-foreground" : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <span className={cn("grid place-items-center transition-colors", active && "text-[var(--fy-mark)]")}>
                        {item.icon}
                      </span>
                      <span className="truncate">{item.label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>
        );
      })}
    </div>
  );
}
