import type { PricePoint } from "@/lib/stock-chart";
import { getCachedHistoricalPricePoints } from "@/lib/historical-price-cache";

const ONE_YEAR_CALENDAR_DAYS = 365;
const BASELINE_SLACK_DAYS = 21;

function etYmd(d = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(d);
}

function addDaysYmd(ymd: string, delta: number): string {
  const parts = ymd.split("-").map((x) => parseInt(x, 10));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return ymd;
  return new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + delta)).toISOString().slice(0, 10);
}

function ymdDiffDays(a: string, b: string): number {
  const pa = a.split("-").map((x) => parseInt(x, 10));
  const pb = b.split("-").map((x) => parseInt(x, 10));
  if (pa.length !== 3 || pb.length !== 3) return Number.POSITIVE_INFINITY;
  const ta = Date.UTC(pa[0], pa[1] - 1, pa[2]);
  const tb = Date.UTC(pb[0], pb[1] - 1, pb[2]);
  return Math.round((tb - ta) / 86_400_000);
}

function lastCloseOnOrBefore(points: PricePoint[], targetYmd: string): PricePoint | null {
  let best: PricePoint | null = null;
  for (const point of points) {
    const date = typeof point.date === "string" ? point.date.slice(0, 10) : "";
    if (!date || date > targetYmd) continue;
    const close = Number(point.close);
    if (!Number.isFinite(close) || close <= 0) continue;
    if (!best || date >= (best.date ?? "")) best = { date, close };
  }
  return best;
}

/** Last vs adjusted close ~365 ET calendar days ago. Null if cache has no nearby baseline. */
export function oneYearChangePercent(
  lastPrice: number | undefined,
  points: PricePoint[]
): number | null {
  if (!points.length) return null;
  const latestClose = Number(points[points.length - 1]?.close);
  const now =
    lastPrice != null && Number.isFinite(lastPrice) && lastPrice > 0 ? lastPrice : latestClose;
  if (!Number.isFinite(now) || now <= 0) return null;

  const target = addDaysYmd(etYmd(), -ONE_YEAR_CALENDAR_DAYS);
  let baseline = lastCloseOnOrBefore(points, target);
  if (!baseline) {
    const first = points[0];
    const firstDate = typeof first?.date === "string" ? first.date.slice(0, 10) : "";
    const firstClose = Number(first?.close);
    if (firstDate && Number.isFinite(firstClose) && firstClose > 0) {
      baseline = { date: firstDate, close: firstClose };
    }
  }
  if (!baseline || baseline.close <= 0) return null;
  if (Math.abs(ymdDiffDays(baseline.date, target)) > BASELINE_SLACK_DAYS) return null;

  return ((now - baseline.close) / baseline.close) * 100;
}

export function cachedOneYearChangePercent(symbol: string, lastPrice?: number): number | null {
  const cached = getCachedHistoricalPricePoints(symbol, 420);
  return oneYearChangePercent(lastPrice, cached?.points ?? []);
}
