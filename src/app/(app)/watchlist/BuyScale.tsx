"use client";

import { motion, useReducedMotion } from "framer-motion";
import { cn } from "@/lib/utils";
import { formatCurrency, formatWholePercent } from "@/lib/numberFormat";
import type { BuyRange } from "./watchlistRows";

/** Every row shares these two lines, so the whole column reads as one chart. */
const SCALE_LEFT = 8;
const SCALE_RIGHT = 92;
const MIN_BAND = 34;
const MAX_BAND = 74;
const MAX_SPREAD_FOR_WIDTH = 1.2; // 120% from buy to target

export function ScaleHeader({ children }: { children: React.ReactNode }) {
  return (
    <span className="flex h-11 items-center justify-between px-3 text-xs font-normal">
      <span>{children}</span>
      <span className="inline-flex items-center gap-2 text-subtle" title="Current price, Buy price, Analyst/your target price">
        <span className="inline-flex items-center gap-1">
          <span className="h-1.5 w-1.5 rounded-full bg-white ring-1 ring-background" />
          Current
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-1.5 w-1.5 rounded-full bg-primary" />
          Buy
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-1.5 w-1.5 rounded-full bg-red-500 dark:bg-red-400" />
          Target
        </span>
      </span>
    </span>
  );
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function currentTonePosition(range: BuyRange): { x: number; state: "below" | "inside" | "above"; currentPrice: number } {
  const spread = range.target != null && range.target > range.buy ? (range.target - range.buy) / range.buy : null;
  const spreadNormalized = spread != null ? clamp(spread, 0, MAX_SPREAD_FOR_WIDTH) / MAX_SPREAD_FOR_WIDTH : 0;
  const bandWidth = MIN_BAND + (MAX_BAND - MIN_BAND) * spreadNormalized;
  const buyX = SCALE_LEFT;
  const targetX = clamp(buyX + bandWidth, buyX + MIN_BAND, SCALE_RIGHT);
  const currentPrice = range.buy * (1 + range.overBuyPct / 100);

  if (spread == null) {
    const nowX = clamp(buyX + (range.overBuyPct / 100) * 28, SCALE_LEFT - 8, SCALE_RIGHT);
    return { x: nowX, state: range.overBuyPct <= 0 ? "below" : "above", currentPrice };
  }

  const at = ((currentPrice - range.buy) / (range.target! - range.buy));
  const nowX = buyX + at * (targetX - buyX);
  if (at < 0) return { x: clamp(nowX, SCALE_LEFT - 8, SCALE_RIGHT), state: "below", currentPrice };
  if (at > 1) return { x: clamp(nowX, SCALE_LEFT, SCALE_RIGHT + 1), state: "above", currentPrice };
  return { x: clamp(nowX, SCALE_LEFT, SCALE_RIGHT), state: "inside", currentPrice };
}

/** Per-row C/B/T mini scale with shaded zones and explicit markers. */
export function BuyScale({ range, order, tall }: { range: BuyRange | null; order: number; tall?: boolean }) {
  const reduce = useReducedMotion();
  const move = { duration: reduce ? 0 : 0.7, delay: reduce ? 0 : Math.min(order, 14) * 0.028, ease: [0.22, 1, 0.36, 1] as const };
  const bandTop = tall ? "top-1/2 -translate-y-1/2" : "top-1/2 -translate-y-1/2";
  const bandHeight = tall ? "h-[3px]" : "h-[3px]";
  const spoken = !range
    ? "No buy price yet"
    : `${formatWholePercent(Math.abs(range.overBuyPct))} ${range.overBuyPct <= 0 ? "under" : "over"} the ${formatCurrency(range.buy)} buy price. ${
        range.target
          ? `${range.targetSource === "your" ? "Your target price" : range.targetSource === "analyst" ? "Analyst target price" : "Target price"} ${formatCurrency(range.target)}.`
          : "No target price yet."
      }`;

  if (!range) {
    if (!tall) return <span className="flex h-7 items-center text-xs text-subtle">{spoken}</span>;
    return (
      <div className={cn("relative w-full text-xs", "h-[52px]")} title={spoken}>
        <span className="sr-only">{spoken}</span>
        <span className={cn("absolute left-0 bg-primary/25", bandTop, bandHeight)} style={{ width: `${SCALE_LEFT}%` }} />
        <span className={cn("absolute rounded-full bg-foreground/25", bandTop, bandHeight)} style={{ left: `${SCALE_LEFT}%`, width: "34%" }} />
        <span className="absolute -translate-x-1/2 whitespace-nowrap text-[9px] text-primary/90" style={{ left: `${SCALE_LEFT}%`, top: "66%" }}>
          Buy
        </span>
        <span className="absolute top-1/2 ml-2.5 -translate-y-1/2 text-subtle" style={{ left: `${SCALE_LEFT}%` }}>
          No target
        </span>
      </div>
    );
  }

  const spread = range.target != null && range.target > range.buy ? (range.target - range.buy) / range.buy : null;
  const spreadNormalized = spread != null ? clamp(spread, 0, MAX_SPREAD_FOR_WIDTH) / MAX_SPREAD_FOR_WIDTH : 0;
  const bandWidth = MIN_BAND + (MAX_BAND - MIN_BAND) * spreadNormalized;
  const buyX = SCALE_LEFT;
  const targetX = spread != null ? clamp(buyX + bandWidth, buyX + MIN_BAND, SCALE_RIGHT) : null;
  const { x: nowX } = currentTonePosition(range);

  return (
    <div className={cn("relative w-full text-xs", tall ? "h-[52px]" : "h-7")} title={spoken}>
      <span className="sr-only">{spoken}</span>

      {/* Below-buy zone */}
      <span className={cn("absolute left-0 bg-primary/25", bandTop, bandHeight)} style={{ width: `${buyX}%` }} />

      {/* Buy→Target neutral band */}
      {targetX != null ? (
        <span className={cn("absolute rounded-full bg-amber-500/30 dark:bg-amber-300/25", bandTop, bandHeight)} style={{ left: `${buyX}%`, width: `${targetX - buyX}%` }} />
      ) : (
        <span className={cn("absolute rounded-full bg-foreground/25", bandTop, bandHeight)} style={{ left: `${buyX}%`, width: "34%" }} />
      )}

      {/* Above-target zone */}
      {targetX != null ? <span className={cn("absolute right-0 bg-red-500/25 dark:bg-red-400/25", bandTop, bandHeight)} style={{ left: `${targetX}%` }} /> : null}

      {/* Buy marker */}
      <span className="absolute h-[8px] w-px -translate-x-1/2 bg-primary/90" style={{ left: `${buyX}%`, top: "calc(50% - 4px)" }} />
      {tall ? (
        <span className="absolute -translate-x-1/2 whitespace-nowrap text-[9px] text-primary/90" style={{ left: `${buyX}%`, top: "66%" }}>
          {formatCurrency(range.buy)}
        </span>
      ) : null}

      {/* Target marker */}
      {targetX != null ? (
        <>
          <span className="absolute h-[8px] w-px -translate-x-1/2 bg-red-500/90 dark:bg-red-400/90" style={{ left: `${targetX}%`, top: "calc(50% - 4px)" }} />
          {tall ? (
            <span className="absolute -translate-x-1/2 whitespace-nowrap text-[9px] text-loss/90" style={{ left: `${targetX}%`, top: "66%" }}>
              {formatCurrency(range.target)}
            </span>
          ) : null}
        </>
      ) : null}

      {/* Current marker and label */}
      <motion.span
        className="pointer-events-none absolute top-1/2 -translate-x-1/2"
        initial={{ left: `${buyX}%` }}
        animate={{ left: `${nowX}%` }}
        transition={move}
      >
        <span className="absolute left-0 top-0 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white ring-1 ring-background" />
        <span
          className={cn(
            "absolute left-0 -translate-x-1/2 whitespace-nowrap bg-background px-1 text-[9px] text-foreground group-hover:bg-row-hover",
            tall ? "-top-5" : "-top-4",
          )}
        >
          {tall ? formatCurrency(range.buy * (1 + range.overBuyPct / 100)) : formatWholePercent(range.overBuyPct, true)}
        </span>
      </motion.span>
    </div>
  );
}
