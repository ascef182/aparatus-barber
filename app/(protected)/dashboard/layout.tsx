import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import {
  CalendarDays,
  CircleAlert,
  Contact,
  CreditCard,
  LayoutDashboard,
  MessageCircle,
  Scissors,
  Search,
  Settings,
  ShieldAlert,
  Ticket,
  TriangleAlert,
  Users,
} from "lucide-react";
import { getDashboardContext } from "@/lib/services/dashboard-context-service";
import { isFreeTrialExpired, isSetupComplete, autoListDirectory } from "@/lib/services/organization-service";
import { ensureMfaGracePeriod } from "@/lib/services/member-service";
import { hasPermission, isAppRole } from "@/lib/auth/permissions";
import { getTenantUrl } from "@/lib/tenant-host";
import { Badge } from "@/app/_components/ui/badge";
import { Logo } from "@/app/_components/ui/logo";
import { DashboardTour } from "./dashboard-tour";
import { DashboardSidebar } from "./dashboard-sidebar";
import type { NavGroupLabels, NavItem } from "./sidebar-nav";
import { UserMenu } from "./user-menu";
import { MobileNav } from "./mobile-nav";
import { NotificationsPopover } from "./notifications-popover";
import { ThemeToggle } from "./theme-toggle";

const MFA_EXEMPT_PREFIX = "/dashboard/settings";

const bannerBase = "mb-4 flex items-start gap-2.5 rounded-2xl px-4 py-3 text-sm font-medium";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const requestHeaders = await headers();
  const ctx = await getDashboardContext(requestHeaders);
  if (!ctx) redirect("/");
  const { session, organization, membership } = ctx;

  const trialExpired = isFreeTrialExpired(organization);
  const readOnly = trialExpired;
  const needsMfaSetup = (membership.role === "owner" || session.user.role === "superadmin") && !session.user.twoFactorEnabled;

  // Redirect obrigatório após o prazo (7 dias) — nunca em /dashboard/settings,
  // a única página que permite cumprir a exigência. Prazo é escrito na
  // primeira vez que é lido (contas criadas antes desta feature não têm
  // mfaGracePeriodEndsAt salvo ainda).
  if (needsMfaSetup) {
    const deadline = membership.mfaGracePeriodEndsAt ?? (await ensureMfaGracePeriod(organization.id, session.user.id));
    const pathname = requestHeaders.get("x-pathname") ?? "";
    const isExempt = pathname === MFA_EXEMPT_PREFIX || pathname.startsWith(`${MFA_EXEMPT_PREFIX}/`);
    if (deadline && deadline < new Date() && !isExempt) {
      redirect(`${MFA_EXEMPT_PREFIX}?mfaRequired=1`);
    }
  }

  const setupComplete = await isSetupComplete(organization.id);
  // Listagem automática no diretório central (app.bladiq.com) assim que o
  // setup básico termina — decisão de produto do roadmap (sem opt-in extra).
  // autoListDirectory já é um no-op guardado (não reverte unlist manual).
  if (setupComplete) {
    await autoListDirectory(organization.id);
  }
  const t = await getTranslations("dashboard");
  const tRoles = await getTranslations("roles");
  const roleLabel = isAppRole(membership.role) ? tRoles(membership.role) : membership.role;

  const bookingHref = getTenantUrl(organization.slug);
  const groupLabels: NavGroupLabels = { menu: t("nav.groupMenu"), general: t("nav.groupGeneral") };

  const navItems: NavItem[] = [
    { href: "/dashboard", label: t("nav.overview"), icon: <LayoutDashboard strokeWidth={1.7} />, group: "menu" },
    { href: "/dashboard/agenda", label: t("nav.agenda"), icon: <CalendarDays strokeWidth={1.7} />, group: "menu" },
    { href: "/dashboard/services", label: t("nav.services"), icon: <Scissors strokeWidth={1.7} />, group: "menu" },
    { href: "/dashboard/coupons", label: t("nav.coupons"), icon: <Ticket strokeWidth={1.7} />, group: "menu" },
    { href: "/dashboard/staff", label: t("nav.staff"), icon: <Users strokeWidth={1.7} />, group: "menu" },
    { href: "/dashboard/customers", label: t("nav.customers"), icon: <Contact strokeWidth={1.7} />, group: "menu" },
    ...(hasPermission(membership.role, { messages: ["read"] })
      ? [{ href: "/dashboard/messages", label: t("nav.messages"), icon: <MessageCircle strokeWidth={1.7} />, group: "menu" as const }]
      : []),
    { href: "/dashboard/settings", label: t("nav.settings"), icon: <Settings strokeWidth={1.7} />, group: "general" },
    ...(membership.role === "owner"
      ? [{ href: "/dashboard/billing", label: t("nav.billing"), icon: <CreditCard strokeWidth={1.7} />, group: "general" as const }]
      : []),
  ];

  const userMenuProps = {
    name: session.user.name,
    email: session.user.email,
    roleLabel,
    profileLabel: t("userMenu.profile"),
    signOutLabel: t("userMenu.signOut"),
    signingOutLabel: t("userMenu.signingOut"),
    signOutErrorFallback: t("userMenu.signOutError"),
  };

  return (
    <div data-testid="dashboard-shell" className="flex min-h-[100dvh] w-full gap-[14px] p-2.5 sm:p-[14px] lg:h-[100dvh] lg:min-h-0 lg:overflow-hidden">
      <DashboardSidebar
        organizationName={organization.name}
        items={navItems}
        groupLabels={groupLabels}
        navLabel={t("layout.mainNav")}
        booking={{
          title: t("layout.bookingPage"),
          host: new URL(bookingHref).host,
          cta: t("layout.openPage"),
          href: bookingHref,
        }}
      />

      <div className="flex min-w-0 flex-1 flex-col gap-2.5 sm:gap-[14px] lg:min-h-0">
        <header className="relative z-30 flex items-center gap-2 rounded-[22px] bg-muted p-2.5 sm:gap-3 sm:rounded-[26px] sm:px-4 sm:py-3">
          <Link
            href="/dashboard"
            title={organization.name}
            className="fy-focus grid size-11 flex-none place-items-center rounded-full lg:hidden"
          >
            <Logo className="size-9 text-[var(--fy-mark)]" />
            <span className="sr-only">{organization.name}</span>
          </Link>

          <form action="/dashboard/customers" method="GET" role="search" className="relative min-w-0 flex-1 sm:max-w-[380px]">
            <label htmlFor="dashboard-search" className="sr-only">
              {t("layout.searchPlaceholder")}
            </label>
            <Search className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-foreground" aria-hidden="true" />
            <input
              id="dashboard-search"
              name="q"
              type="search"
              autoComplete="off"
              placeholder={t("layout.searchPlaceholder")}
              className="h-11 w-full rounded-full border-0 bg-card pl-11 pr-4 text-[15px] text-foreground outline-none placeholder:text-[var(--fy-faint)] focus-visible:shadow-[0_0_0_3px_var(--muted),0_0_0_5px_var(--fy-600)] sm:h-12 sm:pl-12 [&::-webkit-search-cancel-button]:hidden"
            />
          </form>

          <div className="ml-auto flex items-center gap-1.5 sm:gap-3">
            <Badge variant={readOnly ? "destructive" : "secondary"} className="hidden sm:inline-flex">
              {readOnly ? t("layout.readOnly") : t(`layout.status.${organization.subscriptionStatus}`)}
            </Badge>
            <ThemeToggle label={t("userMenu.theme")} />
            <NotificationsPopover label={t("layout.notifications")} emptyLabel={t("layout.noNotifications")} />
            <UserMenu {...userMenuProps} />
          </div>
        </header>

        <main className="fy-scroll min-w-0 flex-1 rounded-[22px] bg-muted px-2.5 pb-28 pt-6 sm:rounded-[26px] sm:px-[22px] lg:min-h-0 lg:overflow-y-auto lg:pb-[22px]">
          {!setupComplete && (
            <div className={`${bannerBase} bg-[var(--fy-soft)] text-[var(--fy-text)]`}>
              <CircleAlert className="mt-0.5 size-4 shrink-0" />
              <p>
                {t("layout.completeSetupPrefix")}{" "}
                <Link href="/dashboard/staff" className="underline underline-offset-2">
                  {t("layout.workingHoursLink")}
                </Link>{" "}
                ·{" "}
                <Link href="/dashboard/services" className="underline underline-offset-2">
                  {t("layout.servicesLink")}
                </Link>{" "}
                ·{" "}
                <Link href="/dashboard/staff" className="underline underline-offset-2">
                  {t("layout.staffServiceLink")}
                </Link>
              </p>
            </div>
          )}
          {needsMfaSetup && (
            <div className={`${bannerBase} bg-[var(--fy-amber-bg)] text-[var(--fy-amber)]`}>
              <ShieldAlert className="mt-0.5 size-4 shrink-0" />
              <Link href="/dashboard/settings" className="underline underline-offset-2">
                {t("layout.mfaBanner")}
              </Link>
            </div>
          )}
          {organization.status === "CHURNED" && (
            <div className={`${bannerBase} bg-[var(--fy-rose-bg)] text-[var(--fy-rose)]`}>
              <TriangleAlert className="mt-0.5 size-4 shrink-0" />
              <Link href="/dashboard/billing" className="underline underline-offset-2">
                {t("layout.canceledBanner")}
              </Link>
            </div>
          )}
          {trialExpired && (
            <div className={`${bannerBase} bg-[var(--fy-rose-bg)] text-[var(--fy-rose)]`}>
              <TriangleAlert className="mt-0.5 size-4 shrink-0" />
              <Link href="/dashboard/billing" className="underline underline-offset-2">
                {t("layout.trialExpiredBanner")}
              </Link>
            </div>
          )}

          <DashboardTour />
          {children}
        </main>
      </div>

      <MobileNav
        items={navItems}
        groupLabels={groupLabels}
        navLabel={t("layout.mainNav")}
        moreLabel={t("nav.more")}
        closeLabel={t("userMenu.close")}
      />
    </div>
  );
}
