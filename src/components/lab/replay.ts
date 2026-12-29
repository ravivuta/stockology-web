import { formatDecimal } from "@/lib/numberFormat";
import type { PricePoint } from "@/lib/stock-chart";

/** One buy or sell, with the shares held once it is done. */
export type Fill = { date: string; price: number; sharesAfter: number };
export type ReplayRun = { history: PricePoint[]; startIndex: number; fills: Fill[] };
export type ReplayLines = { dates: string[]; strategy: number[]; hold: number[]; finalValue: number };
export type SymbolTrade = { date: string; action: string; price: number; profit: number | null };

/** The simulation routes clamp the starting money to this range. */
export const MIN_CAPITAL = 1_000;
export const MAX_CAPITAL = 10_000_000;
export function usedCapital(amount: number): number {
  return Math.max(MIN_CAPITAL, Math.min(MAX_CAPITAL, amount));
}

/** The symbol route lists trades without share counts. Its sizing rule gives them back. */
export function fillsFromSymbolTrades(trades: SymbolTrade[], capital: number, transactionLimit: number): Fill[] {
  let cash = capital;
  let shares = 0;
  return trades.map(({ date, action, price }) => {
    const before = shares;
    if (action === "BUY" || action === "ADD") shares += Math.floor(Math.min(cash, transactionLimit) / price);
    else if (action.startsWith("REDUCE")) shares -= Number(action.slice(7)) || 0;
    else shares = 0;
    cash += (before - shares) * price;
    return { date, price, sharesAfter: shares };
  });
}

/**
 * Day by day value, in percent, of the replayed strategy and of splitting the same money evenly and holding.
 * Returns null unless the last day lands on the total the server reported, so a wrong line is never drawn.
 */
export function buildReplay(capital: number, runs: ReplayRun[], reportedFinal: number): ReplayLines | null {
  const live = runs.map((r) => ({ ...r, at: r.startIndex, nextFill: 0, cash: 0, shares: 0, close: 0, first: 0 }));
  if (live.length === 0 || live.some((r) => r.history.length <= r.startIndex)) return null;
  const dates = [...new Set(live.flatMap((r) => r.history.slice(r.startIndex).map((p) => p.date.slice(0, 10))))].sort();
  const strategy: number[] = [];
  const hold: number[] = [];
  let finalValue = capital;

  for (const date of dates) {
    let gain = 0;
    let holdGrowth = 0;
    for (const r of live) {
      while (r.at < r.history.length && r.history[r.at].date.slice(0, 10) <= date) r.close = r.history[r.at++].close;
      if (!r.first) r.first = r.close;
      while (r.nextFill < r.fills.length && r.fills[r.nextFill].date.slice(0, 10) <= date) {
        const fill = r.fills[r.nextFill++];
        r.cash += (r.shares - fill.sharesAfter) * fill.price;
        r.shares = fill.sharesAfter;
      }
      gain += r.cash + r.shares * r.close;
      if (r.first) holdGrowth += r.close / r.first - 1;
    }
    finalValue = capital + gain;
    strategy.push((gain / capital) * 100);
    hold.push((holdGrowth / live.length) * 100);
  }
  const matches = Math.abs(finalValue - reportedFinal) <= Math.max(1, capital * 0.0001);
  return matches ? { dates, strategy, hold, finalValue } : null;
}

/**
 * The same replay in dollars, compared with putting all of `capital` into `benchmark` on the first day.
 * `hold` is empty when the benchmark has no close on or before that first day.
 */
export function dollarReplay(lines: ReplayLines, capital: number, benchmark: PricePoint[]): ReplayLines {
  const strategy = lines.strategy.map((pct) => capital * (1 + pct / 100));
  const points = benchmark
    .filter((p) => Number.isFinite(p.close) && p.close > 0)
    .map((p) => ({ date: p.date.slice(0, 10), close: p.close }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const hold: number[] = [];
  let at = 0;
  let close = 0;
  let shares = 0;
  for (const date of lines.dates) {
    while (at < points.length && points[at].date <= date) close = points[at++].close;
    if (!close) return { ...lines, strategy, hold: [] };
    if (!shares) shares = capital / close;
    hold.push(shares * close);
  }
  return { ...lines, strategy, hold };
}

const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const MONTH = new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

export function formatDay(date: string): string {
  const at = new Date(`${date.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(at.getTime()) ? date : DAY.format(at);
}

export function formatMonth(date: string): string {
  const at = new Date(`${date.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(at.getTime()) ? date : MONTH.format(at);
}

export function formatPct(value: number, signed = true): string {
  const text = formatDecimal(Math.abs(value));
  const sign = text === "0.00" ? "" : value < 0 ? "−" : signed ? "+" : "";
  return `${sign}${text}%`;
}
