export type PricePoint = { date: string; close: number };

/** Open lot fields used to place buy markers on the historical chart. */
export type ChartBuyLot = {
  id: string;
  quantity: number;
  costBasis: number;
  purchaseDate: string;
};

export type ChartBuyMark = {
  id: string;
  t: number;
  price: number;
  dateStr: string;
};

/** Sold lot fields used to place sell markers on the historical chart. */
export type ChartSoldLot = {
  saleDate?: string | null;
  salePrice?: number | null;
};

export type ChartSellMark = ChartBuyMark;

export const CHART_RANGES = ["1w", "1mo", "3mo", "6mo", "1y", "5y"] as const;
export type ChartRange = (typeof CHART_RANGES)[number];

const MS_DAY = 86400000;
const UNKNOWN_PURCHASE_DATE_MAX_MS = 2 * MS_DAY;

function etCalendarDateString(date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const year = parts.find((part) => part.type === "year")?.value ?? "";
  const month = parts.find((part) => part.type === "month")?.value ?? "";
  const day = parts.find((part) => part.type === "day")?.value ?? "";
  return `${year}-${month}-${day}`;
}

/** Parse YYYY-MM-DD to UTC noon ms for chart x-axis / range math. */
export function parseYmdToUtcNoon(date: string): number {
  const d = date.trim().slice(0, 10);
  const p = d.split("-").map((x) => parseInt(x, 10));
  if (p.length !== 3 || p.some((n) => !Number.isFinite(n))) return NaN;
  return Date.UTC(p[0], p[1] - 1, p[2], 12, 0, 0);
}

function chartDateKey(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;

  // Date-only values are already calendar dates. Timestamps use the ET session day.
  if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(trimmed)) {
    const prefix = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/)!;
    return `${prefix[1]}-${prefix[2]!.padStart(2, "0")}-${prefix[3]!.padStart(2, "0")}`;
  }

  const ms = Date.parse(trimmed);
  if (Number.isFinite(ms)) return etCalendarDateString(new Date(ms));

  const prefix = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (!prefix) return null;
  return `${prefix[1]}-${prefix[2]!.padStart(2, "0")}-${prefix[3]!.padStart(2, "0")}`;
}

function isUnknownChartPurchaseDate(value: string): boolean {
  const key = chartDateKey(value);
  if (!key) return true;
  const ms = parseYmdToUtcNoon(key);
  return !Number.isFinite(ms) || ms < UNKNOWN_PURCHASE_DATE_MAX_MS;
}

/**
 * Place a buy on the matching session, or the nearest session inside the visible range.
 * Buys outside the visible range, unknown dates, and closed/zero lots are omitted.
 */
function chartIndexForPurchaseDate(purchaseDate: string, dates: string[]): number | null {
  const key = chartDateKey(purchaseDate);
  if (!key || dates.length === 0) return null;

  const exact = dates.findIndex((date) => date === key);
  if (exact >= 0) return exact;

  const first = dates[0]!;
  const last = dates[dates.length - 1]!;
  if (key < first || key > last) return null;

  const purchaseMs = parseYmdToUtcNoon(key);
  if (!Number.isFinite(purchaseMs)) return null;

  let bestIndex: number | null = null;
  let bestDelta = Number.POSITIVE_INFINITY;
  for (let index = 0; index < dates.length; index += 1) {
    const sessionMs = parseYmdToUtcNoon(dates[index]!);
    if (!Number.isFinite(sessionMs)) continue;
    const delta = Math.abs(sessionMs - purchaseMs);
    if (delta < bestDelta) {
      bestDelta = delta;
      bestIndex = index;
    }
  }
  return bestIndex;
}

/** Map open lots onto visible chart sessions, using lot date and cost basis. */
export function chartBuyMarks(lots: ChartBuyLot[] | undefined, chartDates: string[]): ChartBuyMark[] {
  if (!lots?.length || chartDates.length === 0) return [];

  const dates = chartDates.map((date) => date.slice(0, 10));
  const marks: ChartBuyMark[] = [];
  for (const lot of lots) {
    if (!(lot.quantity > 1e-6) || !(lot.costBasis > 0)) continue;
    if (isUnknownChartPurchaseDate(lot.purchaseDate)) continue;
    const idx = chartIndexForPurchaseDate(lot.purchaseDate, dates);
    if (idx == null) continue;
    const dateStr = dates[idx]!;
    const t = parseYmdToUtcNoon(dateStr);
    if (!Number.isFinite(t)) continue;
    marks.push({ id: lot.id, t, price: lot.costBasis, dateStr });
  }
  return marks;
}

/** Map sold lots onto visible chart sessions. Skip a lot when sale date or price is missing. */
export function chartSellMarks(lots: ChartSoldLot[] | undefined, chartDates: string[]): ChartSellMark[] {
  if (!lots?.length || chartDates.length === 0) return [];

  const dates = chartDates.map((date) => date.slice(0, 10));
  const marks: ChartSellMark[] = [];
  for (let index = 0; index < lots.length; index += 1) {
    const lot = lots[index]!;
    const saleDate = lot.saleDate?.trim() ?? "";
    const salePrice = lot.salePrice;
    if (!saleDate || salePrice == null || !Number.isFinite(salePrice) || salePrice <= 0) continue;
    if (isUnknownChartPurchaseDate(saleDate)) continue;
    const idx = chartIndexForPurchaseDate(saleDate, dates);
    if (idx == null) continue;
    const dateStr = dates[idx]!;
    const t = parseYmdToUtcNoon(dateStr);
    if (!Number.isFinite(t)) continue;
    marks.push({ id: `sold-${index}-${dateStr}-${salePrice}`, t, price: salePrice, dateStr });
  }
  return marks;
}

export function appendOrReplaceIntradayPricePoint(
  points: PricePoint[],
  livePrice: number,
  now = new Date()
): PricePoint[] {
  if (!Number.isFinite(livePrice) || livePrice <= 0 || points.length === 0) return points;

  const todayEt = etCalendarDateString(now);
  const next = [...points];
  const idx = next.findIndex((point) => point.date.slice(0, 10) === todayEt);
  if (idx >= 0) {
    const current = next[idx]!;
    if (Math.abs(current.close - livePrice) <= 0.001) return points;
    next[idx] = { ...current, date: todayEt, close: livePrice };
    return next;
  }
  const lastClose = next.at(-1)?.close ?? 0;
  if (Math.abs(lastClose - livePrice) <= 0.001) return points;
  return [...next, { date: todayEt, close: livePrice }];
}

/**
 * Keep **every** daily close in the window (calendar-day cut from last bar date).
 * Avoids the old “only 5 points for 1W” behavior so tooltips track fine-grained moves.
 */
export function sliceForRange(points: PricePoint[], range: ChartRange): PricePoint[] {
  const n = points.length;
  if (n === 0) return [];
  if (range === "5y") return points;

  const lastMs = parseYmdToUtcNoon(points[n - 1]!.date);
  if (!Number.isFinite(lastMs)) return points;

  const calendarSpanDays =
    range === "1w"
      ? 12
      : range === "1mo"
        ? 35
      : range === "3mo"
        ? 100
        : range === "6mo"
          ? 195
          : range === "1y"
            ? 380
            : 380;

  const cutMs = lastMs - calendarSpanDays * MS_DAY;
  return points.filter((p) => {
    const t = parseYmdToUtcNoon(p.date);
    return Number.isFinite(t) && t >= cutMs;
  });
}

export function rangePercentChange(points: PricePoint[]): number | null {
  if (points.length < 2) return null;
  const a = points[0]!.close;
  const b = points[points.length - 1]!.close;
  if (!a) return null;
  return ((b - a) / a) * 100;
}

/** Simple SMA over closing prices (last `period` points of the given series). */
export function lastSma(points: PricePoint[], period: number): number | null {
  if (period < 1 || points.length < period) return null;
  const slice = points.slice(-period);
  return slice.reduce((acc, p) => acc + p.close, 0) / period;
}
