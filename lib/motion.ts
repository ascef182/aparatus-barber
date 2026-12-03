import type { Variants } from "motion/react";

/**
 * Sistema de movimento do design system Fernly.
 * Curvas e variants copiados do template para que o ritmo das animações seja
 * idêntico em todo o produto.
 */
export type Bezier = [number, number, number, number];

export const E_OUT: Bezier = [0.22, 1, 0.36, 1];
export const E_P4: Bezier = [0.16, 1, 0.3, 1];
export const E_IN: Bezier = [0.4, 0, 1, 1];
export const E_INOUT: Bezier = [0.65, 0, 0.35, 1];

/** Container de uma página: cascata dos filhos na entrada, saída suave. */
export const viewV: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.07, delayChildren: 0.12 } },
  exit: { opacity: 0, y: 14, transition: { duration: 0.22, ease: E_IN } },
};

/** Card que sobe e aparece. */
export const cardV: Variants = {
  hidden: { opacity: 0, y: 36, scale: 0.985 },
  show: { opacity: 1, y: 0, scale: 1, transition: { duration: 0.85, ease: E_OUT } },
};

/** Elemento leve (subtítulo, ações do cabeçalho). */
export const fileV: Variants = {
  hidden: { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0, transition: { duration: 0.55, ease: E_OUT } },
};

/** Linha de lista que entra pela direita, com atraso por índice (custom). */
export const rowV: Variants = {
  hidden: { opacity: 0, x: 18 },
  show: (i: number) => ({
    opacity: 1,
    x: 0,
    transition: { duration: 0.55, ease: E_OUT, delay: 0.55 + i * 0.045 },
  }),
};

/** Mola sem quique usada em pílulas, badges e popovers. */
export const SPRING = { type: "spring", bounce: 0, duration: 0.45 } as const;
