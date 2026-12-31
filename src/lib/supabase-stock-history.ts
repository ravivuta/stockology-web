import type { SupabaseClient } from "@supabase/supabase-js";
import {
  cachedHistoryCanAppendTail,
  getCachedHistoricalPricePoints,
  historicalPriceCacheGeneration,
  lastCompletedUSSessionDate,
  markHistoricalSplitPending,
  markHistoricalWindowFetched,
  parseTickerTimestamp,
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
const splitChecks = new Map<string, number>();
const missingHistoryChecks = new Map<string, { session: string; checkedAt: number; days: number }>();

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

async function reloadAdjustedSplitHistory(supabase: SupabaseClient, symbol: string): Promise<boolean> {
  const cached = getCachedHistoricalPricePoints(symbol, 0);
  const confirmed = getCachedHistoricalPricePoints(symbol, 0, false)?.points ?? [];
  if (!cached || confirmed.length === 0) return false;
  const generation = historicalPriceCacheGeneration(symbol);
  const lastIndex = confirmed.length - 1;
  const probePoints = [...new Set([0, Math.floor(lastIndex / 4), Math.floor(lastIndex / 2), Math.floor(lastIndex * 3 / 4), lastIndex])]
    .map((index) => confirmed[index]);
  const probe = await supabase.from("historical_prices")
    .select("date, adjusted_close")
    .eq("symbol", symbol)
    .in("date", probePoints.map((point) => point.date));
  if (probe.error) return false;
  const probeByDate = new Map(((probe.data ?? []) as HistoryRow[]).map((row) => [rowDate(row.date), Number(row.adjusted_close)]));
  if (probePoints.some((point) => !(Number(probeByDate.get(point.date)) > 0))) return false;
  if (!probePoints.some((point) => Math.abs((probeByDate.get(point.date) ?? point.close) / point.close - 1) > 0.01)) return false;
  const from = cached.points[0]?.date ?? fromDateIso(cached.fetchedWindowDays);
  const rows: HistoryRow[] = [];
  const pageSize = 500;
  for (let offset = 0; offset < 50_000; offset += pageSize) {
    const result = await supabase.from("historical_prices")
      .select("date, close, adjusted_close")
      .eq("symbol", symbol)
      .gte("date", from)
      .order("date", { ascending: false })
      .range(offset, offset + pageSize - 1);
    if (result.error) return false;
    const page = (result.data ?? []) as HistoryRow[];
    if (page.some((row) => !(Number(row.adjusted_close) > 0) || !Number.isFinite(Number(row.adjusted_close)))) return false;
    rows.push(...page);
    if (page.length < pageSize) break;
    if (offset + pageSize >= 50_000) return false;
  }
  const points = pointsFromHistoryRows(rows);
  const byDate = new Map(points.map((point) => [point.date, point.close]));
  if (confirmed.some((point) => !byDate.has(point.date))) return false;
  if (!confirmed.some((point) => Math.abs((byDate.get(point.date) ?? point.close) / point.close - 1) > 0.01)) return false;
  return setCachedHistoricalPricePoints(symbol, points, {
    replace: true,
    windowDays: Math.max(cached.fetchedWindowDays, points.length),
    expectedGeneration: generation,
  });
}

export async function reimportDetectedSplitHistory(supabase: SupabaseClient, symbol: string): Promise<boolean> {
  try {
    markHistoricalSplitPending(symbol);
    return await reloadAdjustedSplitHistory(supabase, symbol.trim().toUpperCase());
  } catch {
    return false;
  }
}

export async function reimportHistoryIfSplitSuspected(
  supabase: SupabaseClient, symbol: string, price: number, timestamp: string | null | undefined
): Promise<boolean> {
  const normalized = symbol.trim().toUpperCase();
  if (!normalized) return false;
  const cached = getCachedHistoricalPricePoints(normalized, 0, false);
  if (!cached?.pendingSplitSince) {
    const observed = parseTickerTimestamp(timestamp);
    if (!observed || !Number.isFinite(observed.getTime()) || !Number.isFinite(price) || price <= 0) return false;
    const formatter = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
    const today = formatter.format(new Date());
    if (formatter.format(observed) !== today) return false;
    const previous = cached?.points.filter((point) => point.date < today).at(-1)?.close;
    if (!previous || Math.max(previous, price) / Math.min(previous, price) < 1.15) return false;
    markHistoricalSplitPending(normalized);
  }
  const pendingSince = getCachedHistoricalPricePoints(normalized, 0)?.pendingSplitSince ?? Date.now();
  const retryMs = Date.now() - pendingSince >= 7 * 24 * 60 * 60 * 1000 ? 24 * 60 * 60 * 1000 : 15 * 60 * 1000;
  if (Date.now() - (splitChecks.get(normalized) ?? 0) < retryMs) return false;
  splitChecks.set(normalized, Date.now());
  try {
    return await reloadAdjustedSplitHistory(supabase, normalized);
  } catch {
    return false;
  }
}

async function loadFromRest(
  supabase: SupabaseClient,
  symbol: string,
  daysToLoad: number,
  range?: { afterDate?: string; beforeDate?: string }
): Promise<{ rows: HistoryRow[]; error: string | null }> {
  const rows: HistoryRow[] = [];
  const pageSize = 1000;
  let afterDate = range?.afterDate;
  let beforeDate = range?.beforeDate;
  const fullFrom = fromDateIso(daysToLoad);

  while (rows.length < daysToLoad) {
    let query = supabase
      .from("historical_prices")
      .select("date, close, adjusted_close")
      .eq("symbol", symbol)
      .order("date", { ascending: false })
      .limit(pageSize);
    if (afterDate) query = query.gt("date", afterDate);
    else if (!beforeDate) query = query.gte("date", fullFrom);
    if (beforeDate) query = query.lt("date", beforeDate);
    const rest = await query;
    if (rest.error) return { rows, error: rest.error.message };
    const page = (rest.data ?? []) as HistoryRow[];
    if (page.length === 0) break;
    rows.push(...page);
    if (page.length < pageSize) break;
    const dates = page.map((row) => rowDate(row.date)).filter((date) => date.length === 10).sort();
    if (range?.afterDate && dates.length > 0) afterDate = dates[dates.length - 1];
    else if (dates.length > 0) beforeDate = dates[0];
    else break;
  }

  return { rows, error: null };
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
  const generation = historicalPriceCacheGeneration(sym);
  const cached = getCachedHistoricalPricePoints(sym, n);
  const cachedAll = getCachedHistoricalPricePoints(sym, 0);
  if (cachedAll?.points.length) {
    const tail = cachedHistoryCanAppendTail(sym, n);
    if (tail && !cachedAll.isFresh) {
      const rest = await loadFromRest(supabase, sym, n, { afterDate: tail.newestDate });
      if (historicalPriceCacheGeneration(sym) !== generation) {
        return { points: getCachedHistoricalPricePoints(sym, n)?.points ?? [], error: null };
      }
      const added = pointsFromHistoryRows(rest.rows).filter((point) => point.date > tail.newestDate);
      if (added.length === 0 && !rest.error) {
        markHistoricalPriceCacheFresh(sym);
      } else {
        const lastCachedClose = tail.points.find((point) => point.date === tail.newestDate)?.close ?? 0;
        const firstNew = added[0];
        if (lastCachedClose > 0 && firstNew && storedCloseMovedSharply(lastCachedClose, firstNew.close)) {
          markHistoricalSplitPending(sym);
          await reloadAdjustedSplitHistory(supabase, sym).catch(() => false);
          return { points: getCachedHistoricalPricePoints(sym, n)?.points ?? [], error: null };
        }
        if (added.length > 0) {
          setCachedHistoricalPricePoints(sym, added, { replace: false, windowDays: n, expectedGeneration: generation });
        }
      }
    }
    const confirmed = getCachedHistoricalPricePoints(sym, 0, false);
    const confirmedCount = confirmed?.points.length ?? 0;
    const windowDays = confirmed?.fetchedWindowDays ?? confirmedCount;
    const oldestDate = confirmed?.points[0]?.date;
    if (confirmedCount < n && windowDays < n && oldestDate) {
      const older = await loadFromRest(supabase, sym, n - confirmedCount, { beforeDate: oldestDate });
      if (historicalPriceCacheGeneration(sym) !== generation) {
        return { points: getCachedHistoricalPricePoints(sym, n)?.points ?? [], error: null };
      }
      const added = pointsFromHistoryRows(older.rows).filter((point) => point.date < oldestDate);
      if (added.length > 0) {
        setCachedHistoricalPricePoints(sym, added, { replace: false, windowDays: n, expectedGeneration: generation });
      }
      const updatedCount = getCachedHistoricalPricePoints(sym, 0, false)?.points.length ?? 0;
      if (added.length === 0 || updatedCount < n) markHistoricalWindowFetched(sym, n);
    }
    return { points: getCachedHistoricalPricePoints(sym, n)?.points ?? cachedAll.points.slice(-n), error: null };
  }
  if (cached?.isFresh && cached.points.length > 0) {
    return { points: cached.points, error: null };
  }
  const missingCheck = missingHistoryChecks.get(sym);
  const missingAge = Date.now() - (missingCheck?.checkedAt ?? 0);
  if (missingCheck && missingCheck.days >= n &&
      missingCheck.session === lastCompletedUSSessionDate() && missingAge >= 0 && missingAge < 60 * 60 * 1000) {
    return { points: [], error: "No data available" };
  }

  const reloadDays = n;
  const rest = await loadFromRest(supabase, sym, reloadDays);
  if (historicalPriceCacheGeneration(sym) !== generation) {
    return { points: getCachedHistoricalPricePoints(sym, n)?.points ?? [], error: null };
  }
  let points = pointsFromHistoryRows(rest.rows);
  let confirmedEmpty = false;

  if (points.length === 0) {
    const rpc = await loadFromRpc(supabase, sym, reloadDays);
    if (historicalPriceCacheGeneration(sym) !== generation) {
      return { points: getCachedHistoricalPricePoints(sym, n)?.points ?? [], error: null };
    }
    if (rpc.error && rest.error) {
      if (cached?.points.length) return { points: cached.points, error: null };
      return { points: [], error: rpc.error };
    }
    points = pointsFromHistoryRows(rpc.rows);
    confirmedEmpty = !rest.error && !rpc.error && points.length === 0;
  }

  if (points.length === 0) {
    if (confirmedEmpty) {
      missingHistoryChecks.set(sym, { session: lastCompletedUSSessionDate(), checkedAt: Date.now(), days: n });
    }
    if (cached?.points.length) return { points: cached.points, error: null };
    return { points: [], error: rest.error ?? "No data available" };
  }

  missingHistoryChecks.delete(sym);
  setCachedHistoricalPricePoints(sym, points, { replace: false, windowDays: reloadDays, expectedGeneration: generation });
  return { points: getCachedHistoricalPricePoints(sym, n)?.points ?? points, error: null };
}
