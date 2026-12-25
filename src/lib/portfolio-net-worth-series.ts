import type { SupabaseClient } from "@supabase/supabase-js";
import { isCashSymbol, isSettingsSymbol } from "@/lib/cash-accounts";
import { isFixedIncomeSymbol } from "@/lib/fixed-income-accounts";
import type { TradeJournalEntry } from "@/store/portfolioStore";

export type NetWorthPoint = {
  t: number;
  value: number;
  cashBalance?: number | null;
  costBasis?: number | null;
  unrealizedGain?: number | null;
};

export type NetWorthSeriesMeta = {
  points: NetWorthPoint[];
  /** Where the primary series came from */
  source: "cloud" | "journal" | "live_only";
};

export type TodayChangeDelta = {
  change: number;
  percent: number;
  hasBaseline: boolean;
};

function etCalendarDateString(d = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(d);
}

function etWeekdayShort(d = new Date()): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short" }).format(d);
}

function parseYmdUtcNoon(ymd: string): number {
  const p = ymd.trim().split("-").map((x) => parseInt(x, 10));
  if (p.length !== 3 || p.some((n) => !Number.isFinite(n))) return Date.now();
  return Date.UTC(p[0], p[1] - 1, p[2], 12, 0, 0);
}

function etYmdFromMs(ms: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(ms));
}

export function mergeNetWorthOverlay(base: NetWorthPoint[], overlay: NetWorthPoint[]): NetWorthPoint[] {
  const byDay = new Map<string, NetWorthPoint>();
  for (const point of base) {
    if (!Number.isFinite(point.value) || point.value <= 0) continue;
    byDay.set(etCalendarDateString(new Date(point.t)), point);
  }
  for (const point of overlay) {
    if (!Number.isFinite(point.value) || point.value <= 0) continue;
    byDay.set(etCalendarDateString(new Date(point.t)), point);
  }
  return [...byDay.values()].sort((a, b) => a.t - b.t);
}

function isChartEquityHolding(symbol: string | undefined, quantity: number): boolean {
  if (!(quantity > 0) || !Number.isFinite(quantity)) return false;
  return !isCashSymbol(symbol) && !isFixedIncomeSymbol(symbol) && !isSettingsSymbol(symbol);
}

function cashEquivalentBalance(cash: number, fixedIncome = 0): number {
  const cashPart = Number.isFinite(cash) ? cash : 0;
  const fiPart = Number.isFinite(fixedIncome) ? Math.max(0, fixedIncome) : 0;
  return cashPart + fiPart;
}

/** Mark current holdings to historical adjusted closes — same columns used for SPY. */
export function reconstructNetWorthFromHoldingsCloses(
  holdings: Array<{ symbol: string; quantity: number }>,
  cash: number,
  pricesBySymbol: Record<string, Array<{ date: string; close: number }>>,
  /** Snapshot totals include bonds/CDs; reconstruction must use the same cash-equivalent. */
  fixedIncome = 0
): NetWorthPoint[] {
  const positions = holdings.filter((h) => isChartEquityHolding(h.symbol, h.quantity));
  if (positions.length === 0) return [];

  const closeOnDate = new Map<string, Map<string, number>>();
  const allDays = new Set<string>();
  for (const holding of positions) {
    const rows = pricesBySymbol[holding.symbol] ?? pricesBySymbol[holding.symbol.toUpperCase()] ?? [];
    for (const row of rows) {
      const ymd = row.date.slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd) || !Number.isFinite(row.close) || row.close <= 0) continue;
      allDays.add(ymd);
      if (!closeOnDate.has(ymd)) closeOnDate.set(ymd, new Map());
      closeOnDate.get(ymd)!.set(holding.symbol.toUpperCase(), row.close);
    }
  }

  const cashEquivalent = cashEquivalentBalance(cash, fixedIncome);
  const lastClose = new Map<string, number>();
  const points: NetWorthPoint[] = [];
  for (const ymd of [...allDays].sort((a, b) => a.localeCompare(b))) {
    const dayCloses = closeOnDate.get(ymd);
    if (dayCloses) {
      for (const [symbol, close] of dayCloses) lastClose.set(symbol, close);
    }
    let total = cashEquivalent;
    let pricedHoldings = 0;
    for (const holding of positions) {
      const close = lastClose.get(holding.symbol.toUpperCase());
      // Match iOS: omit names that do not have a close yet instead of dropping the day.
      if (close == null) continue;
      pricedHoldings += 1;
      total += holding.quantity * close;
    }
    if (pricedHoldings === 0 || !Number.isFinite(total) || total <= 0) continue;
    points.push({ t: parseYmdUtcNoon(ymd), value: total, cashBalance: cashEquivalent });
  }
  return points;
}

export function computeTodayChangeFromHistory(
  cloudHistory: NetWorthPoint[],
  liveTotal: number,
  now = new Date()
): TodayChangeDelta {
  const weekday = etWeekdayShort(now);
  if (weekday === "Sat" || weekday === "Sun") {
    return { change: 0, percent: 0, hasBaseline: false };
  }

  if (!Number.isFinite(liveTotal) || liveTotal <= 0) {
    return { change: 0, percent: 0, hasBaseline: false };
  }

  const todayEt = etCalendarDateString(now);
  const todayT = parseYmdUtcNoon(todayEt);
  const baseline = [...cloudHistory]
    .filter((point) => Number.isFinite(point.value) && point.value > 0 && point.t < todayT)
    .sort((a, b) => a.t - b.t)
    .at(-1);

  if (!baseline || baseline.value <= 0) {
    return { change: 0, percent: 0, hasBaseline: false };
  }

  // Same cap as iOS: an older chart point turns Today into a multi-day P/L (the $40k flash).
  const ageDays = Math.round((todayT - baseline.t) / 86_400_000);
  if (ageDays > 4) {
    return { change: 0, percent: 0, hasBaseline: false };
  }

  const change = liveTotal - baseline.value;
  const percent = (change / baseline.value) * 100;
  return { change, percent, hasBaseline: true };
}

const TODAY_QUOTE_CACHE_KEY = "dash_today_quote_change_v1";

type CachedTodayQuoteChange = TodayChangeDelta & { etDate: string };

export function readCachedTodayQuoteChange(now = new Date()): TodayChangeDelta | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(TODAY_QUOTE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedTodayQuoteChange;
    if (parsed?.etDate !== etCalendarDateString(now)) return null;
    if (!parsed.hasBaseline || !Number.isFinite(parsed.change) || !Number.isFinite(parsed.percent)) return null;
    return { change: parsed.change, percent: parsed.percent, hasBaseline: true };
  } catch {
    return null;
  }
}

export function writeCachedTodayQuoteChange(delta: TodayChangeDelta, now = new Date()): void {
  if (!delta.hasBaseline || !Number.isFinite(delta.change) || Math.abs(delta.change) <= 0.01) return;
  try {
    if (typeof localStorage === "undefined") return;
    const payload: CachedTodayQuoteChange = {
      etDate: etCalendarDateString(now),
      change: delta.change,
      percent: delta.percent,
      hasBaseline: true,
    };
    localStorage.setItem(TODAY_QUOTE_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // quota / private mode
  }
}

export function computeTodayChangeFromLiveQuotes(
  stocks: Array<{ symbol?: string; quantity: number; lastPrice?: number; dailyChangePercent?: number }>,
  cash: number
): TodayChangeDelta {
  let currentHoldings = 0;
  let previousHoldings = 0;
  let quotedValue = 0;
  let hasAnyQuoteDelta = false;
  const seen = new Set<string>();

  for (const stock of stocks) {
    const symbol = (stock.symbol ?? "").trim().toUpperCase();
    if (symbol && seen.has(symbol)) continue;
    if (symbol) seen.add(symbol);

    const value = stock.quantity * (stock.lastPrice ?? 0);
    if (!Number.isFinite(value) || value <= 0) continue;
    currentHoldings += value;

    const pct = stock.dailyChangePercent;
    if (pct != null && Number.isFinite(pct) && Math.abs(pct) < 80) {
      const ratio = 1 + pct / 100;
      if (ratio > 0.2) {
        previousHoldings += value / ratio;
        quotedValue += value;
        if (Math.abs(pct) > 0.0001) hasAnyQuoteDelta = true;
        continue;
      }
    }

    previousHoldings += value;
  }

  if (!hasAnyQuoteDelta || currentHoldings <= 0 || quotedValue / currentHoldings < 0.5) {
    return { change: 0, percent: 0, hasBaseline: false };
  }

  const currentTotal = currentHoldings + cash;
  const previousTotal = previousHoldings + cash;
  if (!Number.isFinite(previousTotal) || previousTotal <= 0) {
    return { change: 0, percent: 0, hasBaseline: false };
  }

  const change = currentTotal - previousTotal;
  const percent = (change / previousTotal) * 100;
  return { change, percent, hasBaseline: true };
}

export function computeLivePortfolioTotal(
  stocks: { symbol?: string; quantity: number; lastPrice?: number }[],
  cash: number,
  /** Snapshot and iOS live totals include bonds/CDs. Omitting them makes the chart cliff. */
  fixedIncome = 0
): number {
  let v = cashEquivalentBalance(cash, fixedIncome);
  for (const s of stocks) {
    if (!(s.quantity > 0)) continue;
    if (s.symbol && (isCashSymbol(s.symbol) || isFixedIncomeSymbol(s.symbol) || isSettingsSymbol(s.symbol))) {
      continue;
    }
    v += s.quantity * (s.lastPrice ?? 0);
  }
  return v;
}

type SimHolding = { qty: number; avg: number; last: number };
type Sim = { cash: number; stocks: Map<string, SimHolding> };

function simTotal(s: Sim): number {
  let t = s.cash;
  for (const [, h] of s.stocks) {
    t += h.qty * h.last;
  }
  return t;
}

function seedBeforeFirstTrade(e: TradeJournalEntry): Sim {
  const stocks = new Map<string, SimHolding>();
  if (e.quantityBefore > 0) {
    stocks.set(e.symbol, {
      qty: e.quantityBefore,
      avg: e.averageCostBefore,
      last: e.lastPriceBefore,
    });
  }
  return { cash: e.cashBefore, stocks };
}

function applyBuy(sim: Sim, e: TradeJournalEntry) {
  const cost = e.quantity * e.price;
  sim.cash -= cost;
  const cur = sim.stocks.get(e.symbol);
  if (!cur || cur.qty <= 0) {
    sim.stocks.set(e.symbol, { qty: e.quantity, avg: e.price, last: e.price });
    return;
  }
  const costBasis = cur.qty * cur.avg + e.quantity * e.price;
  const q1 = cur.qty + e.quantity;
  sim.stocks.set(e.symbol, { qty: q1, avg: q1 > 0 ? costBasis / q1 : 0, last: e.price });
}

function applySell(sim: Sim, e: TradeJournalEntry) {
  const proceeds = e.quantity * e.price;
  sim.cash += proceeds;
  const cur = sim.stocks.get(e.symbol);
  if (!cur) return;
  const q1 = Math.max(0, cur.qty - e.quantity);
  if (q1 <= 0) sim.stocks.delete(e.symbol);
  else sim.stocks.set(e.symbol, { qty: q1, avg: cur.avg, last: e.price });
}

/**
 * Approximate net worth after each journal entry using trade-time prices for the
 * traded symbol only; other symbols keep their last traded price from earlier steps.
 */
export function netWorthPointsFromJournal(journal: TradeJournalEntry[]): NetWorthPoint[] {
  if (journal.length === 0) return [];
  const sorted = [...journal].sort((a, b) => {
    const c = a.tradeDate.localeCompare(b.tradeDate);
    if (c !== 0) return c;
    return a.createdAt.localeCompare(b.createdAt);
  });
  const points: NetWorthPoint[] = [];
  const sim = seedBeforeFirstTrade(sorted[0]);
  for (let i = 0; i < sorted.length; i++) {
    const e = sorted[i];
    if (e.side === "BUY") applyBuy(sim, e);
    else applySell(sim, e);
    const ms = new Date(e.createdAt).getTime();
    points.push({ t: Number.isFinite(ms) ? ms + i : Date.now() + i, value: simTotal(sim) });
  }
  return points;
}

export function coerceRpcArray(data: unknown): unknown[] {
  if (Array.isArray(data)) return data;
  if (typeof data === "string") {
    try {
      const parsed: unknown = JSON.parse(data);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function snapshotEtYmd(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length < 10) return null;
  const ymd = trimmed.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(ymd) ? ymd : null;
}

function rowsToNetWorthPoints(rows: unknown[]): NetWorthPoint[] {
  const byDate = new Map<string, { value: number; cashBalance: number | null; costBasis: number | null; unrealizedGain: number | null; updated: string }>();
  for (const row of rows as {
    et_calendar_date?: unknown;
    total_portfolio_value?: unknown;
    total_cost_basis?: unknown;
    total_unrealized_gain?: unknown;
    cash_balance?: unknown;
    updated_at?: unknown;
  }[]) {
    const d = snapshotEtYmd(row.et_calendar_date) ?? snapshotEtYmd(String(row.updated_at ?? "").slice(0, 10));
    if (!d) continue;
    const v = Number(row.total_portfolio_value);
    if (!Number.isFinite(v) || v <= 0) continue;
    const cashRaw = Number(row.cash_balance);
    const cashBalance = Number.isFinite(cashRaw) ? cashRaw : null;
    const costBasisRaw = Number(row.total_cost_basis);
    const costBasis = Number.isFinite(costBasisRaw) && costBasisRaw > 0 ? costBasisRaw : null;
    const unrealizedRaw = Number(row.total_unrealized_gain);
    const unrealizedGain = Number.isFinite(unrealizedRaw) ? unrealizedRaw : null;
    const upd = typeof row.updated_at === "string" ? row.updated_at : "";
    const cur = byDate.get(d);
    if (!cur || upd > cur.updated) byDate.set(d, { value: v, cashBalance, costBasis, unrealizedGain, updated: upd });
  }

  return [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, { value, cashBalance, costBasis, unrealizedGain }]) => ({
      t: parseYmdUtcNoon(date),
      value,
      cashBalance,
      costBasis,
      unrealizedGain,
    }));
}

function enrichNetWorthComponentCoverage(
  primary: NetWorthPoint[],
  componentSource: NetWorthPoint[]
): NetWorthPoint[] {
  if (primary.length === 0 || componentSource.length === 0) return primary;
  const componentByDay = new Map<string, { cashBalance: number | null; costBasis: number | null; unrealizedGain: number | null }>();
  for (const point of componentSource) {
    componentByDay.set(etYmdFromMs(point.t), {
      cashBalance: Number.isFinite(point.cashBalance ?? NaN) ? (point.cashBalance as number) : null,
      costBasis: Number.isFinite(point.costBasis ?? NaN) ? (point.costBasis as number) : null,
      unrealizedGain: Number.isFinite(point.unrealizedGain ?? NaN) ? (point.unrealizedGain as number) : null,
    });
  }
  if (componentByDay.size === 0) return primary;
  return primary.map((point) => {
    const ymd = etYmdFromMs(point.t);
    const components = componentByDay.get(ymd);
    if (!components) return point;
    return {
      ...point,
      cashBalance: components.cashBalance ?? point.cashBalance ?? null,
      costBasis: components.costBasis ?? point.costBasis ?? null,
      unrealizedGain: components.unrealizedGain ?? point.unrealizedGain ?? null,
    };
  });
}

function coerceLatestSnapshotRow(data: unknown): unknown | null {
  if (data == null) return null;
  if (Array.isArray(data)) return data[0] ?? null;
  if (typeof data === "object") return data;
  if (typeof data === "string") {
    try {
      return coerceLatestSnapshotRow(JSON.parse(data));
    } catch {
      return null;
    }
  }
  return null;
}

export async function fetchCloudNetWorthHistory(
  supabase: SupabaseClient,
  dataUserId: string,
  maxDays = 400
): Promise<NetWorthPoint[]> {
  const since = new Date();
  since.setUTCDate(since.getUTCDate() - maxDays);
  const sinceStr = since.toISOString().slice(0, 10);

  const chart = await supabase.rpc("get_portfolio_chart_history", {
    p_user_id: dataUserId,
    p_start_et_date: sinceStr,
  });
  const chartPts = rowsToNetWorthPoints(coerceRpcArray(chart.data));
  if (chartPts.length > 0) {
    const hasMissingComponents = chartPts.some(
      (point) =>
        !Number.isFinite(point.cashBalance ?? NaN) ||
        !Number.isFinite(point.costBasis ?? NaN) ||
        !Number.isFinite(point.unrealizedGain ?? NaN)
    );
    if (!hasMissingComponents) return chartPts;

    const snapshots = await supabase.rpc("get_portfolio_snapshots", {
      p_user_id: dataUserId,
      p_start_et_date: sinceStr,
    });
    const snapshotPts = rowsToNetWorthPoints(coerceRpcArray(snapshots.data));
    if (snapshotPts.length > 0) {
      return enrichNetWorthComponentCoverage(chartPts, snapshotPts);
    }
    return chartPts;
  }

  // Holdings are AES-256-CBC encrypted at rest; must read via RPC which decrypts server-side.
  const snapshots = await supabase.rpc("get_portfolio_snapshots", {
    p_user_id: dataUserId,
    p_start_et_date: sinceStr,
  });
  const snapshotPts = rowsToNetWorthPoints(coerceRpcArray(snapshots.data));
  if (snapshotPts.length > 0) return snapshotPts;

  const latest = await supabase.rpc("get_latest_portfolio_snapshot", {
    p_user_id: dataUserId,
  });
  const latestRow = coerceLatestSnapshotRow(latest.data);
  return latestRow ? rowsToNetWorthPoints([latestRow]) : [];
}

export function omitOneDayValueOutliers(
  points: NetWorthPoint[],
  threshold = 0.25
): NetWorthPoint[] {
  if (points.length < 3) return points;
  const kept: NetWorthPoint[] = [points[0]!];
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1]!.value;
    const cur = points[i]!.value;
    const next = points[i + 1]!.value;
    const isPeak =
      prev > 0 &&
      next > 0 &&
      cur > prev &&
      cur > next &&
      cur > prev * (1 + threshold) &&
      cur > next * (1 + threshold);
    const isValley =
      prev > 0 &&
      next > 0 &&
      cur < prev &&
      cur < next &&
      cur < prev * (1 - threshold) &&
      cur < next * (1 - threshold);
    if (isPeak || isValley) continue;
    kept.push(points[i]!);
  }
  kept.push(points[points.length - 1]!);
  return kept;
}

/** @deprecated Use omitOneDayValueOutliers — bad days are skipped, not rewritten. */
export function interpolateOneDayValueSpikes(
  points: NetWorthPoint[],
  threshold = 0.25
): NetWorthPoint[] {
  return omitOneDayValueOutliers(points, threshold);
}

export function distinctEtCalendarDays(points: NetWorthPoint[]): number {
  const days = new Set<string>();
  for (const point of points) {
    days.add(etCalendarDateString(new Date(point.t)));
  }
  return days.size;
}

/** vs-SPY needs two real portfolio days. Synthetic live_only placeholders do not count. */
export function hasEnoughHistoryForSpyComparison(
  source: NetWorthSeriesMeta["source"] | undefined,
  cloudHistory: NetWorthPoint[] | null,
  points: NetWorthPoint[]
): boolean {
  if (!source || source === "live_only") return false;
  if ((cloudHistory?.length ?? 0) >= 1) return true;
  return distinctEtCalendarDays(points) >= 1;
}

function mergeSortedPoints(points: NetWorthPoint[]): NetWorthPoint[] {
  const sorted = [...points].sort((a, b) => a.t - b.t);
  const out: NetWorthPoint[] = [];
  for (const p of sorted) {
    const last = out[out.length - 1];
    if (last && last.t === p.t) out[out.length - 1] = p;
    else out.push(p);
  }
  return out;
}

export type LiveTodayOverlayOptions = {
  hasTodayExternalFlow?: boolean;
  hadRecentLocalMutation?: boolean;
};

function pointEtYmd(point: NetWorthPoint): string {
  return etCalendarDateString(new Date(point.t));
}

/**
 * Same guardrails as iOS `portfolioHistoryWithLiveToday()`: keep a saved point when the
 * live total jumps more than 8% without an external cash flow.
 */
function shouldSkipLiveTodayOverlay(
  points: NetWorthPoint[],
  liveTotal: number,
  options?: LiveTodayOverlayOptions
): boolean {
  if (!Number.isFinite(liveTotal) || liveTotal <= 0) return true;
  const todayEt = etCalendarDateString();
  const todayPoint = [...points].reverse().find((point) => pointEtYmd(point) === todayEt);
  const previousPoint = [...points]
    .filter((point) => pointEtYmd(point) < todayEt)
    .sort((a, b) => a.t - b.t)
    .at(-1);
  const hasTodayExternalFlow = options?.hasTodayExternalFlow === true;
  const hadRecentLocalMutation = options?.hadRecentLocalMutation === true;

  if (todayPoint) {
    const deltaPct = Math.abs(liveTotal - todayPoint.value) / Math.max(Math.abs(todayPoint.value), 1);
    return deltaPct > 0.08 && !hasTodayExternalFlow;
  }
  if (previousPoint) {
    const deltaPct = Math.abs(liveTotal - previousPoint.value) / Math.max(Math.abs(previousPoint.value), 1);
    return (deltaPct > 0.08 || (hadRecentLocalMutation && deltaPct > 0.03)) && !hasTodayExternalFlow;
  }
  return false;
}

/** Append or update “today” (ET calendar date) with the live total from the client store. */
function appendLiveToday(
  points: NetWorthPoint[],
  liveTotal: number,
  options?: LiveTodayOverlayOptions
): NetWorthPoint[] {
  if (shouldSkipLiveTodayOverlay(points, liveTotal, options)) return points;
  const todayEt = etCalendarDateString();
  const todayT = parseYmdUtcNoon(todayEt);
  const next = points.filter((point) => pointEtYmd(point) !== todayEt);
  next.push({ t: todayT, value: liveTotal });
  return mergeSortedPoints(next);
}

/**
 * Prefer Supabase daily snapshots when available; otherwise approximate from the trade journal.
 * `cloudHistory` is usually from {@link fetchCloudNetWorthHistory} (may be empty).
 */
export function finalizeNetWorthSeries(
  cloudHistory: NetWorthPoint[],
  journal: TradeJournalEntry[],
  liveTotal: number,
  /** Pass false when position stocks exist but prices haven't loaded yet, so a near-zero
   *  liveTotal doesn't overwrite today's cloud snapshot and produce a spurious cliff. */
  pricesReady: boolean = true,
  liveOverlay?: LiveTodayOverlayOptions
): NetWorthSeriesMeta {
  const cloud = cloudHistory;

  if (cloud.length >= 1) {
    const withLive = pricesReady ? appendLiveToday(cloud, liveTotal, liveOverlay) : cloud;
    return { points: mergeSortedPoints(withLive), source: "cloud" };
  }

  const journalPts = netWorthPointsFromJournal(journal);
  if (journalPts.length > 0) {
    const withLive = pricesReady ? appendLiveToday(journalPts, liveTotal, liveOverlay) : journalPts;
    return { points: mergeSortedPoints(withLive), source: "journal" };
  }

  const todayEt = etCalendarDateString();
  const todayT = parseYmdUtcNoon(todayEt);
  return {
    points: mergeSortedPoints([
      { t: todayT - 86400000, value: liveTotal },
      { t: Math.max(Date.now(), todayT), value: liveTotal },
    ]),
    source: "live_only",
  };
}
