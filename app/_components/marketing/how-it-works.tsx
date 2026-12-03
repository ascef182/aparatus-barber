import { getTranslations } from "next-intl/server";
import { CalendarCheck, Link2, Scissors, UserPlus } from "lucide-react";
import { Reveal } from "./reveal";
import { TwoToneTitle } from "./two-tone-title";

const STEPS = [
  { key: "s1", icon: UserPlus },
  { key: "s2", icon: Scissors },
  { key: "s3", icon: Link2 },
  { key: "s4", icon: CalendarCheck },
] as const;

/** "Caminho em 4 passos" da referência: rótulo do passo sobre uma linha, card
 *  com título em duas cores, texto e um ícone no canto. */
export async function HowItWorks() {
  const t = await getTranslations("landing.howItWorks");

  return (
    <section id="how-it-works" className="scroll-mt-28 px-4 py-20 sm:px-8">
      <div className="mx-auto max-w-7xl">
        <Reveal className="mx-auto max-w-3xl text-center">
          <TwoToneTitle lead={t("titleLead")} tail={t("titleTail")} />
          <p className="mx-auto mt-4 max-w-xl text-[16px] leading-relaxed text-muted-foreground">{t("subtitle")}</p>
        </Reveal>

        <ol className="relative mt-14 grid gap-x-4 gap-y-8 md:grid-cols-2 lg:grid-cols-4">
          <span aria-hidden="true" className="absolute top-3 right-0 left-0 hidden h-px bg-[var(--border)] lg:block" />
          {STEPS.map(({ key, icon: Icon }, i) => (
            <li key={key} className="relative">
              <Reveal delay={i * 0.08} className="h-full">
                <span className="fy-primary relative inline-block rounded-md px-2.5 py-1 text-[12px] font-semibold">{t("step", { number: i + 1 })}</span>
                <div className="mt-4 flex h-[calc(100%-2.5rem)] flex-col rounded-[20px] bg-card p-5 shadow-[var(--fy-shadow)] ring-1 ring-[var(--border)] transition-transform duration-300 hover:-translate-y-1">
                  <h3 className="text-[17px] leading-snug font-semibold tracking-[-0.02em]">
                    {t(`${key}.lead`)} <span className="text-[var(--fy-title-soft)]">{t(`${key}.tail`)}</span>
                  </h3>
                  <p className="mt-2.5 text-[15px] leading-relaxed text-[var(--fy-body)]">{t(`${key}.body`)}</p>
                  <span className="mt-auto grid size-11 place-items-center self-end rounded-xl bg-[var(--fy-soft)] pt-0 text-[var(--fy-text)] shadow-[inset_0_0_0_1px_var(--border)]">
                    <Icon className="size-5" strokeWidth={1.8} aria-hidden="true" />
                  </span>
                </div>
              </Reveal>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
