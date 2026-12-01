"use client";

import { motion } from "motion/react";
import { Bell } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/app/_components/ui/popover";

export function NotificationsPopover({ label, emptyLabel }: { label: string; emptyLabel: string }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <motion.button
          type="button"
          whileHover={{ y: -2 }}
          aria-label={label}
          className="fy-focus relative grid size-11 flex-none place-items-center rounded-full bg-card sm:size-12"
        >
          <Bell className="size-5" strokeWidth={1.8} />
        </motion.button>
      </PopoverTrigger>
      <PopoverContent align="end" className="rounded-[20px] border-0 p-4 text-sm text-muted-foreground shadow-[var(--fy-pop)]">
        <p className="mb-2 font-semibold text-foreground">{label}</p>
        {emptyLabel}
      </PopoverContent>
    </Popover>
  );
}
