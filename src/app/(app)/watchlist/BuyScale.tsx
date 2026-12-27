"use client";

import { motion, useReducedMotion } from "framer-motion";
import { cn } from "@/lib/utils";
import { formatCurrency, formatWholePercent } from "@/lib/numberFormat";
import type { BuyRange } from "./watchlistRows";

/** Every row shares these two lines, so the whole column reads as one chart. */
const BUY_X = 14;
const TARGET_X = 78;

export function ScaleHeader({ children }: { children: React.ReactNode }) {
  return (
    <span className="relative block h-11 text-xs font-normal">
      <span className="absolute top-0 -translate-x-1/2" style={{ left: `${BUY_X}%` }}>
        {children}
      </span>
      <span className="absolute top-0 inline-flex h-11 -translate-x-1/2 items-center text-gold" style={{ left: `${TARGET_X}%` }}>
        Target
      </span>
    </span>
  );
}

/** The price as a dot between the buy price (lime line) and the target (gold line). */
export function BuyScale({ range, order, tall }: { range: BuyRange | null; order: number; tall?: boolean }) {
  const reduce = useReducedMotion();
  const at = range?.at ?? null;
  const x = at == null ? null : Math.min(84, Math.max(3, BUY_X + at * (TARGET_X - BUY_X)));
  const under = range != null && range.overBuyPct <= 0;
  const past = at != null && at >= 1;
  const tone = under ? "bg-primary" : past ? "bg-gold" : "bg-foreground";
  const move = { duration: reduce ? 0 : 0.7, delay: reduce ? 0 : Math.min(order, 14) * 0.028, ease: [0.22, 1, 0.36, 1] as const };
  const line = tall ? "-top-px bottom-0" : "inset-y-1";
  const spoken = !range
    ? "No buy price yet"
    : `${formatWholePercent(Math.abs(range.overBuyPct))} ${under ? "under" : "over"} the ${formatCurrency(range.buy)} buy price. ${
        range.target ? `Target ${formatCurrency(range.target)}.` : "No target yet."
      }`;

  if (!range && !tall) return <span className="flex h-7 items-center text-xs text-subtle">{spoken}</span>;

  return (
    <div className={cn("relative w-full text-xs", tall ? "h-[52px]" : "h-7")} title={spoken}>
      <span className="sr-only">{spoken}</span>
      <span className={cn("absolute left-0 bg-primary/[0.07]", line)} style={{ width: `${BUY_X}%` }} />
      <span className={cn("absolute w-px bg-primary", line)} style={{ left: `${BUY_X}%` }} />
      <span className={cn("absolute w-px bg-gold/70", line)} style={{ left: `${TARGET_X}%` }} />
      {range == null ? null : x == null ? (
        <span className="absolute top-1/2 -translate-y-1/2 whitespace-nowrap pl-3.5 text-subtle" style={{ left: `${BUY_X}%` }}>
          {formatWholePercent(range.overBuyPct, true)}, no target
        </span>
      ) : (
        <>
          <motion.span
            className={cn("absolute top-1/2 -mt-px h-0.5 opacity-30", tone)}
            style={{ left: `${Math.min(x, BUY_X)}%`, width: `${Math.abs(x - BUY_X)}%`, originX: x < BUY_X ? 1 : 0 }}
            initial={{ scaleX: 0 }}
            animate={{ scaleX: 1 }}
            transition={move}
          />
          {/* As wide as the scale, so its own percent offset is a position on the scale. */}
          <motion.span className="pointer-events-none absolute inset-0" initial={{ x: `${BUY_X}%` }} animate={{ x: `${x}%` }} transition={move}>
            <span className={cn("absolute -left-[5px] top-1/2 -mt-[5px] h-2.5 w-2.5 rounded-full", tone)} />
            <span
              className={cn(
                "absolute top-1/2 -translate-y-1/2 whitespace-nowrap",
                // Its own background keeps the lines from running through the digits.
                "bg-background px-1 group-hover:bg-row-hover",
                at != null && at > 0.6 && !past ? "left-0 -ml-2.5 -translate-x-full" : "ml-2.5",
                under ? "text-primary" : past ? "text-gold" : "text-subtle"
              )}
              // Under the buy price the label sits to the right of the lime line, not on it.
              style={under ? { left: `${BUY_X - x}%` } : undefined}
            >
              {formatWholePercent(range.overBuyPct, true)}
            </span>
          </motion.span>
        </>
      )}
    </div>
  );
}
