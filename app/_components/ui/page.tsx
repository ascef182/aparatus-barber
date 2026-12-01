"use client";

import { motion } from "motion/react";
import { E_P4, fileV } from "@/lib/motion";

export const PageContainer = ({ children }: { children: React.ReactNode }) => {
  return <div className="space-y-6 px-1 pb-2 sm:space-y-8 sm:px-0">{children}</div>;
};

/** Título que sobe letra por letra (RiseTitle do template). Respeita
 *  prefers-reduced-motion via MotionConfig no layout raiz. */
function RiseTitle({ text }: { text: string }) {
  const words = text.split(" ");
  let n = 0;
  return (
    <h1
      aria-label={text}
      className="text-[30px] leading-[1.1] font-semibold tracking-[-0.035em] sm:text-[34px] xl:text-[38px]"
    >
      {words.map((word, wi) => (
        <span key={wi}>
          {wi > 0 ? " " : null}
          <span aria-hidden="true" className="-mb-[0.08em] inline-block overflow-hidden pb-[0.08em] align-top">
            {[...word].map((char, ci) => {
              const i = n++;
              return (
                <motion.span
                  key={ci}
                  className="inline-block"
                  initial={{ y: "115%" }}
                  animate={{ y: "0%" }}
                  transition={{ duration: 0.85, ease: E_P4, delay: 0.05 + i * 0.024 }}
                >
                  {char}
                </motion.span>
              );
            })}
          </span>
        </span>
      ))}
    </h1>
  );
};

export const PageHeader = ({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) => {
  return (
    <header className="flex flex-col gap-x-6 gap-y-4 lg:flex-row lg:items-end lg:justify-between">
      <div>
        {eyebrow && (
          <motion.p initial="hidden" animate="show" variants={fileV} className="text-sm font-medium text-[var(--fy-text)]">
            {eyebrow}
          </motion.p>
        )}
        <div className="mt-1">
          <RiseTitle text={title} />
        </div>
        {description && (
          <motion.p initial="hidden" animate="show" variants={fileV} className="mt-1.5 max-w-xl text-muted-foreground">
            {description}
          </motion.p>
        )}
      </div>
      {actions && (
        <motion.div initial="hidden" animate="show" variants={fileV} className="flex shrink-0 flex-wrap items-center gap-3">
          {actions}
        </motion.div>
      )}
    </header>
  );
};

export const PageSectionTitle = ({ children }: { children: string }) => {
  return (
    <h2 className="text-xs font-medium uppercase tracking-[0.06em] text-[var(--fy-faint)]">
      {children}
    </h2>
  );
};

export const PageSection = ({ children }: { children: React.ReactNode }) => {
  return <div className="space-y-3">{children}</div>;
};

export const PageSectionScroller = ({
  children,
}: {
  children: React.ReactNode;
}) => {
  return (
    <div className="flex gap-4 overflow-x-auto [&::-webkit-scrollbar]:hidden">
      {children}
    </div>
  );
};
