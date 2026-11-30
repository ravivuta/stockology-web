"use client";

import { useEffect, useMemo, useState } from "react";
import { loadHistoricalPayloadBySymbol } from "@/lib/historical-price-client";
import { cachedOneYearChangePercent } from "@/lib/one-year-price-change";

type PricedSymbol = { symbol: string; lastPrice?: number };

export function useOneYearChangePercents(items: readonly PricedSymbol[]): Record<string, number | null> {
  const [tick, setTick] = useState(0);
  const symbolsKey = items
    .map((item) => item.symbol.trim().toUpperCase())
    .filter(Boolean)
    .sort()
    .join(",");
  const priceKey = items.map((item) => `${item.symbol}:${item.lastPrice ?? ""}`).sort().join("|");

  const percents = useMemo(() => {
    const out: Record<string, number | null> = {};
    for (const item of items) {
      const symbol = item.symbol.trim().toUpperCase();
      if (!symbol) continue;
      out[symbol] = cachedOneYearChangePercent(symbol, item.lastPrice);
    }
    return out;
  }, [items, priceKey, tick]);

  useEffect(() => {
    const missing = symbolsKey.split(",").filter((symbol) => symbol && cachedOneYearChangePercent(symbol) == null);
    if (missing.length === 0) return;
    let cancelled = false;
    void loadHistoricalPayloadBySymbol(missing, 420).then(() => {
      if (!cancelled) setTick((value) => value + 1);
    });
    return () => {
      cancelled = true;
    };
  }, [symbolsKey]);

  return percents;
}

export function yearChangeTextClass(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "text-subtle";
  if (value > 0) return "font-bold text-emerald-700 dark:text-emerald-400";
  if (value < 0) return "font-bold text-red-700 dark:text-[#ff6157]";
  return "text-subtle";
}
