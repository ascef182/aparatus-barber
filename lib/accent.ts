/**
 * Acentos do design system (ver app/globals.css). O escolhido fica no atributo
 * data-accent do <html>; "forest" é o padrão e não usa atributo.
 */
export const ACCENTS = [
  { id: "forest", hex: "#1d7347" },
  { id: "ocean", hex: "#1f4fa8" },
  { id: "teal", hex: "#0f766e" },
  { id: "ember", hex: "#b1491d" },
] as const;

export type AccentId = (typeof ACCENTS)[number]["id"];

export const DEFAULT_ACCENT: AccentId = "forest";
export const ACCENT_STORAGE_KEY = "bladiq-accent";
export const ACCENT_EVENT = "bladiq-accent-change";

export function isAccentId(value: unknown): value is AccentId {
  return ACCENTS.some((accent) => accent.id === value);
}

/** Script inline que roda antes da primeira pintura (evita piscar na cor
 *  padrão). Constante estática: nenhum dado do usuário entra na string, e só
 *  ids da lista são aplicados. A CSP do projeto já permite script inline. */
export const ACCENT_INIT_SCRIPT = `try{var a=localStorage.getItem(${JSON.stringify(ACCENT_STORAGE_KEY)});if(${JSON.stringify(
  ACCENTS.map((accent) => accent.id).filter((id) => id !== DEFAULT_ACCENT),
)}.indexOf(a)>-1)document.documentElement.setAttribute("data-accent",a)}catch(e){}`;

export function readAccent(): AccentId {
  const current = document.documentElement.getAttribute("data-accent");
  return isAccentId(current) ? current : DEFAULT_ACCENT;
}

export function writeAccent(id: AccentId): void {
  if (id === DEFAULT_ACCENT) document.documentElement.removeAttribute("data-accent");
  else document.documentElement.setAttribute("data-accent", id);
  try {
    localStorage.setItem(ACCENT_STORAGE_KEY, id);
  } catch {
    // Armazenamento bloqueado (modo privado): o acento vale só nesta sessão.
  }
  window.dispatchEvent(new Event(ACCENT_EVENT));
}
