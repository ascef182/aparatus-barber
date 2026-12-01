"use client";

import { useSyncExternalStore } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { E_OUT } from "@/lib/motion";

const subscribeNoop = () => () => {};

export function ThemeToggle({ label }: { label: string }) {
  const { resolvedTheme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(subscribeNoop, () => true, () => false);
  const dark = mounted && resolvedTheme === "dark";

  return (
    <motion.button
      type="button"
      whileHover={{ y: -2 }}
      disabled={!mounted}
      onClick={() => setTheme(dark ? "light" : "dark")}
      aria-label={label}
      className="fy-focus relative grid size-11 flex-none place-items-center overflow-hidden rounded-full bg-card sm:size-12"
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={dark ? "dark" : "light"}
          initial={{ y: 8, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: -8, opacity: 0 }}
          transition={{ duration: 0.3, ease: E_OUT }}
        >
          {dark ? <Sun className="size-5" strokeWidth={1.8} /> : <Moon className="size-5" strokeWidth={1.8} />}
        </motion.span>
      </AnimatePresence>
    </motion.button>
  );
}
