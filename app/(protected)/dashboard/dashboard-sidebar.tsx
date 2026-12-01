"use client";

import Link from "next/link";
import { motion } from "motion/react";
import { Globe } from "lucide-react";
import { Logo } from "@/app/_components/ui/logo";
import { E_OUT } from "@/lib/motion";
import { SidebarNav, type NavGroupLabels, type NavItem } from "./sidebar-nav";

export interface BookingCardProps {
  title: string;
  host: string;
  cta: string;
  href: string;
}

/** Sidebar flutuante do template (>= lg): marca, menu com indicador animado
 *  e o card "swirl" no rodapé, aqui apontando para a página pública de
 *  reservas do estabelecimento. */
export function DashboardSidebar({
  organizationName,
  items,
  groupLabels,
  navLabel,
  booking,
  footer,
}: {
  organizationName: string;
  items: NavItem[];
  groupLabels: NavGroupLabels;
  navLabel: string;
  /** Card "swirl" com o link da página pública (dashboard do estabelecimento). */
  booking?: BookingCardProps;
  /** Rodapé alternativo, para telas sem o card (área do cliente final). */
  footer?: React.ReactNode;
}) {
  return (
    <motion.aside
      aria-label={navLabel}
      initial={{ opacity: 0, x: -24 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: 0.7, ease: E_OUT }}
      className="fy-scroll hidden h-full w-[224px] flex-none flex-col overflow-y-auto overscroll-contain rounded-[26px] bg-muted pb-[18px] pt-[22px] lg:flex xl:w-[252px]"
    >
      <Link href="/dashboard" className="fy-focus flex items-center gap-3 rounded-lg px-[26px]">
        <Logo className="size-10 flex-none text-[var(--fy-mark)]" />
        <span className="truncate text-[22px] font-semibold tracking-[-0.03em]">{organizationName}</span>
      </Link>

      <SidebarNav items={items} groupLabels={groupLabels} />

      {booking ? (
        <div className="fy-swirl mx-[18px] mt-auto rounded-[20px] px-4 pb-4 pt-[18px]">
          <span className="grid size-[26px] place-items-center rounded-full bg-[#eef6f1] text-[#071a10]">
            <Globe className="size-[14px]" strokeWidth={2} aria-hidden="true" />
          </span>
          <p className="mt-3 max-w-[9em] text-[19px] leading-[1.15] tracking-[-0.02em]">{booking.title}</p>
          <p className="mt-1.5 truncate text-xs text-[#b9d4c3]">{booking.host}</p>
          <a
            href={booking.href}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-5 block w-full rounded-full bg-[var(--fy-800)] p-2.5 text-center text-[13.5px] font-semibold text-inherit transition-colors hover:bg-[var(--fy-700)] focus-visible:shadow-[0_0_0_2px_#eef6f1] focus-visible:outline-none"
          >
            {booking.cta}
          </a>
        </div>
      ) : (
        <div className="mt-auto px-[18px]">{footer}</div>
      )}
    </motion.aside>
  );
}
