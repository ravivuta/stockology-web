import type { SupabaseClient } from "@supabase/supabase-js";
import {
  cachedHistoryCanAppendTail,
  getCachedHistoricalPricePoints,
  markHistoricalPriceCacheFresh,
  setCachedHistoricalPricePoints,
} from "@/lib/historical-price-cache";
import type { PricePoint } from "@/lib/stock-chart";

type HistoryRow = {
  date: unknown;
  close: number | null;
  adjusted_close?: number | null;
};

const MAX_DAYS = 2000;
// Integer 2:1+ only. Fractional ratios (4:3, 3:2) match ordinary crash/rebound
// sessions. NVDA 2026-11-20 125.53 → 2026-11-23 165.05 is +31% and is not a split.
const CANONICAL_SPLIT_RATIOS = [2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
const SPLIT_RATIO_MATCH_TOLERANCE = 0.03;

function nearestCanonicalSplitRatio(observed: number): number | null {
  if (!Number.isFinite(observed) || observed <= 1.2) return null;

  let best: number | null = null;
  let bestError = Number.POSITIVE_INFINITY;
  for (const ratio of CANONICAL_SPLIT_RATIOS) {
    const relError = Math.abs(observed - ratio) / ratio;
    if (relError < bestError) {
      bestError = relError;
      best = ratio;
    }
  }

  return best != null && bestError <= SPLIT_RATIO_MATCH_TOLERANCE ? best : null;
}

function splitScaleForOlder(older: number, newer: number): number | null {
  if (!(older > 0) || !(newer > 0)) return null;
  const forward = nearestCanonicalSplitRatio(older / newer);
  if (forward) return 1 / forward;
  const reverse = nearestCanonicalSplitRatio(newer / older);
  if (reverse) return reverse;
  return null;
}

function normalizeSplitContinuity(pointsAsc: PricePoint[]): PricePoint[] {
  if (pointsAsc.length < 3) return pointsAsc;

  const normalized = pointsAsc.map((point) => ({ ...point }));
  let cumulativeScale = 1;

  for (let i = pointsAsc.length - 2; i >= 0; i -= 1) {
    const older = Number(pointsAsc[i]?.close);
    const newer = Number(pointsAsc[i + 1]?.close);
    if (!Number.isFinite(older) || !Number.isFinite(newer) || older <= 0 || newer <= 0) {
      continue;
    }

    const scale = splitScaleForOlder(older, newer);
    if (scale != null) {
      cumulativeScale *= scale;
    }

    normalized[i] = {
      ...normalized[i],
      close: older * cumulativeScale,
    };
  }

  return normalized.filter((p) => Number.isFinite(p.close) && p.close > 0);
}

/** Match iOS ChartDataService / SupabaseHistoricalService date parsing. */
function rowDate(value: unknown): string {
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }

  const raw = typeof value === "string" ? value.trim() : value != null ? String(value).trim() : "";
  const matched = raw.match(/(\d{4}-\d{2}-\d{2})/);
  return matched?.[1] ?? "";
}

function fromDateIso(days: number): string {
  const calendarDaysBack = Math.max(1, Math.ceil(days * 1.5));
  const from = new Date();
  from.setUTCDate(from.getUTCDate() - calendarDaysBack);
  return from.toISOString().slice(0, 10);
}

/**
 * True when adjusted_close jumps by a canonical split ratio but raw close does not.
 * That is a misapplied split (VUG/VGT 1Y cliffs), not a real corporate action.
 */
function adjustedCloseLooksMisapplied(
  rows: { date: string; rawClose: number; adjustedClose: number | null }[]
): boolean {
  const ordered = [...rows]
    .filter((row) => row.date.length === 10 && row.rawClose > 0 && row.adjustedClose != null && row.adjustedClose > 0)
    .sort((a, b) => a.date.localeCompare(b.date));
  for (let i = 1; i < ordered.length; i += 1) {
    const older = ordered[i - 1]!;
    const newer = ordered[i]!;
    const adjJump = splitScaleForOlder(older.adjustedClose as number, newer.adjustedClose as number);
    if (adjJump == null) continue;
    if (splitScaleForOlder(older.rawClose, newer.rawClose) == null) return true;
  }
  return false;
}

/**
 * Plot adjusted_close only when it is a continuous split/dividend series.
 * Never treat close/adj on one row as a split ratio for other rows — that is the
 * VUG/VGT 800% 1Y error.
 */
function pointsFromHistoryRows(rows: HistoryRow[], closeIsRaw: boolean): PricePoint[] {
  const rowTuples = rows.map((row) => {
    const rawClose = row.close != null ? Number(row.close) : NaN;
    const adjusted = row.adjusted_close != null ? Number(row.adjusted_close) : NaN;
    return {
      date: rowDate(row.date),
      rawClose: Number.isFinite(rawClose) && rawClose > 0 ? rawClose : NaN,
      adjustedClose: Number.isFinite(adjusted) && adjusted > 0 ? adjusted : null,
    };
  });

  const adjMisapplied = closeIsRaw && adjustedCloseLooksMisapplied(rowTuples);

  const resolved = rowTuples.map((row) => {
    if (!adjMisapplied && row.adjustedClose != null) {
      return { date: row.date, close: row.adjustedClose };
    }
    return { date: row.date, close: row.rawClose };
  });

  const sortedResolved = resolved
    .filter((p) => p.date.length === 10 && Number.isFinite(p.close) && p.close > 0)
    .sort((a, b) => a.date.localeCompare(b.date));

  if (adjMisapplied) {
    return normalizeSplitContinuity(sortedResolved);
  }

  return sortedResolved;
}

async function loadFromRest(
  supabase: SupabaseClient,
  symbol: string,
  daysToLoad: number,
  afterDate?: string
): Promise<{ rows: HistoryRow[]; error: string | null }> {
  const fromStr = afterDate || fromDateIso(daysToLoad);
  let query = supabase
    .from("historical_prices")
    .select("date, close, adjusted_close")
    .eq("symbol", symbol)
    .order("date", { ascending: false })
    .limit(afterDate ? Math.min(40, daysToLoad) : daysToLoad);
  query = afterDate ? query.gt("date", afterDate) : query.gte("date", fromStr);
  const rest = await query;

  if (rest.error) {
    return { rows: [], error: rest.error.message };
  }
  return { rows: (rest.data ?? []) as HistoryRow[], error: null };
}

async function loadFromRpc(
  supabase: SupabaseClient,
  symbol: string,
  daysToLoad: number
): Promise<{ rows: HistoryRow[]; error: string | null }> {
  const rpc = await supabase.rpc("get_historical_prices", {
    p_symbol: symbol,
    p_days: daysToLoad,
  });
  if (rpc.error) {
    return { rows: [], error: rpc.error.message };
  }
  return { rows: (rpc.data ?? []) as HistoryRow[], error: null };
}

/**
 * iOS chart/SMA/vs-SPY history: GET `historical_prices` and plot `adjusted_close`.
 * Web uses the same table read; RPC is only a fallback when that read is empty or errors.
 */
export async function fetchHistoricalPricePoints(
  supabase: SupabaseClient,
  symbol: string,
  days = 400
): Promise<{ points: PricePoint[]; error: string | null }> {
  const sym = symbol.trim().toUpperCase();
  if (!sym) return { points: [], error: "Missing symbol" };

  const n = Math.min(Math.max(Math.floor(days), 1), MAX_DAYS);
  const cached = getCachedHistoricalPricePoints(sym, n);
  if (cached?.isFresh && cached.points.length > 0) {
    return { points: cached.points, error: null };
  }

  const tail = cachedHistoryCanAppendTail(sym, n);
  if (tail) {
    const rest = await loadFromRest(supabase, sym, n, tail.newestDate);
    const added = pointsFromHistoryRows(rest.rows, true);
    if (added.length === 0 && !rest.error) {
      markHistoricalPriceCacheFresh(sym);
      return { points: tail.points.slice(-n), error: null };
    }
    const lastCachedClose = tail.points[tail.points.length - 1]?.close ?? 0;
    const firstNew = added[0];
    if (
      lastCachedClose > 0 &&
      firstNew &&
      splitScaleForOlder(lastCachedClose, firstNew.close) != null
    ) {
      // Split-sized jump: reload the window so pre-split adjusted closes stay aligned.
    } else if (added.length > 0) {
      setCachedHistoricalPricePoints(sym, added, { replace: false, windowDays: n });
      const merged = getCachedHistoricalPricePoints(sym, n);
      if (merged?.points.length) return { points: merged.points, error: null };
    }
  }

  const rest = await loadFromRest(supabase, sym, n);
  let points = pointsFromHistoryRows(rest.rows, true);

  if (points.length === 0) {
    const rpc = await loadFromRpc(supabase, sym, n);
    if (rpc.error && rest.error) {
      if (cached?.points.length) return { points: cached.points, error: null };
      return { points: [], error: rpc.error };
    }
    points = pointsFromHistoryRows(rpc.rows, false);
  }

  if (points.length === 0) {
    if (cached?.points.length) return { points: cached.points, error: null };
    return { points: [], error: rest.error ?? "No data available" };
  }

  setCachedHistoricalPricePoints(sym, points, { replace: true, windowDays: n });
  return { points, error: null };
}
