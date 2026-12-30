"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { animate, motion, useReducedMotion } from "framer-motion";
import { cn } from "@/lib/utils";
import { paddedValueDomain } from "@/lib/chart-y-domain";

export type ChartTone = "you" | "market" | "price" | "quiet" | "loss" | "buy" | "sell" | "fixed";
export type ChartSeries = { name: string; values: (number | null)[]; tone: ChartTone; area?: boolean; dashed?: boolean; axis?: "right" };
/** A horizontal price level. `fill` shades the side where the level applies. */
export type ChartLevel = { value: number; label: string; tone: ChartTone; fill?: "below" | "above"; dashed?: boolean; labelInFill?: boolean };
export type ChartMark = { index: number; label: string; tone?: ChartTone };

export const CHART_INK: Record<ChartTone, string> = {
  you: "var(--chart-you)",
  market: "var(--chart-market)",
  price: "var(--chart-price, var(--theme-foreground))",
  quiet: "var(--chart-quiet, var(--theme-text-secondary))",
  loss: "var(--chart-loss)",
  buy: "var(--rec-buy)",
  sell: "var(--rec-sell)",
  fixed: "var(--chart-fixed, var(--chart-market))",
};
const POINTS = 240;

function niceTicks(lo: number, hi: number, count: number): number[] {
  const raw = (hi - lo) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let t = Math.ceil(lo / step) * step; t <= hi + step * 1e-6; t += step) out.push(Math.abs(t) < step * 1e-6 ? 0 : t);
  return out;
}

/** Same number of points for every range, so one range can morph into the next. */
function resample(values: (number | null)[]): (number | null)[] {
  if (values.length < 2) return values;
  return Array.from({ length: POINTS }, (_, i) => {
    const at = (i / (POINTS - 1)) * (values.length - 1);
    const a = values[Math.floor(at)];
    const b = values[Math.ceil(at)];
    return a == null || b == null ? (a ?? b) : a + (b - a) * (at % 1);
  });
}

function toPath(values: (number | null)[], lo: number, hi: number): string {
  let pen = "M";
  let d = "";
  values.forEach((v, i) => {
    if (v == null) {
      pen = "M";
      return;
    }
    d += `${pen}${((i / Math.max(1, values.length - 1)) * 1000).toFixed(1)} ${((1 - (v - lo) / (hi - lo)) * 1000).toFixed(1)}`;
    pen = "L";
  });
  return d;
}

/**
 * The app's one line chart. It draws itself in once, morphs when `series` changes, and follows the
 * pointer, a finger or the arrow keys. All series share `dates`; use null for days without a value.
 */
export function LineChart({
  label,
  dates,
  series,
  format,
  formatTick = format,
  formatRight,
  formatRightTick = formatRight,
  formatDate = (d) => d,
  levels = [],
  marks = [],
  domain,
  ticks = 5,
  dateTicks = 6,
  height = 320,
  tip,
  onScrub,
  className,
  dashedPattern = "5 5",
}: {
  label: string;
  dates: string[];
  series: ChartSeries[];
  format: (n: number) => string;
  formatTick?: (n: number) => string;
  /** Formats a series marked `axis: "right"`. Those series use their own scale. */
  formatRight?: (n: number) => string;
  formatRightTick?: (n: number) => string;
  formatDate?: (date: string, use: "tip" | "axis") => string;
  levels?: ChartLevel[];
  marks?: ChartMark[];
  domain?: [number, number];
  ticks?: number;
  dateTicks?: number;
  /** A number of pixels or any CSS height. */
  height?: number | string;
  /** Replaces the default tooltip. */
  tip?: (index: number) => ReactNode;
  /** Index under the pointer, or null when resting. */
  onScrub?: (index: number | null) => void;
  className?: string;
  dashedPattern?: string;
}) {
  const reduce = useReducedMotion();
  const gradient = useId();
  const [at, setAt] = useState<number | null>(null);
  const end = dates.length - 1;
  const index = at == null ? end : Math.min(at, end);

  const dual = series.some((s) => s.axis === "right");
  const [lo, hi] = useMemo(() => {
    if (domain) return domain;
    const left = dual ? series.filter((s) => s.axis !== "right") : series;
    const all = [...left.flatMap((s) => s.values), ...(dual ? [] : levels.map((l) => l.value))].filter((v): v is number => v != null && Number.isFinite(v));
    return paddedValueDomain(all, 0.1);
  }, [domain, series, levels, dual]);
  const [rightLo, rightHi] = useMemo(() => {
    if (!dual) return [lo, hi] as [number, number];
    const all = [...series.filter((s) => s.axis === "right").flatMap((s) => s.values), ...levels.map((l) => l.value)].filter(
      (v): v is number => v != null && Number.isFinite(v),
    );
    return paddedValueDomain(all, 0.1);
  }, [dual, series, levels, lo, hi]);

  const target = useMemo(() => series.map((s) => resample(s.values)), [series]);
  const frame = useMemo(() => ({ values: target, lo, hi, rightLo, rightHi }), [target, lo, hi, rightLo, rightHi]);
  const [drawn, setDrawn] = useState(frame);
  const from = useRef(frame);

  // Move from what is on screen to the new data. Runs only when the shape is comparable.
  useEffect(() => {
    const start = from.current;
    if (start === frame) return;
    const same = start.values.length === frame.values.length && start.values.every((v, i) => v.length === frame.values[i].length);
    if (!same || reduce) {
      from.current = frame;
      setDrawn(frame);
      return;
    }
    const run = animate(0, 1, {
      duration: 0.55,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (t) => {
        const mix = (a: number, b: number) => a + (b - a) * t;
        const next = {
          lo: mix(start.lo, frame.lo),
          hi: mix(start.hi, frame.hi),
          rightLo: mix(start.rightLo, frame.rightLo),
          rightHi: mix(start.rightHi, frame.rightHi),
          values: frame.values.map((v, s) =>
            v.map((b, i) => {
              const a = start.values[s][i];
              return a == null || b == null ? b : mix(a, b);
            })
          ),
        };
        from.current = t === 1 ? frame : next;
        setDrawn(from.current);
      },
    });
    return () => run.stop();
  }, [frame, reduce]);

  const y = (v: number) => (1 - (v - drawn.lo) / (drawn.hi - drawn.lo)) * 100;
  const yRight = (v: number) => (1 - (v - drawn.rightLo) / (drawn.rightHi - drawn.rightLo)) * 100;
  const yFor = (seriesIndex: number, v: number) => (series[seriesIndex]?.axis === "right" ? yRight(v) : y(v));
  const scaleFor = (seriesIndex: number) =>
    series[seriesIndex]?.axis === "right" ? ([drawn.rightLo, drawn.rightHi] as const) : ([drawn.lo, drawn.hi] as const);
  const show = (seriesIndex: number, v: number) => (series[seriesIndex]?.axis === "right" && formatRight ? formatRight(v) : format(v));
  const x = (i: number) => (end > 0 ? (i / end) * 100 : 0);
  const scrub = (i: number | null) => {
    setAt(i);
    onScrub?.(i);
  };
  const follow = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    scrub(Math.round(Math.min(Math.max((e.clientX - r.left) / r.width, 0), 1) * end));
  };
  const step = (e: KeyboardEvent) => {
    const by = { ArrowLeft: -1, ArrowRight: 1, PageDown: -10, PageUp: 10, Home: -end, End: end }[e.key];
    if (by == null) return;
    e.preventDefault();
    scrub(Math.min(Math.max(index + by * (e.shiftKey ? 10 : 1), 0), end));
  };

  if (end < 1) {
    return (
      <div className={cn("grid place-items-center text-sm text-subtle", className)} style={{ height }}>
        Not enough price history yet
      </div>
    );
  }

  const axisCount = Math.min(dateTicks, end + 1);
  const axis = Array.from({ length: axisCount }, (_, i) => Math.round((i / (axisCount - 1)) * end));

  return (
    <div className={className}>
      <div className="flex" style={{ height }}>
        {dual ? (
          <div className="relative w-14 shrink-0" aria-hidden="true">
            {niceTicks(lo, hi, ticks).map((t) => (
              <span key={t} className="absolute right-3 -translate-y-1/2 whitespace-nowrap text-xs text-subtle" style={{ top: `${y(t)}%` }}>
                {formatTick(t)}
              </span>
            ))}
          </div>
        ) : null}
        <div
          className="relative min-w-0 flex-1 cursor-crosshair touch-pan-y rounded-sm outline-offset-4"
          role="slider"
          tabIndex={0}
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={end}
          aria-valuenow={index}
          aria-valuetext={`${formatDate(dates[index], "tip")}: ${series
            .filter((s) => s.values[index] != null)
            .map((s) => `${s.name} ${show(series.indexOf(s), s.values[index] as number)}`)
            .join(", ")}`}
          onPointerMove={follow}
          onPointerDown={follow}
          onPointerLeave={() => scrub(null)}
          onBlur={() => scrub(null)}
          onKeyDown={step}
        >
          {niceTicks(lo, hi, ticks).map((t) => (
            <span key={t} className="absolute inset-x-0 border-t border-border-subtle" style={{ top: `${y(t)}%` }} />
          ))}
          {levels.map((l) => (
            <span key={l.label}>
              {l.fill ? (
                <span
                  className="absolute inset-x-0"
                  style={{
                    ...(l.fill === "below" ? { top: `${dual ? yRight(l.value) : y(l.value)}%`, bottom: 0 } : { top: 0, bottom: `${100 - (dual ? yRight(l.value) : y(l.value))}%` }),
                    background: `linear-gradient(${l.fill === "below" ? 180 : 0}deg, color-mix(in srgb, ${CHART_INK[l.tone]} 20%, transparent), color-mix(in srgb, ${CHART_INK[l.tone]} 4%, transparent))`,
                  }}
                />
              ) : null}
              <span
                className={cn("absolute inset-x-0 border-t", l.dashed && "border-dashed")}
                style={{ top: `${dual ? yRight(l.value) : y(l.value)}%`, borderColor: CHART_INK[l.tone] }}
              />
              {l.label ? (
                l.fill && l.labelInFill ? (
                  <span
                    className="absolute left-1/2 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-sm px-1 text-xs"
                    style={{
                      top: `${l.fill === "below" ? ((dual ? yRight(l.value) : y(l.value)) + 100) / 2 : (dual ? yRight(l.value) : y(l.value)) / 2}%`,
                      color: CHART_INK[l.tone],
                      background: "color-mix(in srgb, var(--theme-background) 72%, transparent)",
                    }}
                  >
                    {l.label}
                  </span>
                ) : (
                  <span className="absolute left-0 -translate-y-full pb-0.5 text-xs" style={{ top: `${dual ? yRight(l.value) : y(l.value)}%`, color: CHART_INK[l.tone] }}>
                    {l.label}
                  </span>
                )
              ) : null}
            </span>
          ))}
          <motion.div
            className="absolute inset-0"
            initial={reduce ? false : { clipPath: "inset(-10% 100% -10% 0%)" }}
            animate={{ clipPath: "inset(-10% 0% -10% 0%)" }}
            transition={{ duration: 1.1, ease: [0.45, 0, 0.15, 1] }}
          >
            <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" className="h-full w-full overflow-visible" aria-hidden="true">
              <defs>
                <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0" stopColor="var(--chart-you)" stopOpacity="0.2" />
                  <stop offset="1" stopColor="var(--chart-you)" stopOpacity="0.03" />
                </linearGradient>
              </defs>
              {series.map((s, i) =>
                s.area ? (
                  <path key={`${s.name}-area`} d={`${toPath(drawn.values[i] ?? [], ...scaleFor(i))}L1000 1000L0 1000Z`} fill={`url(#${gradient})`} />
                ) : null
              )}
              {[...series.keys()].reverse().map((i) => (
                <path
                  key={series[i].name}
                  d={toPath(drawn.values[i] ?? [], ...scaleFor(i))}
                  fill="none"
                  stroke={CHART_INK[series[i].tone]}
                  strokeWidth={series[i].name === "Strategy" || (!dual && i === 0) ? 2 : 1.5}
                  strokeDasharray={series[i].dashed ? dashedPattern : undefined}
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
            </svg>
          </motion.div>
          {marks.map((m) => {
            const markAt = Math.max(0, series.findIndex((s) => s.name === "Strategy"));
            const v = series[markAt]?.values[m.index];
            if (v == null) return null;
            return (
              <span key={`${m.index}-${m.label}`} className="absolute -translate-x-1/2 -translate-y-1/2" style={{ left: `${x(m.index)}%`, top: `${yFor(markAt, v)}%` }}>
                <span className="block h-2.5 w-2.5 rounded-full border-2 bg-background" style={{ borderColor: CHART_INK[m.tone ?? "you"] }} />
                <span className="absolute left-1/2 top-3.5 -translate-x-1/2 whitespace-nowrap text-xs" style={{ color: CHART_INK[m.tone ?? "you"] }}>
                  {m.label}
                </span>
              </span>
            );
          })}
          {at != null ? <span className="pointer-events-none absolute inset-y-0 w-px bg-border-strong" style={{ left: `${x(index)}%` }} /> : null}
          {series.map((s, i) => {
            const v = s.values[index];
            if (v == null) return null;
            return (
              <span
                key={s.name}
                className="pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-4 ring-background"
                style={{ left: `${x(index)}%`, top: `${yFor(i, v)}%`, background: CHART_INK[s.tone] }}
              />
            );
          })}
          {at != null ? (
            <div
              className="pointer-events-none absolute top-0 z-10 rounded-xl border border-border-strong bg-elevated px-3.5 py-2.5 text-sm shadow-pop"
              style={x(index) > 55 ? { right: `calc(${100 - x(index)}% + 14px)` } : { left: `calc(${x(index)}% + 14px)` }}
            >
              {tip ? (
                tip(index)
              ) : (
                <>
                  <p className="mb-1 whitespace-nowrap text-xs text-subtle">{formatDate(dates[index], "tip")}</p>
                  {series.map((s) =>
                    s.values[index] == null ? null : (
                      <p key={s.name} className="flex justify-between gap-6 whitespace-nowrap">
                        <span>{s.name}</span>
                        <span style={{ color: CHART_INK[s.tone] }}>{show(series.indexOf(s), s.values[index] as number)}</span>
                      </p>
                    )
                  )}
                </>
              )}
            </div>
          ) : null}
        </div>
        <div className="relative w-14 shrink-0" aria-hidden="true">
          {niceTicks(dual ? rightLo : lo, dual ? rightHi : hi, ticks).map((t) => (
            <span key={t} className="absolute left-3 -translate-y-1/2 whitespace-nowrap text-xs text-subtle" style={{ top: `${dual ? yRight(t) : y(t)}%` }}>
              {dual && formatRightTick ? formatRightTick(t) : formatTick(t)}
            </span>
          ))}
        </div>
      </div>
      <div className={cn("mt-3 flex justify-between text-xs text-subtle", dual ? "mx-14" : "mr-14")} aria-hidden="true">
        {axis.map((i, n) => (
          <span key={n} className={cn(n % 2 === 1 && n < axis.length - 1 && "max-sm:hidden", axis.length % 2 === 0 && n === axis.length - 2 && "max-sm:hidden")}>
            {formatDate(dates[i], "axis")}
          </span>
        ))}
      </div>
    </div>
  );
}
