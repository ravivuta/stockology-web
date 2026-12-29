import type { NetWorthPoint } from "@/lib/portfolio-net-worth-series";
import { omitOneDayValueOutliers } from "@/lib/portfolio-net-worth-series";

export type SpyDaily = { date: string; close: number };
export type ExternalCashFlowPoint = { occurredAtMs: number; amount: number; source?: string | null };

/** Guessed by older app versions, or the starting balance of a new account. */
const IGNORED_FLOW_SOURCES = new Set(["ios_auto_chart_backfill_v1", "web_onboarding_initial_cash"]);

export function isCapitalFlow(flow: ExternalCashFlowPoint): boolean {
  return Number.isFinite(flow.amount) && flow.amount !== 0 && Number.isFinite(flow.occurredAtMs) && !IGNORED_FLOW_SOURCES.has(flow.source ?? "");
}

const isRecordedWithEdit = (flow: ExternalCashFlowPoint) => (flow.source ?? "").endsWith("_v2");

/** Older cash-edit records sometimes describe moves the totals never showed. */
function legacyFlowMatches(flowAmount: number, valueDelta: number): boolean {
  if (flowAmount === 0) return false;
  const sameDirection = (flowAmount > 0 && valueDelta > 0) || (flowAmount < 0 && valueDelta < 0);
  return sameDirection && Math.abs(valueDelta) >= Math.abs(flowAmount) * 0.4;
}

function etYmdFromMs(ms: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(ms));
}

function spySorted(spy: SpyDaily[]): SpyDaily[] {
  return [...spy].sort((a, b) => a.date.localeCompare(b.date));
}

/** Last trading day close with date <= ymd (YYYY-MM-DD). */
export function spyCloseOnOrBefore(sortedAsc: SpyDaily[], ymd: string): number | null {
  let lo = 0;
  let hi = sortedAsc.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (sortedAsc[mid].date <= ymd) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (ans < 0) return null;
  return sortedAsc[ans].close;
}

function flowTotalsByDay(flows: ExternalCashFlowPoint[]): Array<[string, number]> {
  const totals = new Map<string, number>();
  for (const flow of flows) {
    const ymd = etYmdFromMs(flow.occurredAtMs);
    totals.set(ymd, (totals.get(ymd) ?? 0) + flow.amount);
  }
  return [...totals.entries()].sort(([x], [y]) => x.localeCompare(y));
}

/**
 * A time-weighted return index, starting at 1. Each day's growth leaves out money
 * added or taken out that day, so deposits never look like gains.
 */
export function toReturnIndex(points: NetWorthPoint[], flows: ExternalCashFlowPoint[]): NetWorthPoint[] {
  const sorted = omitOneDayValueOutliers([...points].sort((x, y) => x.t - y.t));
  if (sorted.length === 0) return [];
  const firstSaved = sorted.find((point) => !point.estimated);
  const startYmd = etYmdFromMs((firstSaved ?? sorted[sorted.length - 1]!).t);

  const counted = flows.filter(isCapitalFlow);
  const recorded = flowTotalsByDay(counted.filter(isRecordedWithEdit)).filter(([ymd]) => ymd > startYmd);
  const legacy = flowTotalsByDay(counted.filter((flow) => !isRecordedWithEdit(flow))).filter(([ymd]) => ymd > startYmd);
  let r = 0;
  let l = 0;
  let index = 1;
  const out: NetWorthPoint[] = [{ t: sorted[0]!.t, value: index }];
  for (let i = 1; i < sorted.length; i++) {
    const point = sorted[i]!;
    const previous = sorted[i - 1]!;
    const ymd = etYmdFromMs(point.t);
    let flow = 0;
    while (r < recorded.length && recorded[r]![0] <= ymd) flow += recorded[r++]![1];
    let old = 0;
    while (l < legacy.length && legacy[l]![0] <= ymd) old += legacy[l++]![1];
    if (legacyFlowMatches(old, point.value - previous.value - flow)) flow += old;
    const factor = previous.value > 0 ? (point.value - flow) / previous.value : 1;
    if (Number.isFinite(factor) && factor > 0) index *= factor;
    out.push({ t: point.t, value: index });
  }
  return out;
}

export type ComparisonBaseRow = { dateMs: number; portfolioValue: number; spyClose: number };
export type SpyLiveQuote = { lastPrice: number };

export function mergePortfolioWithSpy(
  portfolioPoints: NetWorthPoint[],
  spySeries: SpyDaily[]
): ComparisonBaseRow[] {
  const sorted = spySorted(spySeries);
  if (sorted.length === 0) return [];
  const out: ComparisonBaseRow[] = [];
  for (const pp of portfolioPoints) {
    const ymd = etYmdFromMs(pp.t);
    const spyC = spyCloseOnOrBefore(sorted, ymd);
    if (spyC == null || !Number.isFinite(spyC)) continue;
    out.push({ dateMs: pp.t, portfolioValue: pp.value, spyClose: spyC });
  }
  return out;
}

function ymdToUtcNoonMs(ymd: string): number {
  const d = ymd.trim().slice(0, 10);
  const p = d.split("-").map((x) => parseInt(x, 10));
  if (p.length !== 3 || p.some((n) => !Number.isFinite(n))) return 0;
  return Date.UTC(p[0], p[1] - 1, p[2], 12, 0, 0);
}

/**
 * One row per **SPY trading day** in `[rangeMinMs, rangeMaxMs]` (ET calendar bounds from the
 * selected range). Portfolio value is forward-filled from the latest snapshot on or before
 * each day — no extra API calls; uses the already-fetched SPY series.
 */
export function mergePortfolioWithSpyDaily(
  allPortfolioPoints: NetWorthPoint[],
  spySeries: SpyDaily[],
  rangeMinMs: number,
  rangeMaxMs: number
): ComparisonBaseRow[] {
  const sortedSpy = spySorted(spySeries);
  if (sortedSpy.length === 0 || allPortfolioPoints.length === 0) return [];

  const sortedPort = [...allPortfolioPoints].sort((a, b) => a.t - b.t);
  const minY = etYmdFromMs(rangeMinMs);
  const maxY = etYmdFromMs(rangeMaxMs);

  let pi = 0;
  const out: ComparisonBaseRow[] = [];

  for (const s of sortedSpy) {
    if (s.date < minY || s.date > maxY) continue;
    if (!Number.isFinite(s.close)) continue;

    while (pi + 1 < sortedPort.length && etYmdFromMs(sortedPort[pi + 1].t) <= s.date) {
      pi++;
    }

    if (etYmdFromMs(sortedPort[pi].t) > s.date) continue;

    const dateMs = ymdToUtcNoonMs(s.date);
    if (dateMs <= 0) continue;

    out.push({
      dateMs,
      portfolioValue: sortedPort[pi].value,
      spyClose: s.close,
    });
  }

  return out;
}

export function appendOrReplaceLiveSpyComparisonRow(
  rows: ComparisonBaseRow[],
  portfolioPoints: NetWorthPoint[],
  spyLiveQuote: SpyLiveQuote | null,
  nowMs = Date.now()
): ComparisonBaseRow[] {
  if (rows.length === 0 || portfolioPoints.length === 0 || !spyLiveQuote) return rows;
  if (!Number.isFinite(spyLiveQuote.lastPrice) || spyLiveQuote.lastPrice <= 0) return rows;

  const livePortfolioPoint = [...portfolioPoints].sort((a, b) => a.t - b.t).at(-1);
  if (!livePortfolioPoint || !Number.isFinite(livePortfolioPoint.value) || livePortfolioPoint.value <= 0) return rows;

  const todayYmd = etYmdFromMs(nowMs);
  if (etYmdFromMs(livePortfolioPoint.t) !== todayYmd) return rows;

  const next = [...rows];
  const liveRow: ComparisonBaseRow = {
    dateMs: nowMs,
    portfolioValue: livePortfolioPoint.value,
    spyClose: spyLiveQuote.lastPrice,
  };

  const lastRow = next.at(-1);
  if (!lastRow) return [liveRow];

  if (etYmdFromMs(lastRow.dateMs) === todayYmd) {
    next[next.length - 1] = liveRow;
  } else {
    next.push(liveRow);
  }

  return next;
}

export type ComparisonChartRow = {
  dateMs: number;
  portfolioPct: number;
  spyPct: number;
  value: number;
  equityCostBasis?: number | null;
  cashValue?: number | null;
  fixedAssetsValue?: number | null;
  valueGain?: number | null;
  valueLoss?: number | null;
  sma50?: number | null;
  sma200?: number | null;
};

/** Cumulative % from the first point in the (already range-filtered) series. */
export function toCumulativePercentRows(rows: ComparisonBaseRow[]): ComparisonChartRow[] {
  if (rows.length === 0) return [];
  const keptRows = rows;
  const v0 = keptRows[0].portfolioValue;
  const s0 = keptRows[0].spyClose;
  return keptRows.map((r) => ({
    dateMs: r.dateMs,
    value: r.portfolioValue,
    portfolioPct: v0 > 0 && Number.isFinite(v0) ? 100 * (r.portfolioValue / v0 - 1) : 0,
    spyPct: s0 > 0 && Number.isFinite(s0) ? 100 * (r.spyClose / s0 - 1) : 0,
  }));
}
