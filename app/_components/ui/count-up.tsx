"use client";

import { useEffect, useRef, useState } from "react";
import { animate, useReducedMotion } from "motion/react";
import { E_OUT } from "@/lib/motion";

/** Anima de 0 até `to` (ou do valor atual até o novo) como no template. O
 *  atraso inicial só vale na primeira animação; mudanças seguintes são imediatas. */
export function useCountUp(to: number, { duration = 1.4, delay = 0.4 }: { duration?: number; delay?: number } = {}) {
  const reduce = useReducedMotion();
  const [value, setValue] = useState(reduce ? to : 0);
  const current = useRef(reduce ? to : 0);
  const first = useRef(true);

  useEffect(() => {
    // Movimento reduzido: não anima, e o retorno abaixo já usa `to` direto
    // (sem setState dentro do efeito).
    if (reduce) {
      current.current = to;
      return;
    }
    const controls = animate(current.current, to, {
      duration,
      delay: first.current ? delay : 0,
      ease: E_OUT,
      onUpdate: (x) => {
        current.current = x;
        setValue(x);
      },
    });
    first.current = false;
    return () => controls.stop();
  }, [to, reduce, duration, delay]);

  return reduce ? to : value;
}

/** Número animado. `format` recebe o valor intermediário (ex.: centavos). */
export function CountUp({
  value,
  format = (v: number) => String(Math.round(v)),
}: {
  value: number;
  format?: (value: number) => string;
}) {
  return <>{format(useCountUp(value))}</>;
}
