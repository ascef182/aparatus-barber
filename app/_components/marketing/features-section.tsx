import { getLocale, getTranslations } from "next-intl/server";
import { ArrowUpRight, ListChecks, Repeat, Ticket } from "lucide-react";
import { cn } from "@/lib/utils";
import { Reveal } from "./reveal";
import { MiniBookingCard, RoleBadge, SlotChips, StaffAvatarInitial } from "./product-mockup-primitives";
import { TwoToneTitle } from "./two-tone-title";

const SLOTS = ["09:00", "09:30", "10:00", "10:30", "11:00", "11:30"];
const WEEK_BARS = [34, 62, 48, 80, 56, 70, 28];

function BentoCard({
  title,
  body,
  highlight,
  className,
  delay = 0,
  children,
}: {
  title: string;
  body: string;
  highlight?: boolean;
  className?: string;
  delay?: number;
  children: React.ReactNode;
}) {
  return (
    <Reveal delay={delay} className={cn("h-full", className)}>
      <article
        className={cn(
          "relative flex h-full flex-col gap-6 rounded-[24px] p-6 ring-1 transition-transform duration-300 hover:-translate-y-1",
          highlight ? "fy-hero ring-transparent" : "bg-muted ring-[var(--border)]",
        )}
      >
        <div className="relative z-[1] flex items-start justify-between gap-3">
          <div>
            <h3 className="text-[19px] leading-tight font-semibold tracking-[-0.025em]">{title}</h3>
            <p className={cn("mt-2 text-[15px] leading-relaxed", highlight ? "text-white/90" : "text-[var(--fy-body)]")}>{body}</p>
          </div>
          <span
            aria-hidden="true"
            className={cn("grid size-9 flex-none place-items-center rounded-full", highlight ? "bg-white/15" : "bg-card ring-1 ring-[var(--border)]")}
          >
            <ArrowUpRight className="size-4" />
          </span>
        </div>
        <div aria-hidden="true" className="relative z-[1] mt-auto">
          {children}
        </div>
      </article>
    </Reveal>
  );
}

/** Grade de recursos da referência (3 cards, o do meio em destaque, e uma
 *  segunda linha com um card largo). As ilustrações são montagens decorativas
 *  com as peças da UI real, sem números de clientes ou resultados inventados. */
export async function FeaturesSection() {
  const t = await getTranslations("landing.features");
  const locale = await getLocale();
  const weekday = new Intl.DateTimeFormat(locale, { weekday: "narrow", timeZone: "UTC" });
  const days = Array.from({ length: 7 }, (_, i) => weekday.format(new Date(Date.UTC(2026, 0, 4 + i, 12))));
  const money = (value: number) => new Intl.NumberFormat(locale, { style: "currency", currency: "BRL" }).format(value);

  return (
    <section id="features" className="scroll-mt-28 px-4 py-20 sm:px-8">
      <div className="mx-auto max-w-7xl">
        <Reveal className="mx-auto max-w-3xl text-center">
          <TwoToneTitle lead={t("titleLead")} tail={t("titleTail")} />
          <p className="mx-auto mt-4 max-w-xl text-[16px] leading-relaxed text-muted-foreground">{t("subtitle")}</p>
        </Reveal>

        <div className="mt-14 grid gap-4 lg:grid-cols-3">
          <BentoCard title={t("page.title")} body={t("page.body")}>
            <div className="rounded-2xl bg-card p-3 shadow-[var(--fy-shadow)]">
              <p className="mb-2 text-[11px] font-semibold">{t("illustration.slotsLabel")}</p>
              <SlotChips slots={SLOTS} selectedIndex={3} />
            </div>
          </BentoCard>

          <BentoCard title={t("deposit.title")} body={t("deposit.body")} highlight delay={0.08}>
            <div className="rounded-2xl bg-card p-3.5 text-card-foreground shadow-[var(--fy-pop)]">
              <div className="flex items-center justify-between text-[12px]">
                <b>{t("illustration.serviceCut")}</b>
                <span className="tabular-nums">{money(60)}</span>
              </div>
              <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-muted">
                <span className="block h-full w-1/2 rounded-full bg-[var(--fy-600)]" />
              </div>
              <div className="mt-2.5 flex items-center justify-between text-[11px] text-muted-foreground">
                <span className="tabular-nums">
                  {t("illustration.depositLabel")} {money(30)}
                </span>
                <span className="rounded-full bg-[var(--fy-soft)] px-2 py-0.5 font-semibold text-[var(--fy-text)]">{t("illustration.depositStatus")}</span>
              </div>
            </div>
          </BentoCard>

          <BentoCard title={t("calendar.title")} body={t("calendar.body")} delay={0.16}>
            <div className="grid gap-2.5 rounded-2xl bg-card p-3 shadow-[var(--fy-shadow)]">
              <div className="grid grid-cols-7 items-end gap-1.5">
                {WEEK_BARS.map((height, i) => (
                  <div key={i} className="grid justify-items-center gap-1">
                    <span className={cn("w-full rounded-full", i === 3 ? "bg-[var(--fy-700)]" : "fy-hatch")} style={{ height: `${height * 0.42}px` }} />
                    <span className="text-[10px] text-[var(--fy-faint)] uppercase">{days[i]}</span>
                  </div>
                ))}
              </div>
              <MiniBookingCard time="10:30" status={t("illustration.confirmed")} service={t("illustration.serviceBeard")} customer="Bruno" staff="Ana" />
            </div>
          </BentoCard>

          <BentoCard title={t("team.title")} body={t("team.body")} className="lg:col-span-2" delay={0.08}>
            <ul className="grid gap-2 rounded-2xl bg-card p-3 shadow-[var(--fy-shadow)] sm:grid-cols-3">
              {[
                { name: "Ana Souza", role: t("illustration.roleManager") },
                { name: "Bruno Lima", role: t("illustration.roleReceptionist") },
                { name: "Carla Mota", role: t("illustration.roleProfessional") },
              ].map((member) => (
                <li key={member.name} className="flex items-center gap-2.5 rounded-xl bg-muted p-2.5">
                  <StaffAvatarInitial name={member.name} className="size-8 ring-1 ring-[var(--border)]" />
                  <span className="min-w-0">
                    <span className="block truncate text-[12px] font-semibold">{member.name}</span>
                    <RoleBadge label={member.role} />
                  </span>
                </li>
              ))}
            </ul>
          </BentoCard>

          <BentoCard title={t("retention.title")} body={t("retention.body")} delay={0.16}>
            <ul className="grid gap-2 rounded-2xl bg-card p-3 shadow-[var(--fy-shadow)]">
              {[
                { label: t("illustration.waitlistLabel"), icon: ListChecks },
                { label: t("illustration.couponLabel"), icon: Ticket },
                { label: t("illustration.winbackLabel"), icon: Repeat },
              ].map(({ label, icon: Icon }) => (
                <li key={label} className="flex items-center gap-2.5 rounded-xl bg-muted px-2.5 py-2 text-[12px] font-medium">
                  <span className="grid size-7 place-items-center rounded-lg bg-[var(--fy-soft)] text-[var(--fy-text)]">
                    <Icon className="size-3.5" strokeWidth={1.9} />
                  </span>
                  {label}
                </li>
              ))}
            </ul>
          </BentoCard>
        </div>
      </div>
    </section>
  );
}
