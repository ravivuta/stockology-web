"use client";

import Link from "next/link";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { StockHolding } from "@/store/portfolioStore";
import { formatWholePercent } from "@/lib/numberFormat";
import { cn } from "@/lib/utils";
import { useMoney } from "@/components/dashboard/amounts";

type Tile = { x: number; y: number; w: number; h: number };

/** Squarified treemap: areas match `values` (largest first) and tiles stay close to square. */
export function squarify(values: number[], width: number, height: number): Tile[] {
  const total = values.reduce((a, v) => a + v, 0);
  const areas = values.map((v) => (v / total) * width * height);
  const out: Tile[] = [];
  let [x, y, w, h] = [0, 0, width, height];
  for (let i = 0; i < areas.length; ) {
    const side = Math.min(w, h);
    const worst = (row: number[]) => {
      const depth = row.reduce((a, v) => a + v, 0) / side;
      return Math.max(...row.map((v) => Math.max(depth / (v / depth), v / depth / depth)));
    };
    const row = [areas[i]];
    while (i + row.length < areas.length && worst([...row, areas[i + row.length]]) <= worst(row)) row.push(areas[i + row.length]);
    const depth = row.reduce((a, v) => a + v, 0) / side;
    let at = 0;
    for (const area of row) {
      const length = area / depth;
      out.push(w >= h ? { x, y: y + at, w: depth, h: length } : { x: x + at, y, w: length, h: depth });
      at += length;
    }
    if (w >= h) [x, w] = [x + depth, w - depth];
    else [y, h] = [y + depth, h - depth];
    i += row.length;
  }
  return out;
}

/** Gains deepen toward lime. The step in the middle keeps text readable on either side of it. */
function look(gain: number): { background: string; ink: string } {
  if (gain <= 0) return { background: `color-mix(in srgb, var(--chart-loss) ${gain === 0 ? 0 : Math.round(18 + Math.min(1, -gain / 30) * 24)}%, var(--theme-muted))`, ink: "text-foreground" };
  const mix = gain < 15 ? 12 + (gain / 15) * 20 : 56 + Math.min(1, (gain - 15) / 45) * 32;
  return { background: `color-mix(in srgb, var(--lime) ${Math.round(mix)}%, var(--theme-muted))`, ink: gain < 15 ? "text-foreground" : "text-lime-ink" };
}

export function HeatMap({ stocks }: { stocks: StockHolding[] }) {
  const { shown, money } = useMoney();
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const watch = new ResizeObserver(() => setWidth(el.clientWidth));
    setWidth(el.clientWidth);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const height = width < 640 ? 560 : 460;
  const items = useMemo(
    () =>
      stocks
        .map((stock) => ({ stock, value: stock.quantity * (stock.lastPrice ?? 0) }))
        .filter((r) => r.value > 0)
        .sort((a, b) => b.value - a.value),
    [stocks]
  );
  const tiles = useMemo(() => (width > 0 && items.length > 0 ? squarify(items.map((r) => r.value), width, height) : []), [items, width, height]);

  return (
    <div>
      <p className="mb-3 text-sm text-subtle">Size is value. Brighter green is a larger gain, red is a loss, and stripes are ETFs.</p>
      <div ref={ref} className="relative -m-0.5" style={{ height }}>
        {tiles.map((t, i) => {
          const { stock, value } = items[i];
          const gain = stock.averageCost > 0 ? ((stock.lastPrice ?? 0) / stock.averageCost - 1) * 100 : 0;
          const { background, ink } = look(gain);
          const big = t.w > 104 && t.h > 88;
          const text = t.w > 46 && t.h > 40;
          const change = formatWholePercent(gain, true);
          return (
            <Link
              key={stock.symbol}
              href={`/stock/${encodeURIComponent(stock.symbol)}`}
              title={`${stock.name || stock.symbol}: ${change}${shown ? `, ${money(value)}` : ""}`}
              aria-label={`${stock.symbol}${stock.isETF ? ", ETF" : ""}, ${change}${shown ? `, ${money(value)}` : ""}`}
              className="rise group absolute p-0.5"
              style={{ left: t.x, top: t.y, width: t.w, height: t.h, "--i": i } as React.CSSProperties}
            >
              <span
                className={cn("block h-full overflow-hidden rounded-md leading-tight group-hover:underline", ink, big ? "p-3.5" : "px-2 py-1.5")}
                style={{
                  backgroundColor: background,
                  backgroundImage: stock.isETF
                    ? "repeating-linear-gradient(135deg, color-mix(in srgb, currentColor 16%, transparent) 0 1px, transparent 1px 9px)"
                    : undefined,
                }}
              >
                {text ? (
                  <>
                    <span className={cn("block font-semibold", big ? "text-lg" : "text-xs")}>{stock.symbol}</span>
                    <span className={cn("block", big ? "text-lg" : "text-xs")}>{change}</span>
                    {big && shown ? <span className="mt-0.5 block text-sm">{money(value)}</span> : null}
                  </>
                ) : null}
              </span>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
