import { setLocalStorageItem, shouldPersistRegenerableCache } from "@/lib/local-storage-quota";
import type { PricePoint } from "@/lib/stock-chart";

const STORAGE_PREFIX = "stocks-pm-historical-price-cache:v7:";
const MAX_POINTS_PER_SYMBOL = 2500;

type HistoricalPriceCacheEntry = {
  points: PricePoint[];
  fetchedAt: number;
  etDay: string;
  fetchedWindowDays?: number;
};

const historyBySymbol = new Map<string, HistoricalPriceCacheEntry>();

function normalizeSymbol(symbol: string): string {
  return symbol.trim().toUpperCase();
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
    .slice(-MAX_POINTS_PER_SYMBOL)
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
  days: number
): { points: PricePoint[]; isFresh: boolean; newestDate: string | null; fetchedWindowDays: number } | null {
  const normalized = normalizeSymbol(symbol);
  if (!normalized) return null;

  const entry = readEntry(normalized);
  if (!entry || entry.points.length === 0) return null;

  const fetchedWindowDays = Math.max(entry.fetchedWindowDays ?? 0, entry.points.length);
  const coversRequest = fetchedWindowDays >= days || entry.points.length >= days;

  return {
    points: sliceForDays(entry.points, days),
    isFresh:
      coversRequest &&
      !!entry.points[entry.points.length - 1]?.date &&
      entry.points[entry.points.length - 1]!.date >= lastCompletedUSSessionDate(),
    newestDate: entry.points[entry.points.length - 1]?.date ?? null,
    fetchedWindowDays,
  };
}

export function setCachedHistoricalPricePoints(
  symbol: string,
  points: PricePoint[],
  options?: { replace?: boolean; windowDays?: number }
): void {
  const normalized = normalizeSymbol(symbol);
  if (!normalized) return;

  const previous = options?.replace ? null : readEntry(normalized);
  const merged = sanitizePoints([...(previous?.points ?? []), ...points]);
  if (merged.length === 0) return;

  const entry: HistoricalPriceCacheEntry = {
    points: merged,
    fetchedAt: Date.now(),
    etDay: currentEtDay(),
    fetchedWindowDays: Math.max(
      previous?.fetchedWindowDays ?? 0,
      options?.windowDays ?? 0,
      merged.length
    ),
  };

  historyBySymbol.set(normalized, entry);

  if (typeof window === "undefined" || !shouldPersistRegenerableCache()) return;
  setLocalStorageItem(storageKey(normalized), JSON.stringify(entry));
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
  };
  historyBySymbol.set(normalized, entry);
  if (typeof window === "undefined" || !shouldPersistRegenerableCache()) return;
  setLocalStorageItem(storageKey(normalized), JSON.stringify(entry));
}

function calendarDaysSinceEt(day: string): number {
  const match = day.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return 999;
  const then = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const today = currentEtDay();
  const todayMatch = today.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!todayMatch) return 999;
  const now = Date.UTC(Number(todayMatch[1]), Number(todayMatch[2]) - 1, Number(todayMatch[3]));
  return Math.round((now - then) / 86_400_000);
}

export function cachedHistoryCanAppendTail(symbol: string, days: number): {
  newestDate: string;
  points: PricePoint[];
} | null {
  const cached = getCachedHistoricalPricePoints(symbol, days);
  if (!cached || cached.isFresh || !cached.newestDate) return null;
  if (cached.fetchedWindowDays < days && cached.points.length < days) return null;
  if (calendarDaysSinceEt(cached.newestDate) > 14) return null;
  return { newestDate: cached.newestDate, points: cached.points };
}
