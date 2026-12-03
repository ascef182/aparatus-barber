"use client";

import { createContext, useContext } from "react";

/** "Agora" do servidor (ISO), para as regras de prazo dos cartões da agenda
 *  (remarcar/cancelar) não dependerem do relógio do navegador nem divergirem
 *  entre o SSR e a hidratação. */
export const AgendaNowContext = createContext<string | null>(null);

export function useAgendaNow(): string {
  return useContext(AgendaNowContext) ?? new Date().toISOString();
}
