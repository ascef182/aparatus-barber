"use client";

import { MotionConfig } from "motion/react";

/** Faz toda animação do motion/react respeitar prefers-reduced-motion. */
export function MotionProvider({ children }: { children: React.ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}
