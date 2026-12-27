"use client";

import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { motion, useInView } from "framer-motion";
import { linePath } from "./sampleData";

export type ScrubSeries = { name: string; values: number[]; tone: "you" | "market" };

/** Line chart that draws itself once in view, then follows the pointer or arrow keys. */
export function ScrubChart({
  label,
  series,
  lo,
  hi,
  format,
  ticks = [],
  at,
  onScrub,
  tip,
}: {
  label: string;
  series: ScrubSeries[];
  lo: number;
  hi: number;
  format: (n: number) => string;
  ticks?: number[];
  /** Index being inspected, or null when resting on the last day. */
  at: number | null;
  onScrub: (index: number | null) => void;
  tip: (index: number) => ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const seen = useInView(box, { once: true, amount: 0.35 });
  const [drawn, setDrawn] = useState(false);
  const end = series[0].values.length - 1;
  const index = Math.min(at ?? end, end);
  const left = (index / end) * 100;
  const top = (v: number) => (1 - (v - lo) / (hi - lo)) * 100;

  const follow = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    onScrub(Math.round(Math.min(Math.max((e.clientX - r.left) / r.width, 0), 1) * end));
  };
  const step = (e: KeyboardEvent) => {
    const by = { ArrowLeft: -5, ArrowRight: 5 }[e.key];
    if (!by) return;
    e.preventDefault();
    onScrub(Math.min(Math.max(index + by, 0), end));
  };

  return (
    <div
      ref={box}
      className="lp-chart"
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={end}
      aria-valuenow={index}
      aria-valuetext={series.map((s) => `${s.name} ${format(s.values[index])}`).join(", ")}
      onPointerMove={follow}
      onPointerDown={follow}
      onPointerLeave={() => onScrub(null)}
      onBlur={() => onScrub(null)}
      onKeyDown={step}
    >
      {ticks.map((t) => (
        <span key={t} className="lp-tick" style={{ top: `${top(t)}%` }} data-zero={t === 0 || undefined}>
          <i>{t === 0 ? "0%" : `${t > 0 ? "+" : "−"}${Math.abs(t)}%`}</i>
        </span>
      ))}
      <motion.div
        className="lp-chart-ink"
        initial={false}
        animate={{ clipPath: seen ? "inset(-10% 0% -10% 0%)" : "inset(-10% 100% -10% 0%)" }}
        transition={{ duration: 1.9, ease: [0.45, 0, 0.15, 1] }}
        onAnimationComplete={() => seen && setDrawn(true)}
      >
        <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
          {series[0].tone === "you" && (
            <path className="lp-area" d={`${linePath(series[0].values, lo, hi)}L1000 1000L0 1000Z`} />
          )}
          {[...series].reverse().map((s) => (
            <path key={s.name} className="lp-line" data-tone={s.tone} d={linePath(s.values, lo, hi)} />
          ))}
        </svg>
      </motion.div>
      <div className="lp-cursor" data-on={drawn || undefined}>
        {at !== null && <span className="lp-rule" style={{ left: `${left}%` }} />}
        {series.map((s) => (
          <span
            key={s.name}
            className="lp-dot"
            data-tone={s.tone}
            data-live={(at === null && s.tone === "you") || undefined}
            style={{ left: `${left}%`, top: `${top(s.values[index])}%` }}
          />
        ))}
        {at !== null && (
          <div className="lp-tip" data-side={left > 55 ? "left" : "right"} style={{ left: `${left}%` }}>
            {tip(index)}
          </div>
        )}
      </div>
    </div>
  );
}
