"use client";

import Link from "next/link";
import { motion } from "motion/react";
import { ArrowUpRight, ChevronDown, ChevronUp } from "lucide-react";
import { cardV, E_OUT } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { Card } from "./card";
import { CountUp } from "./count-up";

/** Card que sobe e aparece (cardV) e, opcionalmente, flutua no hover. Deve
 *  estar dentro de um motion.* com initial="hidden" animate="show". */
export const MotionCard = motion.create(Card);

export function TrendChip({ value }: { value: number | null }) {
  // Sem base anterior (null) ou sem variação: não mostra o chip.
  if (value === null || Math.round(value * 100) === 0) return null;
  const positive = value >= 0;
  const Icon = positive ? ChevronUp : ChevronDown;
  return (
    <span className="inline-flex items-center gap-px rounded-[5px] px-1 text-[10.5px] leading-4 shadow-[inset_0_0_1px_currentColor,inset_0_0_0_1px_currentColor]">
      {Math.abs(Math.round(value * 100))}%
      <Icon className="size-2.5" strokeWidth={2.6} aria-hidden="true" />
    </span>
  );
}

/** Card de KPI do template: título, botão ArrowUpRight que gira 45° no hover,
 *  número grande animado e variação. `hero` usa o gradiente do acento. */
export function StatCard({
  title,
  value,
  format,
  trend,
  hero,
  href,
  openLabel,
  note,
  className,
}: {
  title: string;
  value: number;
  format?: (value: number) => string;
  trend?: number | null;
  hero?: boolean;
  href: string;
  openLabel: string;
  note?: string;
  className?: string;
}) {
  return (
    <MotionCard
      variants={cardV}
      whileHover={{ y: -4, transition: { duration: 0.45, ease: E_OUT } }}
      aria-label={title}
      className={cn("@container relative min-h-[150px] min-w-0 gap-0 px-[18px] sm:px-5 xl:min-h-[164px]", hero && "fy-hero", className)}
    >
      <div className="flex items-start justify-between gap-2.5">
        <h2 className="text-[14.5px] font-medium tracking-[-0.015em] sm:text-[16.5px]">{title}</h2>
        <Link
          href={href}
          aria-label={`${openLabel}: ${title}`}
          className={cn(
            "fy-focus relative z-[1] grid size-[30px] flex-none place-items-center rounded-full transition-[transform,background-color,color] duration-300 [transition-timing-function:cubic-bezier(.22,1,.36,1)] hover:rotate-45 sm:size-[38px]",
            hero
              ? "bg-[#f1f8f3] text-[var(--fy-950)] hover:bg-[var(--fy-400)]"
              : "shadow-[inset_0_0_0_1.5px_currentColor] hover:bg-foreground hover:text-card",
          )}
        >
          <ArrowUpRight className="size-4 sm:size-5" />
        </Link>
      </div>
      {/* Fluido pela largura do card (cqw): valores longos como R$ 53.400 encolhem em vez de virarem "R$ 5…". */}
      <p className="mb-2 mt-auto truncate pt-3 text-[clamp(26px,15cqw,44px)] leading-none font-semibold tracking-[-0.04em]">
        <CountUp value={value} format={format} />
      </p>
      <p className={cn("flex min-h-4 items-center gap-2 text-[11.5px] sm:text-[13px]", hero ? "text-[#b9e6cb]" : "text-muted-foreground")}>
        <TrendChip value={trend ?? null} />
        {note}
      </p>
    </MotionCard>
  );
}
