"use client";

import { motion, useReducedMotion } from "framer-motion";
import { cn } from "@/lib/utils";
import { formatCurrency, formatWholePercent } from "@/lib/numberFormat";
import type { BuyRange } from "./watchlistRows";

/** Every row shares these two lines, so the whole column reads as one chart. */
const SCALE_LEFT = 8;
const SCALE_RIGHT = 92;
const MIN_BAND = 28;
const MAX_BAND = 72;
const MAX_SPREAD_FOR_WIDTH = 1.2; // 120% from buy to target

export function ScaleHeader({ children }: { children: React.ReactNode }) {
  return (
    <span className="flex h-11 items-center justify-between px-3 text-xs font-normal">
      <span>{children}</span>
      <span className="text-subtle">Current / Buy / Target</span>
    </span>
  );
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function markerLabelClass(color: "green" | "red" | "neutral") {
  if (color === "green") return "text-primary";
  if (color === "red") return "text-loss";
  return "text-subtle";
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

/** Per-row buy→target band with current marker and over/under zones. */
export function BuyScale({ range, order, tall }: { range: BuyRange | null; order: number; tall?: boolean }) {
  const reduce = useReducedMotion();
  const move = { duration: reduce ? 0 : 0.7, delay: reduce ? 0 : Math.min(order, 14) * 0.028, ease: [0.22, 1, 0.36, 1] as const };
  const line = tall ? "top-2 bottom-2" : "inset-y-1";
  const spoken = !range
    ? "No buy price yet"
    : `${formatWholePercent(Math.abs(range.overBuyPct))} ${range.overBuyPct <= 0 ? "under" : "over"} the ${formatCurrency(range.buy)} buy price. ${
        range.target ? `Target ${formatCurrency(range.target)}.` : "No target yet."
      }`;

  if (!range) {
    if (!tall) return <span className="flex h-7 items-center text-xs text-subtle">{spoken}</span>;
    return (
      <div className={cn("relative w-full text-xs", "h-[52px]")} title={spoken}>
        <span className="sr-only">{spoken}</span>
        <span className={cn("absolute left-0 bg-primary/[0.10]", line)} style={{ width: `${SCALE_LEFT}%` }} />
        <span className={cn("absolute rounded-full border border-border-subtle bg-foreground/5", line)} style={{ left: `${SCALE_LEFT}%`, width: "34%" }} />
        <span className={cn("absolute w-px bg-primary", line)} style={{ left: `${SCALE_LEFT}%` }} />
        <span className="absolute left-1 top-0 text-[10px] text-primary/90">Buy zone</span>
        <span className="absolute top-1/2 ml-2.5 -translate-y-1/2 text-subtle" style={{ left: `${SCALE_LEFT}%` }}>
          no target
        </span>
      </div>
    );
  }

  const spread = range.target != null && range.target > range.buy ? (range.target - range.buy) / range.buy : null;
  const spreadNormalized = spread != null ? clamp(spread, 0, MAX_SPREAD_FOR_WIDTH) / MAX_SPREAD_FOR_WIDTH : 0;
  const bandWidth = MIN_BAND + (MAX_BAND - MIN_BAND) * spreadNormalized;
  const buyX = SCALE_LEFT;
  const targetX = spread != null ? clamp(buyX + bandWidth, buyX + MIN_BAND, SCALE_RIGHT) : null;
  const { x: nowX, state, currentPrice } = currentTonePosition(range);
  const stateClass = state === "below" ? markerLabelClass("green") : state === "above" ? markerLabelClass("red") : markerLabelClass("neutral");

  return (
    <div className={cn("relative w-full text-xs", tall ? "h-[52px]" : "h-7")} title={spoken}>
      <span className="sr-only">{spoken}</span>

      {/* Below-buy zone */}
      <span className={cn("absolute left-0 bg-primary/[0.10]", line)} style={{ width: `${buyX}%` }} />

      {/* Target-above zone (only when target exists) */}
      {targetX != null ? <span className={cn("absolute right-0 bg-red-500/14 dark:bg-red-400/16", line)} style={{ left: `${targetX}%` }} /> : null}

      {/* Buy→Target band */}
      {targetX != null ? (
        <span className={cn("absolute rounded-full border border-border-subtle bg-foreground/5", line)} style={{ left: `${buyX}%`, width: `${targetX - buyX}%` }} />
      ) : (
        <span className={cn("absolute rounded-full border border-border-subtle bg-foreground/5", line)} style={{ left: `${buyX}%`, width: "34%" }} />
      )}

      {/* Buy marker */}
      <span className={cn("absolute w-px bg-primary", line)} style={{ left: `${buyX}%` }} />
      {tall ? (
        <span className="absolute bottom-0 -translate-x-1/2 whitespace-nowrap text-[10px] text-primary" style={{ left: `${buyX}%` }}>
          Buy {formatCurrency(range.buy)}
        </span>
      ) : null}

      {/* Target marker */}
      {targetX != null ? (
        <>
          <span className={cn("absolute w-px bg-red-500/80 dark:bg-red-400/85", line)} style={{ left: `${targetX}%` }} />
          {tall ? (
            <span className="absolute bottom-0 -translate-x-1/2 whitespace-nowrap text-[10px] text-loss" style={{ left: `${targetX}%` }}>
              Target {formatCurrency(range.target)}
            </span>
          ) : null}
        </>
      ) : null}

      {/* Current marker and label */}
      <motion.span className="pointer-events-none absolute inset-0" initial={{ x: `${buyX}%` }} animate={{ x: `${nowX}%` }} transition={move}>
        <span className={cn("absolute -left-[5px] top-1/2 -mt-[5px] h-2.5 w-2.5 rounded-full", state === "below" ? "bg-primary" : state === "above" ? "bg-red-500 dark:bg-red-400" : "bg-foreground")} />
        <span
          className={cn(
            "absolute top-1/2 -translate-y-1/2 whitespace-nowrap bg-background px-1 group-hover:bg-row-hover",
            nowX > 66 ? "-ml-2.5 -translate-x-full" : "ml-2.5",
            stateClass
          )}
        >
          {tall ? `Now ${formatCurrency(currentPrice)}` : formatWholePercent(range.overBuyPct, true)}
        </span>
      </motion.span>

      {tall ? (
        <>
          <span className="absolute left-1 top-0 text-[10px] text-primary/90">Buy zone</span>
          {targetX != null ? <span className="absolute right-1 top-0 text-[10px] text-loss/90">Sell zone</span> : null}
        </>
      ) : null}
    </div>
  );
}
