"use client";

import { useId } from "react";
import { motion } from "motion/react";
import { E_INOUT } from "@/lib/motion";
import { useCountUp } from "./count-up";

export type GaugeSegment = {
  key: string;
  value: number;
  /** Cor de preenchimento (token CSS). Ignorada quando `hatch` é true. */
  color?: string;
  /** Preenche com a hachura do template (itens ainda sem resultado). */
  hatch?: boolean;
};

const ARC = "M32 120a98 98 0 0 1 196 0";

/** Gauge semicircular do template. Os segmentos dividem o arco em partes
 *  proporcionais ao valor de cada um; o número central anima de 0 até
 *  `percent`. Com total zero mostra só a trilha vazia. */
export function Gauge({
  segments,
  percent,
  caption,
}: {
  segments: GaugeSegment[];
  percent: number;
  caption: string;
}) {
  const rawId = useId();
  const patternId = `gauge-hatch-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const animated = useCountUp(Math.round(percent), { duration: 1.3, delay: 0.5 });
  const total = segments.reduce((sum, segment) => sum + segment.value, 0);

  const share = (value: number) => (total ? (value / total) * 100 : 0);
  const arcs = segments.map((segment, index) => ({
    ...segment,
    length: share(segment.value),
    // Cada arco começa onde os anteriores terminam.
    offset: -share(segments.slice(0, index).reduce((sum, previous) => sum + previous.value, 0)),
  }));

  return (
    <div className="relative mx-auto mt-3 grid w-full max-w-[290px] flex-1 place-items-end">
      <svg viewBox="0 0 260 142" className="h-auto w-full overflow-visible" aria-hidden="true">
        <defs>
          <pattern id={patternId} patternUnits="userSpaceOnUse" width="8" height="8">
            <rect width="8" height="8" style={{ fill: "var(--card)" }} />
            <path d="M-2 2l4-4M0 8l8-8M6 10l4-4" style={{ stroke: "var(--fy-hatch)", strokeWidth: 2 }} />
          </pattern>
        </defs>
        <path d={ARC} pathLength={100} fill="none" strokeWidth={44} strokeLinecap="round" style={{ stroke: "var(--muted)" }} />
        {[...arcs].reverse().map((arc, index) => (
          <motion.path
            key={arc.key}
            d={ARC}
            pathLength={100}
            fill="none"
            strokeWidth={44}
            strokeLinecap="round"
            style={{ stroke: arc.hatch ? `url(#${patternId})` : arc.color }}
            initial={{ strokeDasharray: "0 100", strokeDashoffset: 0, opacity: 0 }}
            animate={{ strokeDasharray: `${arc.length} 100`, strokeDashoffset: arc.offset, opacity: arc.length < 0.5 ? 0 : 1 }}
            transition={{ duration: 1.3, ease: E_INOUT, delay: 0.45 + (arcs.length - 1 - index) * 0.08 }}
          />
        ))}
      </svg>
      <p className="absolute inset-x-0 bottom-0 grid justify-items-center">
        <span className="text-[44px] leading-none font-semibold tracking-[-0.05em] xl:text-[48px]">{total ? `${Math.round(animated)}%` : "—"}</span>
        <span className="mt-1 text-[13px] text-muted-foreground">{caption}</span>
      </p>
    </div>
  );
}
