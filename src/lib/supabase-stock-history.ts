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

type HistoricalPricePointsResult = { points: PricePoint[]; error: string | null };

const inFlightHistoryRequests = new Map<string, Promise<HistoricalPricePointsResult>>();

const MAX_DAYS = 2000;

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

/** Chart and SMA plot the stored split-adjusted close. Raw close is only a missing-adj fallback. */
function storedChartClose(row: HistoryRow): number {
  const adjusted = row.adjusted_close != null ? Number(row.adjusted_close) : NaN;
  if (Number.isFinite(adjusted) && adjusted > 0) return adjusted;
  const rawClose = row.close != null ? Number(row.close) : NaN;
  return Number.isFinite(rawClose) && rawClose > 0 ? rawClose : NaN;
}

function pointsFromHistoryRows(rows: HistoryRow[]): PricePoint[] {
  return rows
    .map((row) => ({ date: rowDate(row.date), close: storedChartClose(row) }))
    .filter((point) => point.date.length === 10 && Number.isFinite(point.close) && point.close > 0)
    .sort((a, b) => a.date.localeCompare(b.date));
}

function storedCloseMovedSharply(previous: number, next: number): boolean {
  if (!(previous > 0) || !(next > 0)) return false;
  return Math.abs(next - previous) / previous >= 0.25;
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
export function fetchHistoricalPricePoints(
  supabase: SupabaseClient,
  symbol: string,
  days = 400
): Promise<HistoricalPricePointsResult> {
  const sym = symbol.trim().toUpperCase();
  if (!sym) return Promise.resolve({ points: [], error: "Missing symbol" });

  const n = Math.min(Math.max(Math.floor(days), 1), MAX_DAYS);
  const key = `${sym}:${n}`;
  const existing = inFlightHistoryRequests.get(key);
  if (existing) return existing;

  const request = fetchHistoricalPricePointsUnshared(supabase, sym, n).finally(() => {
    if (inFlightHistoryRequests.get(key) === request) inFlightHistoryRequests.delete(key);
  });
  inFlightHistoryRequests.set(key, request);
  return request;
}

async function fetchHistoricalPricePointsUnshared(
  supabase: SupabaseClient,
  sym: string,
  n: number
): Promise<HistoricalPricePointsResult> {
  const cached = getCachedHistoricalPricePoints(sym, n);
  if (cached?.isFresh && cached.points.length > 0) {
    return { points: cached.points, error: null };
  }

  const tail = cachedHistoryCanAppendTail(sym, n);
  if (tail) {
    const rest = await loadFromRest(supabase, sym, n, tail.newestDate);
    const added = pointsFromHistoryRows(rest.rows);
    if (added.length === 0 && !rest.error) {
      markHistoricalPriceCacheFresh(sym);
      return { points: tail.points.slice(-n), error: null };
    }
    const lastCachedClose = tail.points[tail.points.length - 1]?.close ?? 0;
    const firstNew = added[0];
    if (lastCachedClose > 0 && firstNew && storedCloseMovedSharply(lastCachedClose, firstNew.close)) {
      // Large move: reload the stored adjusted closes. Do not rescale older rows on the client.
    } else if (added.length > 0) {
      setCachedHistoricalPricePoints(sym, added, { replace: false, windowDays: n });
      const merged = getCachedHistoricalPricePoints(sym, n);
      if (merged?.points.length) return { points: merged.points, error: null };
    }
  }

  const rest = await loadFromRest(supabase, sym, n);
  let points = pointsFromHistoryRows(rest.rows);

  if (points.length === 0) {
    const rpc = await loadFromRpc(supabase, sym, n);
    if (rpc.error && rest.error) {
      if (cached?.points.length) return { points: cached.points, error: null };
      return { points: [], error: rpc.error };
    }
    points = pointsFromHistoryRows(rpc.rows);
  }

  if (points.length === 0) {
    if (cached?.points.length) return { points: cached.points, error: null };
    return { points: [], error: rest.error ?? "No data available" };
  }

  setCachedHistoricalPricePoints(sym, points, { replace: true, windowDays: n });
  return { points, error: null };
}
