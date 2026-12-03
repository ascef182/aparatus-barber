import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { ArrowLeft, CalendarDays, LayoutDashboard, User, Ticket, MessageCircle, Bell } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { auth } from "@/lib/auth";
import { getRootUrl, resolveTenantSlug } from "@/lib/tenant-host";
import { getOrganizationBySlug } from "@/lib/services/organization-service";
import { Logo } from "@/app/_components/ui/logo";
import { DashboardSidebar } from "@/app/(protected)/dashboard/dashboard-sidebar";
import { MobileNav } from "@/app/(protected)/dashboard/mobile-nav";
import type { NavGroupLabels, NavItem } from "@/app/(protected)/dashboard/sidebar-nav";
import { ThemeToggle } from "@/app/(protected)/dashboard/theme-toggle";
import { AccountUserMenu } from "./account-user-menu";

/**
 * Shell da área logada do cliente final ({slug}.{root}/account) —
 * separado do app/(protected)/dashboard (staff): aqui a identidade é um
 * Customer, não um Member, e não há RBAC nenhuma pra checar. Usa a mesma
 * casca visual do dashboard (sidebar flutuante, topbar e tab bar mobile).
 */
export default async function AccountLayout({ children }: { children: React.ReactNode }) {
  const requestHeaders = await headers();
  const session = await auth.api.getSession({ headers: requestHeaders });
  const slug = resolveTenantSlug(requestHeaders.get("host"));
  if (!slug) redirect("/");
  if (!session?.user) redirect("/account/sign-in");
  const organization = await getOrganizationBySlug(slug);
  if (!organization) redirect("/");

  const t = await getTranslations("account");
  // Textos compartilhados da casca (Mais, Fechar, Navegação principal, Tema).
  const tShell = await getTranslations("dashboard");
  const icon = { strokeWidth: 1.7 };
  const navItems: NavItem[] = [
    { href: "/account", label: t("nav.overview"), icon: <LayoutDashboard {...icon} />, group: "menu" },
    { href: "/account/bookings", label: t("nav.bookings"), icon: <CalendarDays {...icon} />, group: "menu" },
    { href: "/account/profile", label: t("nav.profile"), icon: <User {...icon} />, group: "menu" },
    { href: "/account/coupons", label: t("nav.coupons"), icon: <Ticket {...icon} />, group: "menu" },
    { href: "/account/waitlist", label: t("nav.waitlist"), icon: <Bell {...icon} />, group: "menu" },
    { href: "/account/messages", label: t("nav.messages"), icon: <MessageCircle {...icon} />, group: "menu" },
  ];
  // Um único grupo, sem título.
  const groupLabels: NavGroupLabels = { menu: "", general: "" };

  const backToSite = (
    // <a> normal, não next/link: navegação cross-origin (subdomínio do
    // tenant -> domínio raiz), href="/" relativo ficava preso no mesmo
    // tenant (proxy.ts reescreve "/" para /t/{slug}).
    <a
      href={getRootUrl()}
      className="fy-focus flex items-center gap-2 rounded-full px-4 py-2.5 text-[13.5px] font-medium text-muted-foreground shadow-[inset_0_0_0_1.5px_var(--border)] transition-colors hover:bg-card hover:text-foreground"
    >
      <ArrowLeft className="size-4" aria-hidden="true" />
      {t("backToSite")}
    </a>
  );

  return (
    <div className="mx-auto flex min-h-[100dvh] w-full max-w-[100rem] gap-[14px] p-2.5 sm:p-[14px] lg:h-[100dvh] lg:min-h-0 lg:overflow-hidden">
      <DashboardSidebar
        organizationName={organization.name}
        items={navItems}
        groupLabels={groupLabels}
        navLabel={tShell("layout.mainNav")}
        footer={backToSite}
      />

      <div className="flex min-w-0 flex-1 flex-col gap-2.5 sm:gap-[14px] lg:min-h-0">
        <header className="relative z-30 flex items-center gap-2 rounded-[22px] bg-muted p-2.5 sm:gap-3 sm:rounded-[26px] sm:px-4 sm:py-3">
          <span className="grid size-11 flex-none place-items-center lg:hidden" title={organization.name}>
            <Logo className="size-9 text-[var(--fy-mark)]" />
            <span className="sr-only">{organization.name}</span>
          </span>
          <p className="truncate text-[17px] font-semibold tracking-[-0.02em] lg:hidden">{organization.name}</p>

          <div className="ml-auto flex items-center gap-1.5 sm:gap-3">
            <ThemeToggle label={tShell("userMenu.theme")} />
            <AccountUserMenu
              name={session.user.name}
              email={session.user.email}
              slug={slug}
              signOutLabel={t("signOut")}
              signingOutLabel={t("signingOut")}
              signOutErrorFallback={t("signOutError")}
            />
          </div>
        </header>

        <main className="fy-scroll min-w-0 flex-1 rounded-[22px] bg-muted px-2.5 pb-28 pt-6 sm:rounded-[26px] sm:px-[22px] lg:min-h-0 lg:overflow-y-auto lg:pb-[22px]">
          {children}
        </main>
      </div>

      <MobileNav
        items={navItems}
        groupLabels={groupLabels}
        navLabel={tShell("layout.mainNav")}
        moreLabel={tShell("nav.more")}
        closeLabel={tShell("userMenu.close")}
      />
    </div>
  );
}
