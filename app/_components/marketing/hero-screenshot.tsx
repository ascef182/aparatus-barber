import Image from "next/image";
import { getLocale, getTranslations } from "next-intl/server";

/**
 * Capturas de tela REAIS do produto (public/landing/*.png), tiradas do app com
 * dados de exemplo por `pnpm landing:screenshots`. Nunca uma ilustração que
 * finge ser a interface: se a tela mudar, rode o script de novo.
 */
export async function HeroScreenshot() {
  const t = await getTranslations("landing.hero.mockup");
  const lang = (await getLocale()) === "en" ? "en" : "pt";

  return (
    <figure className="relative mx-auto mt-16 max-w-6xl sm:mt-20">
      <div className="relative rounded-[30px] bg-[var(--fy-950)] p-2 shadow-[0_50px_90px_-40px_color-mix(in_srgb,var(--fy-950)_75%,transparent)] sm:p-2.5">
        <figcaption className="absolute -top-3 right-8 z-10 rounded-full bg-card px-3 py-1 text-[12px] font-semibold text-[var(--fy-body)] shadow-[var(--fy-shadow)] ring-1 ring-[var(--border)]">
          {t("badge")}
        </figcaption>
        <div className="relative overflow-hidden rounded-[24px] bg-muted">
          <Image
            src={`/landing/dashboard-${lang}.png`}
            alt={t("altDashboard")}
            width={2560}
            height={1600}
            priority
            sizes="(min-width: 1280px) 1152px, 100vw"
            className="h-auto w-full"
          />
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-card/70 to-transparent" />
        </div>
      </div>

      <div className="absolute -right-3 -bottom-8 hidden w-[44%] rounded-[22px] bg-[var(--fy-950)] p-1.5 shadow-[var(--fy-pop)] md:block lg:-right-10">
        <div className="overflow-hidden rounded-[17px]">
          <Image src={`/landing/agenda-board-${lang}.png`} alt={t("altBoard")} width={2560} height={1600} sizes="(min-width: 1280px) 500px, 44vw" className="h-auto w-full" />
        </div>
      </div>
    </figure>
  );
}
