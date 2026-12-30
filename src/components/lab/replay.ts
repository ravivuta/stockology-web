import { monthlyReleasesByDate, type LabFunding } from "@/lib/lab-monthly-funding";
import { formatDecimal } from "@/lib/numberFormat";
import type { PricePoint } from "@/lib/stock-chart";

/** One buy or sell, with the shares held once it is done. */
export type Fill = { date: string; price: number; sharesAfter: number };
export type ReplayRun = { history: PricePoint[]; startIndex: number; fills: Fill[] };
export type ReplayLines = { dates: string[]; strategy: number[]; hold: number[]; finalValue: number };
export type SymbolTrade = { date: string; action: string; price: number; profit: number | null; sharesAfter: number };

/** The simulation routes clamp the starting money to this range. */
export const MIN_CAPITAL = 1_000;
export const MAX_CAPITAL = 10_000_000;
export function usedCapital(amount: number): number {
  return Math.max(MIN_CAPITAL, Math.min(MAX_CAPITAL, amount));
}

/** The one-stock replay accepts any positive max investment. */
export function usedMaxInvestment(amount: number): number {
  return Math.max(1, Math.min(MAX_CAPITAL, amount));
}

/**
 * Day by day value, in percent, of the replayed strategy and of splitting the same money evenly and holding.
 * Returns null unless the last day lands on the total the server reported, so a wrong line is never drawn.
 */
export function buildReplay(capital: number, runs: ReplayRun[], reportedFinal: number, funding?: LabFunding): ReplayLines | null {
  const live = runs.map((r) => ({ ...r, at: r.startIndex, nextFill: 0, cash: 0, shares: 0, close: 0, first: 0 }));
  if (live.length === 0 || live.some((r) => r.history.length <= r.startIndex)) return null;
  const dates = [...new Set(live.flatMap((r) => r.history.slice(r.startIndex).map((p) => p.date.slice(0, 10))))].sort();
  const strategy: number[] = [];
  const hold: number[] = [];
  let finalValue = capital;
  const releases = funding?.monthly ? monthlyReleasesByDate(dates, capital, funding.years) : null;
  let released = 0;

  for (const date of dates) {
    released += releases?.get(date) ?? 0;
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
    // Monthly funding leaves unreleased cash out of the total, so the line rises as cash is released.
    finalValue = (releases ? released : capital) + gain;
    strategy.push(((finalValue - capital) / capital) * 100);
    hold.push((holdGrowth / live.length) * 100);
  }
  const matches = Math.abs(finalValue - reportedFinal) <= Math.max(1, capital * 0.0001);
  return matches ? { dates, strategy, hold, finalValue } : null;
}

/**
 * The same replay in dollars, compared with putting all of `capital` into `benchmark` on the first day.
 * `hold` is empty when the benchmark has no close on or before that first day.
 */
export function dollarReplay(lines: ReplayLines, capital: number, benchmark: PricePoint[], funding?: LabFunding): ReplayLines {
  const strategy = lines.strategy.map((pct) => capital * (1 + pct / 100));
  const points = benchmark
    .filter((p) => Number.isFinite(p.close) && p.close > 0)
    .map((p) => ({ date: p.date.slice(0, 10), close: p.close }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const hold: number[] = [];
  let at = 0;
  let close = 0;
  let shares = 0;
  const releases = funding?.monthly ? monthlyReleasesByDate(lines.dates, capital, funding.years) : null;
  for (const date of lines.dates) {
    while (at < points.length && points[at].date <= date) close = points[at++].close;
    if (!close) return { ...lines, strategy, hold: [] };
    if (releases) {
      const slice = releases.get(date) ?? 0;
      if (slice > 0) shares += slice / close;
    } else if (!shares) shares = capital / close;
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
