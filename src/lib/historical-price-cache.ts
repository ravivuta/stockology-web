import { setLocalStorageItem } from "@/lib/local-storage-quota";
import type { PricePoint } from "@/lib/stock-chart";

const STORAGE_PREFIX = "stocks-pm-historical-price-cache:v8:";
type HistoricalPriceCacheEntry = {
  points: PricePoint[];
  fetchedAt: number;
  etDay: string;
  fetchedWindowDays?: number;
  provisionalDates?: string[];
  pendingSplitSince?: number;
  emptyCheckSession?: string;
  emptyCheckAt?: number;
};

const historyBySymbol = new Map<string, HistoricalPriceCacheEntry>();
const generationsBySymbol = new Map<string, number>();
const listenersBySymbol = new Map<string, Set<() => void>>();

function normalizeSymbol(symbol: string): string {
  return symbol.trim().toUpperCase();
}

export function parseTickerTimestamp(timestamp: string | null | undefined): Date | null {
  if (!timestamp) return null;
  const value = timestamp.trim().replace(" ", "T");
  const normalized = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(value) ? `${value}Z` : value;
  const parsed = new Date(normalized);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

export function historicalPriceCacheGeneration(symbol: string): number {
  return generationsBySymbol.get(normalizeSymbol(symbol)) ?? 0;
}

export function subscribeHistoricalPriceUpdates(symbol: string, listener: () => void): () => void {
  const normalized = normalizeSymbol(symbol);
  const listeners = listenersBySymbol.get(normalized) ?? new Set<() => void>();
  listeners.add(listener);
  listenersBySymbol.set(normalized, listeners);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) listenersBySymbol.delete(normalized);
  };
}

function notifyHistoryUpdated(symbol: string): void {
  listenersBySymbol.get(symbol)?.forEach((listener) => listener());
}

function storageKey(symbol: string): string {
  return `${STORAGE_PREFIX}${symbol}`;
}

function currentEtDay(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function etDateParts(now: Date): { ymd: string; hour: number; weekday: string } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    hour: "numeric",
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return {
    ymd: `${get("year")}-${get("month")}-${get("day")}`,
    hour: Number(get("hour")),
    weekday: get("weekday"),
  };
}

function shiftYmd(ymd: string, days: number): string {
  const [year, month, day] = ymd.split("-").map(Number);
  const utc = Date.UTC(year, (month ?? 1) - 1, (day ?? 1) + days);
  return new Date(utc).toISOString().slice(0, 10);
}

function utcWeekday(ymd: string): number {
  const [year, month, day] = ymd.split("-").map(Number);
  return new Date(Date.UTC(year, (month ?? 1) - 1, day ?? 1)).getUTCDay();
}

/** Last US cash session that should already have an EOD bar (weekdays after 4pm ET). */
export function lastCompletedUSSessionDate(now = new Date()): string {
  const { ymd, hour, weekday } = etDateParts(now);
  const isWeekday = !["Sat", "Sun"].includes(weekday);
  if (isWeekday && hour >= 16 && /^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd;

  let day = ymd;
  for (let i = 0; i < 8; i += 1) {
    day = shiftYmd(day, -1);
    const wd = utcWeekday(day);
    if (wd !== 0 && wd !== 6) return day;
  }
  return ymd;
}

function sanitizePoints(points: PricePoint[]): PricePoint[] {
  const byDate = new Map<string, number>();

  for (const point of points) {
    const date = typeof point.date === "string" ? point.date.slice(0, 10) : "";
    const close = Number(point.close);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(close) || close <= 0) continue;
    byDate.set(date, close);
  }

  return [...byDate.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, close]) => ({ date, close }));
}

function loadFromStorage(symbol: string): HistoricalPriceCacheEntry | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(storageKey(symbol));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as HistoricalPriceCacheEntry | null;
    if (!parsed || !Array.isArray(parsed.points)) return null;
    const points = sanitizePoints(parsed.points);
    const entry: HistoricalPriceCacheEntry = {
      points,
      fetchedAt: Number.isFinite(parsed.fetchedAt) ? parsed.fetchedAt : 0,
      etDay: typeof parsed.etDay === "string" ? parsed.etDay : "",
      provisionalDates: Array.isArray(parsed.provisionalDates) ? parsed.provisionalDates.filter((day) => typeof day === "string") : [],
      pendingSplitSince: Number.isFinite(parsed.pendingSplitSince) ? parsed.pendingSplitSince : undefined,
      emptyCheckSession: typeof parsed.emptyCheckSession === "string" ? parsed.emptyCheckSession : undefined,
      emptyCheckAt: Number.isFinite(parsed.emptyCheckAt) ? parsed.emptyCheckAt : undefined,
      fetchedWindowDays:
        Number.isFinite(parsed.fetchedWindowDays) && (parsed.fetchedWindowDays as number) > 0
          ? Number(parsed.fetchedWindowDays)
          : points.length,
    };
    historyBySymbol.set(symbol, entry);
    return entry;
  } catch {
    return null;
  }
}

function readEntry(symbol: string): HistoricalPriceCacheEntry | null {
  return historyBySymbol.get(symbol) ?? loadFromStorage(symbol);
}

function sliceForDays(points: PricePoint[], days: number): PricePoint[] {
  if (days <= 0 || points.length <= days) return points;
  return points.slice(-days);
}

export function getCachedHistoricalPricePoints(
  symbol: string,
  days: number,
  includeProvisional = true
): { points: PricePoint[]; isFresh: boolean; newestDate: string | null; fetchedWindowDays: number; pendingSplitSince?: number } | null {
  const normalized = normalizeSymbol(symbol);
  if (!normalized) return null;

  const entry = readEntry(normalized);
  if (!entry || entry.points.length === 0) return null;

  const confirmedPoints = entry.points.filter((point) => !entry.provisionalDates?.includes(point.date));
  const fetchedWindowDays = Math.max(entry.fetchedWindowDays ?? 0, confirmedPoints.length);
  const coversRequest = fetchedWindowDays >= days || confirmedPoints.length >= days;
  const completedSession = lastCompletedUSSessionDate();
  const checkAge = Date.now() - (entry.emptyCheckAt ?? 0);
  const recentEmptyCheck = entry.emptyCheckSession === completedSession && checkAge >= 0 && checkAge < 60 * 60 * 1000;

  return {
    points: sliceForDays(includeProvisional ? entry.points : confirmedPoints, days),
    isFresh:
      coversRequest &&
      !!confirmedPoints[confirmedPoints.length - 1]?.date &&
      (confirmedPoints[confirmedPoints.length - 1]!.date >= completedSession || recentEmptyCheck),
    newestDate: confirmedPoints[confirmedPoints.length - 1]?.date ?? null,
    fetchedWindowDays,
    pendingSplitSince: entry.pendingSplitSince,
  };
}

export function setCachedHistoricalPricePoints(
  symbol: string,
  points: PricePoint[],
  options?: { replace?: boolean; windowDays?: number; expectedGeneration?: number }
): boolean {
  const normalized = normalizeSymbol(symbol);
  if (!normalized || (options?.expectedGeneration != null && options.expectedGeneration !== historicalPriceCacheGeneration(normalized))) return false;

  const previous = readEntry(normalized);
  const provisional = new Set(previous?.provisionalDates ?? []);
  const kept = options?.replace ? [] : (previous?.points ?? []);
  const keptDates = new Set(kept.filter((point) => !provisional.has(point.date)).map((point) => point.date));
  const incoming = options?.replace ? points : points.filter((point) => !keptDates.has(point.date.slice(0, 10)));
  const merged = sanitizePoints([...kept, ...incoming]);
  if (merged.length === 0) return false;

  const entry: HistoricalPriceCacheEntry = {
    points: merged,
    fetchedAt: Date.now(),
    etDay: currentEtDay(),
    provisionalDates: options?.replace ? [] : previous?.provisionalDates?.filter((day) => !points.some((point) => point.date === day)),
    pendingSplitSince: options?.replace ? undefined : previous?.pendingSplitSince,
    fetchedWindowDays: Math.max(
      options?.replace ? 0 : previous?.fetchedWindowDays ?? 0,
      options?.windowDays ?? 0,
      merged.filter((point) => !previous?.provisionalDates?.includes(point.date) || points.some((item) => item.date === point.date)).length
    ),
  };

  if (options?.replace && typeof window !== "undefined" && !setLocalStorageItem(storageKey(normalized), JSON.stringify(entry))) return false;
  if (options?.replace) generationsBySymbol.set(normalized, historicalPriceCacheGeneration(normalized) + 1);
  historyBySymbol.set(normalized, entry);
  notifyHistoryUpdated(normalized);

  if (!options?.replace && typeof window !== "undefined") setLocalStorageItem(storageKey(normalized), JSON.stringify(entry));
  return true;
}

export function markHistoricalSplitPending(symbol: string): void {
  const normalized = normalizeSymbol(symbol);
  const previous = readEntry(normalized);
  if (!previous || previous.pendingSplitSince != null) return;
  const entry = { ...previous, pendingSplitSince: Date.now() };
  historyBySymbol.set(normalized, entry);
  if (typeof window !== "undefined") setLocalStorageItem(storageKey(normalized), JSON.stringify(entry));
}

export function recordLiveHistoricalPrice(symbol: string, close: number, timestamp: string | null | undefined): void {
  const normalized = normalizeSymbol(symbol);
  const observed = parseTickerTimestamp(timestamp);
  if (!normalized || !observed || !Number.isFinite(observed.getTime()) || !Number.isFinite(close) || close <= 0) return;
  const day = etDateParts(observed);
  if (day.ymd !== currentEtDay() || day.weekday === "Sat" || day.weekday === "Sun") return;
  const previous = readEntry(normalized);
  if (previous?.points.some((point) => point.date === day.ymd) && !previous.provisionalDates?.includes(day.ymd)) return;
  const entry: HistoricalPriceCacheEntry = {
    points: sanitizePoints([...(previous?.points ?? []), { date: day.ymd, close }]),
    fetchedAt: previous?.fetchedAt ?? 0,
    etDay: previous?.etDay ?? "",
    fetchedWindowDays: previous?.fetchedWindowDays ?? 0,
    provisionalDates: [...new Set([...(previous?.provisionalDates ?? []), day.ymd])],
    pendingSplitSince: previous?.pendingSplitSince,
    emptyCheckSession: previous?.emptyCheckSession,
    emptyCheckAt: previous?.emptyCheckAt,
  };
  historyBySymbol.set(normalized, entry);
  notifyHistoryUpdated(normalized);
  if (typeof window !== "undefined") setLocalStorageItem(storageKey(normalized), JSON.stringify(entry));
}

export function markHistoricalPriceCacheFresh(symbol: string): void {
  const normalized = normalizeSymbol(symbol);
  if (!normalized) return;
  const previous = readEntry(normalized);
  if (!previous || previous.points.length === 0) return;

  const entry: HistoricalPriceCacheEntry = {
    ...previous,
    fetchedAt: Date.now(),
    etDay: currentEtDay(),
    emptyCheckSession: lastCompletedUSSessionDate(),
    emptyCheckAt: Date.now(),
  };
  historyBySymbol.set(normalized, entry);
  if (typeof window === "undefined") return;
  setLocalStorageItem(storageKey(normalized), JSON.stringify(entry));
}

export function cachedHistoryCanAppendTail(symbol: string, _days: number): {
  newestDate: string;
  oldestDate: string;
  points: PricePoint[];
  fetchedWindowDays: number;
} | null {
  const cached = getCachedHistoricalPricePoints(symbol, 0);
  const oldestDate = cached?.points[0]?.date;
  if (!cached || !cached.newestDate || !oldestDate) return null;
  return { newestDate: cached.newestDate, oldestDate, points: cached.points, fetchedWindowDays: cached.fetchedWindowDays };
}

export function markHistoricalWindowFetched(symbol: string, days: number): void {
  const normalized = normalizeSymbol(symbol);
  const previous = readEntry(normalized);
  if (!normalized || !previous || previous.points.length === 0) return;
  const entry: HistoricalPriceCacheEntry = {
    ...previous,
    fetchedAt: Date.now(),
    etDay: currentEtDay(),
    fetchedWindowDays: Math.max(previous.fetchedWindowDays ?? 0, days),
  };
  historyBySymbol.set(normalized, entry);
  if (typeof window !== "undefined") setLocalStorageItem(storageKey(normalized), JSON.stringify(entry));
}
