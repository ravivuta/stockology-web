"use client";

import { cn } from "@/lib/utils";

/** Diagonal lines mean ETF everywhere on Dashboard. */
export const ETF_HATCH =
  "repeating-linear-gradient(135deg, color-mix(in srgb, var(--theme-background) 55%, transparent) 0 1.5px, transparent 1.5px 5px)";

export type MixRow = "stocks" | "etf" | "bonds" | "cash";
export type Segment = { key: string; row: MixRow; label: string; value: number; color: string; hatch?: boolean };

export type Mix = { stockPaid: number; stockNow: number; etfPaid: number; etfNow: number; bonds: number; cash: number };

/** What was paid plus the gain on top of it, or what is left plus the loss. */
export function segmentsOf(m: Mix): Segment[] {
  const equity = (row: "stocks" | "etf", name: string, paid: number, now: number): Segment[] => {
    const hatch = row === "etf";
    return [
      {
        key: `${row}-base`,
        row,
        hatch,
        value: Math.min(paid, now),
        label: now >= paid ? `${name}, what you paid` : `${name}, value now`,
        color: "var(--home-chart-cost-line)",
      },
      now >= paid
        ? { key: `${row}-gain`, row, hatch, value: now - paid, label: `${name}, gain`, color: "var(--chart-you)" }
        : { key: `${row}-loss`, row, hatch, value: paid - now, label: `${name}, loss`, color: "var(--chart-loss)" },
    ];
  };
  return [
    ...equity("stocks", "Stocks", m.stockPaid, m.stockNow),
    ...equity("etf", "ETFs", m.etfPaid, m.etfNow),
    { key: "bonds", row: "bonds" as const, value: m.bonds, label: "Bonds and CDs", color: "var(--home-chart-fixed-line)" },
    { key: "cash", row: "cash" as const, value: m.cash, label: "Cash", color: "var(--home-chart-cash-line)" },
  ].filter((s) => s.value > 0.005);
}

export function MixBar({
  segments,
  max,
  active,
  onActive,
  className,
}: {
  segments: Segment[];
  /** The amount a full-width bar stands for. Defaults to the sum. */
  max?: number;
  active?: (s: Segment) => boolean;
  onActive?: (s: Segment | null) => void;
  className?: string;
}) {
  const sum = segments.reduce((a, s) => a + s.value, 0);
  return (
    <div aria-hidden="true" className={cn("flex w-full gap-0.5", className)} onPointerLeave={onActive ? () => onActive(null) : undefined}>
      <div className={cn("flex h-full origin-left gap-0.5", max == null && "grow-x")} style={{ width: `${(sum / Math.max(max ?? sum, 0.0001)) * 100}%` }}>
        {segments.map((s) => (
          <span
            key={s.key}
            onPointerEnter={onActive ? () => onActive(s) : undefined}
            onPointerDown={onActive ? () => onActive(s) : undefined}
            className="h-full min-w-[2px] rounded-[2px] transition-opacity duration-150"
            style={{ flex: `${s.value} 1 0px`, backgroundColor: s.color, backgroundImage: s.hatch ? ETF_HATCH : undefined, opacity: active && !active(s) ? 0.3 : 1 }}
          />
        ))}
      </div>
    </div>
  );
}

export function Swatch({ color, hatch }: { color: string; hatch?: boolean }) {
  return <span aria-hidden="true" className="inline-block h-3 w-3 shrink-0 rounded-[3px]" style={{ backgroundColor: color, backgroundImage: hatch ? ETF_HATCH : undefined }} />;
}
