"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { layoutHoldingsHeatmapTiles, type HoldingsHeatmapItem } from "@/components/portfolio/holdingsMath";
import { formatWholeCurrency, formatWholePercent } from "@/lib/numberFormat";
import { cn } from "@/lib/utils";

export type HoldingBar = { symbol: string; costBasis: number; pnl: number };

const signedWhole = (n: number) => `${n < 0 ? "" : "+"}${formatWholeCurrency(n)}`;
const describe = (row: HoldingBar) =>
  `${row.symbol}: paid ${formatWholeCurrency(row.costBasis)}, now ${formatWholeCurrency(row.costBasis + row.pnl)}. Open details`;

const PLOT = 250;

/** What was paid, with the gain stacked on top. A loss leaves a dashed gap where the money was. */
export function PaidAndGainedBars({
  rows,
  scale,
  onOpen,
}: {
  rows: HoldingBar[];
  /** Tallest bar in the whole account, so bars keep their size while the list is filtered. */
  scale: number;
  onOpen: (symbol: string) => void;
}) {
  return (
    <div>
      <div className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0">
        <div className="flex w-full items-end gap-2.5 sm:gap-3.5">
          {rows.map((row, i) => {
            const value = Math.max(0, row.costBasis + row.pnl);
            const kept = Math.max(2, (Math.min(row.costBasis, value) / scale) * PLOT);
            const change = Math.max(2, (Math.abs(row.pnl) / scale) * PLOT);
            const gain = row.pnl >= 0;
            return (
              <button
                key={row.symbol}
                type="button"
                aria-label={describe(row)}
                onClick={() => onOpen(row.symbol)}
                className="no-press group min-w-[3.75rem] max-w-28 flex-1 text-left"
              >
                <span className={cn("block whitespace-nowrap pb-2 text-xs", gain ? "text-primary" : "text-loss")}>{signedWhole(row.pnl)}</span>
                <span className="grow-y block" style={{ "--i": i } as React.CSSProperties}>
                  <span
                    className={cn("block rounded-t", gain ? "bg-[var(--chart-you)]" : "border border-b-0 border-dashed border-loss")}
                    style={{ height: change }}
                  />
                  <span
                    className="mt-0.5 block bg-[var(--chart-paid)] transition-colors group-hover:bg-[color-mix(in_srgb,var(--chart-paid)_80%,var(--theme-foreground))]"
                    style={{ height: kept }}
                  />
                </span>
                <span className="block border-t border-border-strong pt-2 text-sm font-semibold">{row.symbol}</span>
                <span className="block text-xs text-subtle">{formatWholeCurrency(value)}</span>
              </button>
            );
          })}
        </div>
      </div>
      <ul className="mt-5 flex flex-wrap gap-x-6 gap-y-2 text-xs text-subtle" aria-label="Key">
        <Key swatch="bg-[var(--chart-paid)]">What you paid</Key>
        <Key swatch="bg-[var(--chart-you)]">Gained</Key>
        <Key swatch="border border-dashed border-loss">Lost</Key>
      </ul>
    </div>
  );
}

/** Full color at 25%, up or down. The steps skip mixes where neither light nor dark text would be readable. */
const GAIN_STEPS = [
  { from: 0, mix: 20 },
  { from: 4, mix: 30 },
  { from: 8, mix: 40 },
  { from: 14, mix: 66 },
  { from: 20, mix: 82 },
  { from: 25, mix: 100 },
];
const LOSS_STEPS = [
  { from: 0, mix: 22 },
  { from: 5, mix: 32 },
  { from: 14, mix: 43 },
  { from: 25, mix: 55 },
];

function tileColor(pnl: number, pct: number): { background: string; strong: boolean } {
  const steps = pnl < 0 ? LOSS_STEPS : GAIN_STEPS;
  const mix = (steps.findLast((step) => Math.abs(pct) >= step.from) ?? steps[0]).mix;
  return {
    background: `color-mix(in srgb, var(${pnl < 0 ? "--chart-loss" : "--chart-you"}) ${mix}%, var(--theme-background))`,
    strong: pnl >= 0 && mix > 50,
  };
}

/** Area is value, color is gain. */
export function HoldingsHeatMap({ rows, onOpen }: { rows: HoldingBar[]; onOpen: (symbol: string) => void }) {
  const frame = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const node = frame.current;
    if (!node) return;
    const observer = new ResizeObserver(() => setSize({ width: node.clientWidth, height: node.clientHeight }));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const tiles = useMemo(() => {
    const items: HoldingsHeatmapItem[] = rows.map((row) => ({
      symbol: row.symbol,
      weight: Math.max(row.costBasis + row.pnl, 0.0001),
      pnl: row.pnl,
      pnlPercent: row.costBasis > 0 ? (row.pnl / row.costBasis) * 100 : 0,
    }));
    return layoutHoldingsHeatmapTiles(items, size.width, size.height, 3);
  }, [rows, size]);

  return (
    <div>
      <div ref={frame} className="relative -mx-[1.5px] h-[440px] overflow-hidden">
        {tiles.map((tile, i) => {
          const { background, strong } = tileColor(tile.pnl, tile.pnlPercent);
          const big = tile.width >= 96 && tile.height >= 92;
          const pct = formatWholePercent(tile.pnlPercent, true);
          return (
            <button
              key={tile.symbol}
              type="button"
              aria-label={`${tile.symbol}: ${pct}, worth ${formatWholeCurrency(tile.weight)}. Open details`}
              title={`${tile.symbol} ${pct}, ${formatWholeCurrency(tile.weight)}`}
              onClick={() => onOpen(tile.symbol)}
              className={cn(
                "no-press rise absolute flex flex-col items-start overflow-hidden rounded-md text-left focus-visible:-outline-offset-4 focus-visible:outline-foreground",
                big ? "p-3.5" : "p-2",
                strong ? "text-lime-ink" : "text-foreground"
              )}
              style={{ left: tile.x, top: tile.y, width: tile.width, height: tile.height, background, "--i": i } as React.CSSProperties}
            >
              {tile.width >= 40 && tile.height >= 28 ? (
                <span className={cn("max-w-full truncate font-semibold", big ? "text-[17px] leading-6" : "text-xs")}>{tile.symbol}</span>
              ) : null}
              {tile.width >= 52 && tile.height >= 48 ? <span className={cn("max-w-full truncate", big ? "text-base" : "text-xs")}>{pct}</span> : null}
              {big ? <span className="max-w-full truncate text-xs">{formatWholeCurrency(tile.weight)}</span> : null}
            </button>
          );
        })}
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-subtle">
        <span>Bigger tiles are worth more</span>
        <span className="flex items-center gap-2">
          Lost 25%
          <span className="flex gap-0.5" aria-hidden="true">
            {[-25, -14, -1, 0, 8, 14, 25].map((pct) => (
              <span key={pct} className="h-2.5 w-5 rounded-[2px]" style={{ background: tileColor(pct, pct).background }} />
            ))}
          </span>
          Gained 25% or more
        </span>
      </div>
    </div>
  );
}

function Key({ swatch, children }: { swatch: string; children: string }) {
  return (
    <li className="flex items-center gap-2">
      <span className={cn("h-2.5 w-2.5 rounded-[2px]", swatch)} aria-hidden="true" />
      {children}
    </li>
  );
}
