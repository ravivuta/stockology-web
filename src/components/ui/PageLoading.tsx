"use client";

import { motion, useReducedMotion } from "framer-motion";

/** Shown while the app checks the account. The logo's two lines draw themselves. */
export function PageLoading({ message = "Loading…", compact = false }: { message?: string; compact?: boolean }) {
  const reduce = useReducedMotion();
  const draw = (delay: number) =>
    reduce ? {} : { initial: { pathLength: 0 }, animate: { pathLength: 1 }, transition: { duration: 0.8, delay, repeat: Infinity, repeatDelay: 0.9, ease: [0.45, 0, 0.15, 1] as const } };
  return (
    <div
      className={`flex flex-col items-center justify-center gap-5 px-4 ${compact ? "min-h-dvh" : "min-h-[60dvh]"}`}
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <svg width="44" height="44" viewBox="48 47 160 160" fill="none" strokeWidth="17" aria-hidden="true">
        <motion.path d="M59 148 109 97l30 32 58-67" stroke="var(--chart-you)" {...draw(0)} />
        <motion.path d="M59 193l50-51 30 32 58-67" stroke="var(--chart-market)" {...draw(0.15)} />
      </svg>
      <p className="text-[15px] text-subtle">{message}</p>
    </div>
  );
}
