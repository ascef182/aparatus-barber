import { getTranslations } from "next-intl/server";
import { Camera, Flower2, Hand, Scissors, Sparkles, UserRound } from "lucide-react";
import { Reveal } from "./reveal";
import { TwoToneTitle } from "./two-tone-title";

const AUDIENCE = [
  { key: "a1", icon: Scissors },
  { key: "a2", icon: Sparkles },
  { key: "a3", icon: Hand },
  { key: "a4", icon: UserRound },
  { key: "a5", icon: Flower2 },
  { key: "a6", icon: Camera },
] as const;

export async function AudienceSection() {
  const t = await getTranslations("landing.audience");

  return (
    <section id="audience" className="scroll-mt-28 px-4 py-20 sm:px-8">
      <div className="mx-auto max-w-7xl">
        <Reveal className="mx-auto max-w-3xl text-center">
          <TwoToneTitle lead={t("titleLead")} tail={t("titleTail")} />
          <p className="mx-auto mt-4 max-w-xl text-[16px] leading-relaxed text-muted-foreground">{t("subtitle")}</p>
        </Reveal>
        <ul className="mt-12 flex flex-wrap justify-center gap-3">
          {AUDIENCE.map(({ key, icon: Icon }, i) => (
            <li key={key}>
              <Reveal delay={i * 0.05}>
                <span className="inline-flex items-center gap-2.5 rounded-full bg-muted py-2 pr-5 pl-2 text-[15px] font-medium ring-1 ring-[var(--border)]">
                  <span className="grid size-9 place-items-center rounded-full bg-card text-[var(--fy-mark)] shadow-[var(--fy-shadow)]">
                    <Icon className="size-[18px]" strokeWidth={1.8} aria-hidden="true" />
                  </span>
                  {t(key)}
                </span>
              </Reveal>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
