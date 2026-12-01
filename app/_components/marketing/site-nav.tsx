import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Button } from "@/app/_components/ui/button";
import { Logo } from "@/app/_components/ui/logo";
import { LocaleSwitcher } from "@/app/_components/locale-switcher";
import { getRootUrl } from "@/lib/tenant-host";
import { MobileNav } from "./mobile-nav";
import { NavPills } from "./nav-pills";

/** Ids das seções da landing que a navegação aponta. Precisam existir na
 *  página (há um teste E2E que confere isso). */
export const LANDING_SECTION_IDS = ["product", "how-it-works", "features", "pricing", "faq"] as const;

export async function SiteNav() {
  const t = await getTranslations("landing.nav");
  const signInHref = getRootUrl("/sign-in");
  const startFreeHref = getRootUrl("/sign-up");
  const links = [
    { id: "product", label: t("product") },
    { id: "how-it-works", label: t("howItWorks") },
    { id: "features", label: t("features") },
    { id: "pricing", label: t("pricing") },
    { id: "faq", label: t("faq") },
  ];

  return (
    <header className="sticky top-3 z-50 px-3 pt-3 sm:px-5 sm:pt-5">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 rounded-full bg-card/85 py-2 pr-2 pl-4 shadow-[var(--fy-shadow)] ring-1 ring-[var(--border)] backdrop-blur-md sm:pl-5">
        <Link href="/" className="fy-focus flex items-center gap-2.5 rounded-lg">
          <Logo className="size-8 text-[var(--fy-mark)]" />
          <span className="text-lg font-semibold tracking-[-0.03em]">Bladiq</span>
        </Link>

        <NavPills links={links} ariaLabel={t("product")} />

        <div className="flex items-center gap-2">
          <LocaleSwitcher />
          <Button asChild variant="outline" className="hidden lg:inline-flex">
            <Link href={signInHref}>{t("signIn")}</Link>
          </Button>
          <Button asChild className="hidden sm:inline-flex">
            <Link href={startFreeHref}>{t("startFree")}</Link>
          </Button>
          <MobileNav
            links={links.map((link) => ({ href: `#${link.id}`, label: link.label }))}
            signInHref={signInHref}
            signInLabel={t("signIn")}
            startFreeHref={startFreeHref}
            startFreeLabel={t("startFree")}
          />
        </div>
      </div>
    </header>
  );
}
