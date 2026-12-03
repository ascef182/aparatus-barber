import { cn } from "@/lib/utils";

/**
 * Título em duas cores, como na referência de design da landing:
 * - tone="accent" (hero): início na cor de acento, resto em tinta escura;
 * - tone="muted" (seções): início em tinta escura, resto em cinza.
 * Os dois trechos vêm de textos separados (traduzíveis), nunca de uma frase
 * cortada no meio por código.
 */
export function TwoToneTitle({
  lead,
  tail,
  tone = "muted",
  as: Tag = "h2",
  className,
  id,
}: {
  lead: string;
  tail: string;
  tone?: "accent" | "muted";
  as?: "h1" | "h2" | "h3";
  className?: string;
  id?: string;
}) {
  return (
    <Tag
      id={id}
      className={cn(
        "font-semibold tracking-[-0.04em] text-balance",
        Tag === "h1" ? "text-[40px] leading-[1.04] sm:text-5xl lg:text-[58px]" : "text-3xl leading-[1.1] md:text-[42px]",
        className,
      )}
    >
      <span className={tone === "accent" ? "text-[var(--fy-mark)]" : "text-foreground"}>{lead}</span>{" "}
      <span className={tone === "accent" ? "text-foreground" : "text-[var(--fy-title-soft)]"}>{tail}</span>
    </Tag>
  );
}
