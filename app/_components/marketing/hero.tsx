import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Check } from "lucide-react";
import { Button } from "@/app/_components/ui/button";
import { getRootUrl } from "@/lib/tenant-host";
import { HeroScreenshot } from "./hero-screenshot";
import { Reveal } from "./reveal";
import { TwoToneTitle } from "./two-tone-title";

/**
 * Ritmo do bloco de texto (docs/DESIGN-RULES.md, seção 6), em grade de 8px:
 * título → subtítulo 24px · subtítulo → botões 32px · botões → nota 20px.
 * Tudo alinhado à esquerda, subtítulo com medida de leitura de 36rem.
 * Os data-hero existem para o teste E2E medir esses espaçamentos.
 */
export async function Hero() {
  const t = await getTranslations("landing.hero");

  return (
    <section id="product" className="relative scroll-mt-28 px-4 pt-20 pb-24 sm:px-8 sm:pt-28 lg:pt-32">
      <div className="mx-auto max-w-7xl">
        <div className="flex flex-col items-start">
          <Reveal>
            <TwoToneTitle as="h1" tone="accent" lead={t("titleAccent")} tail={t("titleRest")} className="max-w-4xl" />
          </Reveal>
          <Reveal delay={0.08} className="mt-6">
            <p data-hero="subtitle" className="max-w-[36rem] text-[18px] leading-[1.65] text-pretty text-[var(--fy-body)]">
              {t("subtitle")}
            </p>
          </Reveal>
          <Reveal delay={0.16} className="mt-8">
            <div data-hero="actions" className="flex flex-col gap-3 sm:flex-row">
              <Button asChild size="lg" className="w-full sm:w-auto">
                <Link href={getRootUrl("/sign-up")}>{t("ctaPrimary")}</Link>
              </Button>
              <Button asChild size="lg" variant="outline" className="w-full sm:w-auto">
                <a href="#how-it-works">{t("ctaSecondary")}</a>
              </Button>
            </div>
          </Reveal>
          <Reveal delay={0.2} className="mt-5">
            <p data-hero="note" className="flex max-w-[36rem] items-start gap-2 text-[14px] leading-snug text-pretty text-[var(--fy-body)]">
              <Check className="mt-px size-4 flex-none text-[var(--fy-700)]" strokeWidth={2.4} aria-hidden="true" />
              {t("note")}
            </p>
          </Reveal>
        </div>
        <Reveal delay={0.24}>
          <HeroScreenshot />
        </Reveal>
      </div>
    </section>
  );
}
