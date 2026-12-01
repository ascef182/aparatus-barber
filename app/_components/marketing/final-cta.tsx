import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { getRootUrl } from "@/lib/tenant-host";
import { Reveal } from "./reveal";

export async function FinalCta() {
  const t = await getTranslations("landing.finalCta");

  return (
    <section className="px-4 pb-6 sm:px-8 sm:pb-8">
      <Reveal className="fy-swirl mx-auto flex max-w-7xl flex-col items-center gap-5 rounded-[32px] px-6 py-16 text-center sm:py-20">
        <h2 className="max-w-2xl text-3xl leading-[1.1] font-semibold tracking-[-0.04em] text-balance md:text-[42px]">{t("title")}</h2>
        <p className="max-w-lg text-[16px] text-white/80">{t("subtitle")}</p>
        <Link
          href={getRootUrl("/sign-up")}
          className="inline-flex h-12 items-center rounded-full bg-[#f1f8f3] px-7 text-[15px] font-semibold text-[var(--fy-950)] transition-colors hover:bg-[var(--fy-400)] focus-visible:shadow-[0_0_0_3px_var(--fy-deep),0_0_0_5px_#f1f8f3] focus-visible:outline-none"
        >
          {t("cta")}
        </Link>
      </Reveal>
    </section>
  );
}
