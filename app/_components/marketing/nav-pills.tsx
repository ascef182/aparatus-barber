"use client";

import { useEffect, useState } from "react";
import { motion } from "motion/react";
import { SPRING } from "@/lib/motion";
import { cn } from "@/lib/utils";

export type NavLink = { id: string; label: string };

/** Pílulas de navegação da landing. A pílula de acento acompanha a seção que
 *  está na faixa central da tela enquanto o visitante rola (IntersectionObserver),
 *  e cada item é um link âncora comum, que funciona também sem JavaScript. */
export function NavPills({ links, ariaLabel }: { links: NavLink[]; ariaLabel: string }) {
  const [active, setActive] = useState(links[0]?.id ?? "");

  useEffect(() => {
    const targets = links.map((link) => document.getElementById(link.id)).filter((el): el is HTMLElement => el !== null);
    if (targets.length === 0) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) setActive(entry.target.id);
        }
      },
      // Só conta a seção que cruza uma faixa fina no meio da tela.
      { rootMargin: "-40% 0px -55% 0px", threshold: 0 },
    );
    targets.forEach((target) => observer.observe(target));
    return () => observer.disconnect();
  }, [links]);

  return (
    <nav aria-label={ariaLabel} className="hidden items-center gap-0.5 rounded-full bg-muted p-1 lg:flex">
      {links.map((link) => {
        const on = link.id === active;
        return (
          <a
            key={link.id}
            href={`#${link.id}`}
            aria-current={on ? "location" : undefined}
            className={cn(
              "fy-focus-in relative rounded-full px-4 py-2 text-sm font-medium whitespace-nowrap transition-colors",
              on ? "text-[#f2f8f4]" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {on ? <motion.span layoutId="landing-nav-pill" className="fy-primary absolute inset-0 rounded-full" transition={SPRING} /> : null}
            <span className="relative">{link.label}</span>
          </a>
        );
      })}
    </nav>
  );
}
