"use client";

import { useEffect, useMemo, useState } from "react";
import { setLocalStorageItem, shouldPersistRegenerableCache } from "@/lib/local-storage-quota";
import { usePortfolioStore, type StockHolding } from "@/store/portfolioStore";
import { hasSupabaseConfig, createClient } from "@/lib/supabase/client";
import { resolveStocksPmDataUserId } from "@/lib/resolve-stocks-pm-data-user-id";
import { isTabHidden, whenTabVisible } from "@/lib/tab-visibility";
import { isIosAlignedAutoRefreshWindowOpen } from "@/lib/market-hours";
import {
  coerceRpcArray,
  computeLivePortfolioTotal,
  fetchCloudNetWorthHistory,
  finalizeNetWorthSeries,
  hasEnoughHistoryForSpyComparison,
  interpolateOneDayValueSpikes,
  mergeNetWorthOverlay,
  reconstructNetWorthFromHoldingsCloses,
  type NetWorthPoint,
} from "@/lib/portfolio-net-worth-series";
import {
  CHART_RANGE_MS,
  type ChartRangePreset,
  filterDataByRange,
} from "@/lib/chart-range-presets";
import { appendOrReplaceIntradayPricePoint } from "@/lib/stock-chart";
import {
  toReturnIndex,
  isCapitalFlow,
  appendOrReplaceLiveSpyComparisonRow,
  mergePortfolioWithSpyDaily,
  toCumulativePercentRows,
  type ComparisonChartRow,
  type ExternalCashFlowPoint,
  type SpyLiveQuote,
  type SpyDaily,
} from "@/lib/dashboard-return-series";
import { isUsMarketExtendedHoursOpen } from "@/lib/market-hours";
import { fetchHistoricalPricePoints } from "@/lib/supabase-stock-history";
import { isCashSymbol, isSettingsSymbol } from "@/lib/cash-accounts";
import { fixedIncomeTotal, isFixedIncomeSymbol } from "@/lib/fixed-income-accounts";
import { CAPITAL_FLOWS_SAVED_EVENT, pendingCapitalFlows } from "@/lib/pending-capital-flows";
import {
  filterNetWorthPointsAfterBaseline,
  readChartHistoryBaselineResetAt,
} from "@/lib/chart-history-baseline";


export const PORTFOLIO_DURATION_ORDER: ChartRangePreset[] = ["1m", "3m", "1y", "max"];
export type HomeChartMode = "vsSpy" | "portfolio" | "spy";

function rollingSma(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = Array(values.length).fill(null);
  if (period <= 0 || values.length === 0) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i]!;
    if (i >= period) sum -= values[i - period]!;
    if (i + 1 >= period) out[i] = sum / period;
  }
  return out;
}

function spyDateToMs(date: string): number {
  const t = Date.parse(`${date}T12:00:00Z`);
  return Number.isFinite(t) ? t : 0;
}

function toSpyPriceRows(
  spySeries: SpyDaily[],
  range: ChartRangePreset,
  liveQuote: SpyLiveQuote | null
): { rows: ComparisonChartRow[]; usedFullHistoryFallback: boolean } {
  const spyWithIntraday = liveQuote
    ? appendOrReplaceIntradayPricePoint(
        spySeries.map((row) => ({ date: row.date, close: row.close })),
        liveQuote.lastPrice
      )
    : spySeries.map((row) => ({ date: row.date, close: row.close }));

  const withT = spyWithIntraday
    .map((s) => ({ t: spyDateToMs(s.date), value: s.close }))
    .filter((p) => p.t > 0 && Number.isFinite(p.value) && p.value > 0)
    .sort((a, b) => a.t - b.t);
  if (withT.length === 0) {
    return { rows: [], usedFullHistoryFallback: false };
  }

  const closes = withT.map((p) => p.value);
  const sma50 = rollingSma(closes, 50);
  const sma200 = rollingSma(closes, 200);
  const enriched = withT.map((p, i) => ({
    t: p.t,
    value: p.value,
    sma50: sma50[i],
    sma200: sma200[i],
  }));

  const { filtered, usedFullHistoryFallback } = filterDataByRange(enriched, range);
  const pts = filtered.length >= 1 ? filtered : enriched;
  const rows: ComparisonChartRow[] = pts.map((p) => ({
    dateMs: p.t,
    value: p.value,
    portfolioPct: 0,
    spyPct: 0,
    sma50: p.sma50,
    sma200: p.sma200,
  }));

  return { rows, usedFullHistoryFallback };
}

const EMPTY_NET_WORTH: NetWorthPoint[] = [];

function portfolioOnlyPercentRows(points: NetWorthPoint[]): ComparisonChartRow[] {
  if (points.length === 0) return [];
  const kept = points;
  const v0 = kept[0]?.value ?? 0;
  return kept.map((p) => ({
    dateMs: p.t,
    value: p.value,
    portfolioPct: v0 > 0 && Number.isFinite(v0) ? 100 * (p.value / v0 - 1) : 0,
    spyPct: 0,
  }));
}

// ── localStorage cache helpers ───────────────────────────────────────────────
const LS_CLOUD_PTS = "dash_chart_cloudPts";
const LS_SPY_SERIES = "dash_chart_spySeries";
const LS_EXT_FLOWS = "dash_chart_extFlows";

function lsGet<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
function lsSet(key: string, value: unknown) {
  if (!shouldPersistRegenerableCache()) return;
  setLocalStorageItem(key, JSON.stringify(value));
}
// ─────────────────────────────────────────────────────────────────────────────

const HISTORY_RELOAD_DELAY_MS = 400;
const SPY_REFRESH_INTERVAL_MS = 60 * 60 * 1000;
const SPY_REFRESH_CHECK_MS = 60 * 1000;
const SPY_VISIBLE_MIN_STALE_MS = 3 * 60 * 1000;

function heldStocks(stocks: StockHolding[]): StockHolding[] {
  return stocks.filter(
    (s) =>
      s.quantity > 0 &&
      !isCashSymbol(s.symbol) &&
      !isFixedIncomeSymbol(s.symbol) &&
      !isSettingsSymbol(s.symbol)
  );
}

async function loadCapitalFlows(
  supabase: ReturnType<typeof createClient>,
  dataUserId: string
): Promise<ExternalCashFlowPoint[]> {
  const { data, error } = await supabase.rpc("get_external_cash_flows", { p_user_id: dataUserId, p_limit: 2000 });
  if (error) return [];
  const flows: ExternalCashFlowPoint[] = [];
  for (const row of coerceRpcArray(data)) {
    const r = row as { amount?: unknown; occurred_at?: unknown; source?: unknown };
    const amount = Number(r.amount);
    const occurredAtMs = new Date(String(r.occurred_at ?? "")).getTime();
    if (!Number.isFinite(amount) || amount === 0 || !Number.isFinite(occurredAtMs)) continue;
    flows.push({ amount, occurredAtMs, source: typeof r.source === "string" ? r.source : null });
  }
  return flows;
}

/** History, benchmark and live quote behind the performance chart. */
export function usePerformance() {
  const stocks = usePortfolioStore((s) => s.stocks);
  const cash = usePortfolioStore((s) => s.cashBalance);
  const fixedIncomeByAccount = usePortfolioStore((s) => s.fixedIncomeByAccount);
  const lastLocalMutationAt = usePortfolioStore((s) => s.lastLocalMutationAt);
  const tradeJournal = usePortfolioStore((s) => s.tradeJournal ?? []);
  const fixedIncome = useMemo(() => fixedIncomeTotal(fixedIncomeByAccount), [fixedIncomeByAccount]);

  const [chartMode, setChartMode] = useState<HomeChartMode>("vsSpy");
  const [range, setRange] = useState<ChartRangePreset>("1y");
  // Pre-seed from cache so the chart renders immediately on mount
  const [cloudPts, setCloudPts] = useState<NetWorthPoint[] | null>(
    () => lsGet<NetWorthPoint[]>(LS_CLOUD_PTS)
  );
  const [externalCashFlows, setExternalCashFlows] = useState<ExternalCashFlowPoint[] | null>(
    () => lsGet<ExternalCashFlowPoint[]>(LS_EXT_FLOWS)
  );
  const [spySeries, setSpySeries] = useState<SpyDaily[] | null>(
    () => lsGet<SpyDaily[]>(LS_SPY_SERIES)
  );
  const [spyLiveQuote, setSpyLiveQuote] = useState<SpyLiveQuote | null>(null);
  const [chartDataUserId, setChartDataUserId] = useState<string | null>(() => {
    try {
      return typeof sessionStorage !== "undefined"
        ? sessionStorage.getItem("stocks-pm-active-data-user-id")
        : null;
    } catch {
      return null;
    }
  });

  const liveTotal = useMemo(
    () => computeLivePortfolioTotal(stocks, cash, fixedIncome),
    [stocks, cash, fixedIncome]
  );
  const liveEquityCostBasis = useMemo(
    () =>
      stocks.reduce((sum, stock) => {
        if (
          stock.quantity <= 0 ||
          isCashSymbol(stock.symbol) ||
          isFixedIncomeSymbol(stock.symbol) ||
          isSettingsSymbol(stock.symbol)
        ) {
          return sum;
        }
        return sum + Math.max(0, stock.quantity) * Math.max(0, stock.averageCost ?? 0);
      }, 0),
    [stocks]
  );
  const liveEquityCurrentValue = useMemo(
    () =>
      stocks.reduce((sum, stock) => {
        if (
          stock.quantity <= 0 ||
          isCashSymbol(stock.symbol) ||
          isFixedIncomeSymbol(stock.symbol) ||
          isSettingsSymbol(stock.symbol)
        ) {
          return sum;
        }
        const lastPrice = Number(stock.lastPrice ?? Number.NaN);
        const avgCost = Number(stock.averageCost ?? 0);
        const price = Number.isFinite(lastPrice) && lastPrice > 0 ? lastPrice : avgCost;
        return sum + Math.max(0, stock.quantity * price);
      }, 0),
    [stocks]
  );
  const lotsBySymbol = usePortfolioStore((s) => s.lotsBySymbol);
  const tradeCount = tradeJournal.length;
  const lastTradeId = tradeJournal[tradeCount - 1]?.id ?? "";
  const firstTradeId = tradeJournal[0]?.id ?? "";
  // Changes only with trades, edits, imports, and cash or fixed-income changes, never with prices.
  const holdingsKey = useMemo(() => {
    const positions = heldStocks(stocks)
      .map((s) => `${s.symbol}:${s.quantity}:${s.averageCost ?? 0}`)
      .sort();
    const lots = Object.keys(lotsBySymbol ?? {}).sort().map((symbol) => {
      const entry = lotsBySymbol[symbol];
      const open = (entry?.open ?? []).map(
        (lot) => `${lot.quantity},${lot.costBasis},${lot.purchaseDate},${lot.account ?? ""},${lot.status}`
      );
      const sold = (entry?.sold ?? []).map(
        (lot) => `${lot.saleDate},${lot.quantity},${lot.salePrice},${lot.account ?? ""}`
      );
      return [symbol, open.sort(), sold.sort()];
    });
    return JSON.stringify([positions, lots, cash, fixedIncome, tradeCount, firstTradeId, lastTradeId]);
  }, [stocks, lotsBySymbol, cash, fixedIncome, tradeCount, firstTradeId, lastTradeId]);
  const pricesReady = useMemo(() => {
    const pos = stocks.filter(
      (s) =>
        s.quantity > 0 &&
        !isCashSymbol(s.symbol) &&
        !isFixedIncomeSymbol(s.symbol) &&
        !isSettingsSymbol(s.symbol)
    );
    return pos.length === 0 || pos.some((s) => (s.lastPrice ?? 0) > 0);
  }, [stocks]);

  useEffect(() => {
    let cancelled = false;
    // Don't null-reset — cached state stays visible while fresh data loads
    async function run() {
      if (!hasSupabaseConfig()) {
        if (!cancelled) {
          setCloudPts((prev) => prev ?? []);
          setExternalCashFlows((prev) => prev ?? []);
        }
        return;
      }
      try {
        const supabase = createClient();
        const cachedDataUserId =
          typeof sessionStorage !== "undefined"
            ? sessionStorage.getItem("stocks-pm-active-data-user-id")
            : null;
        const { data: auth } = await supabase.auth.getUser();
        const uid = auth.user?.id;
        if (!uid && !cachedDataUserId) {
          return;
        }
        const dataUserId = cachedDataUserId ?? (uid ? await resolveStocksPmDataUserId(supabase, uid) : null);
        if (!dataUserId) return;
        if (!cancelled) setChartDataUserId(dataUserId);

        const snapshotPts = await fetchCloudNetWorthHistory(supabase, dataUserId);
        if (cancelled) return;
        const state = usePortfolioStore.getState();
        const heldPositions = heldStocks(state.stocks).map((s) => ({ symbol: s.symbol, quantity: s.quantity }));
        const cash = state.cashBalance;
        const fixedIncome = fixedIncomeTotal(state.fixedIncomeByAccount);
        const reconstructedPts =
          heldPositions.length > 0
            ? reconstructNetWorthFromHoldingsCloses(
                heldPositions,
                cash,
                Object.fromEntries(
                  await Promise.all(
                    heldPositions.map(async (holding) => {
                      const { points } = await fetchHistoricalPricePoints(supabase, holding.symbol, 400);
                      return [holding.symbol, points] as const;
                    })
                  )
                ),
                fixedIncome
              )
            : [];
        const rows = mergeNetWorthOverlay(reconstructedPts, snapshotPts);

        const flows = await loadCapitalFlows(supabase, dataUserId);

        if (!cancelled) {
          setCloudPts(rows);
          setExternalCashFlows(flows);
          lsSet(LS_CLOUD_PTS, rows);
          lsSet(LS_EXT_FLOWS, flows);
        }
      } catch {
        // Keep cached data on error — don't blank the chart
      }
    }
    let cancelVisible = () => {};
    const timer = window.setTimeout(() => {
      cancelVisible = whenTabVisible(() => void run());
    }, HISTORY_RELOAD_DELAY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      cancelVisible();
    };
  }, [holdingsKey]);

  useEffect(() => {
    if (!chartDataUserId || !hasSupabaseConfig()) return;
    let cancelled = false;
    const reload = () => {
      void loadCapitalFlows(createClient(), chartDataUserId).then((flows) => {
        if (cancelled) return;
        setExternalCashFlows(flows);
        lsSet(LS_EXT_FLOWS, flows);
      });
    };
    window.addEventListener(CAPITAL_FLOWS_SAVED_EVENT, reload);
    return () => {
      cancelled = true;
      window.removeEventListener(CAPITAL_FLOWS_SAVED_EVENT, reload);
    };
  }, [chartDataUserId]);

  // Edits still waiting to be saved already move the live total, so count their flows now.
  const capitalFlows = useMemo(() => {
    if (!externalCashFlows) return null;
    const waiting = chartDataUserId ? pendingCapitalFlows(chartDataUserId) : [];
    // Re-read on each local edit, which is what queues a flow.
    if (!lastLocalMutationAt && waiting.length === 0) return externalCashFlows;
    return [
      ...externalCashFlows,
      ...waiting.map((flow) => ({ amount: flow.amount, occurredAtMs: Date.parse(flow.occurredAt), source: flow.source })),
    ];
  }, [externalCashFlows, chartDataUserId, lastLocalMutationAt]);

  useEffect(() => {
    let cancelled = false;
    // Don't null-reset — cached state stays visible while fresh data loads
    const cancelVisible = whenTabVisible(() => void (async () => {
      if (!hasSupabaseConfig()) {
        if (!cancelled) setSpySeries([]);
        return;
      }
      try {
        const supabase = createClient();
        const { points, error } = await fetchHistoricalPricePoints(supabase, "SPY", 1400);
        if (cancelled) return;
        if (error || points.length === 0) {
          // Only blank it out when there's no cached data to show
          setSpySeries((prev) => prev ?? []);
          return;
        }
        const series: SpyDaily[] = points.map((p) => ({ date: p.date, close: p.close }));
        setSpySeries(series);
        lsSet(LS_SPY_SERIES, series);
      } catch {
        // Keep cached data on error
      }
    })());
    return () => {
      cancelled = true;
      cancelVisible();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let lastAttemptAt = 0;
    setSpyLiveQuote(null);

    async function run() {
      lastAttemptAt = Date.now();
      if (!hasSupabaseConfig()) {
        if (!cancelled) setSpyLiveQuote(null);
        return;
      }
      try {
        const supabase = createClient();
        const { data, error } = await supabase
          .from("ticker_prices")
          .select("last_price")
          .eq("symbol", "SPY")
          .eq("skip", false)
          .gt("last_price", 0)
          .maybeSingle();
        if (cancelled) return;
        const lastPrice = error ? Number.NaN : Number(data?.last_price);
        setSpyLiveQuote(Number.isFinite(lastPrice) && lastPrice > 0 ? { lastPrice } : null);
      } catch {
        if (!cancelled) setSpyLiveQuote(null);
      }
    }

    if (!isTabHidden()) void run();
    const intervalId = window.setInterval(() => {
      if (isTabHidden() || Date.now() - lastAttemptAt < SPY_REFRESH_INTERVAL_MS) return;
      if (!isIosAlignedAutoRefreshWindowOpen()) return;
      void run();
    }, SPY_REFRESH_CHECK_MS);
    const onVisibilityChange = () => {
      if (!isTabHidden() && Date.now() - lastAttemptAt >= SPY_VISIBLE_MIN_STALE_MS) void run();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  const liveOverlay = useMemo(() => {
    const todayEt = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
    const hasTodayExternalFlow = (capitalFlows ?? []).some((flow) => {
      if (!isCapitalFlow(flow) || Math.abs(flow.amount) <= 0.01) return false;
      const flowDay = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(
        new Date(flow.occurredAtMs)
      );
      return flowDay === todayEt;
    });
    const mutatedAt = lastLocalMutationAt ? Date.parse(lastLocalMutationAt) : NaN;
    const hadRecentLocalMutation = Number.isFinite(mutatedAt) && Date.now() - mutatedAt < 6 * 3600 * 1000;
    return { hasTodayExternalFlow, hadRecentLocalMutation };
  }, [capitalFlows, lastLocalMutationAt]);

  const meta = useMemo(() => {
    if (cloudPts === null) return null;
    const baselineResetAt = readChartHistoryBaselineResetAt(chartDataUserId);
    const visiblePts = filterNetWorthPointsAfterBaseline(cloudPts, baselineResetAt);
    return finalizeNetWorthSeries(visiblePts, tradeJournal, liveTotal, pricesReady, liveOverlay);
  }, [cloudPts, tradeJournal, liveTotal, pricesReady, liveOverlay, chartDataUserId]);

  const fullPortfolioPts = useMemo(() => meta?.points ?? EMPTY_NET_WORTH, [meta]);
  const flowAdjustedPortfolioPts = useMemo(
    () => (capitalFlows ? toReturnIndex(fullPortfolioPts, capitalFlows) : EMPTY_NET_WORTH),
    [fullPortfolioPts, capitalFlows]
  );

  const spyLoadedOk = !!(spySeries && spySeries.length > 0);
  const historyReady = cloudPts !== null && meta !== null;
  const hasEnoughHistory = hasEnoughHistoryForSpyComparison(meta?.source, cloudPts, fullPortfolioPts);
  const forcedSpyOnly = historyReady && !hasEnoughHistory;
  const showSpyOnlyChart = forcedSpyOnly || (historyReady && chartMode === "spy");
  const vsSpy = chartMode === "vsSpy";

  const spyDuration: ChartRangePreset = range === "1m" || range === "3m" ? range : "1y";

  const spyOnlyData = useMemo(() => {
    if (!spySeries || spySeries.length === 0) {
      return { rows: [] as ComparisonChartRow[], usedFullHistoryFallback: false };
    }
    return toSpyPriceRows(spySeries, spyDuration, spyLiveQuote);
  }, [spySeries, spyDuration, spyLiveQuote]);

  const { comparisonRows, usedFullHistoryFallback, spyAligned } = useMemo(() => {
    if (flowAdjustedPortfolioPts.length === 0) {
      return { comparisonRows: [] as ComparisonChartRow[], usedFullHistoryFallback: false, spyAligned: false };
    }

    if (spyLoadedOk) {
      const withT = flowAdjustedPortfolioPts.map((p) => ({ ...p, t: p.t }));
      const { filtered, usedFullHistoryFallback: fb } = filterDataByRange(withT, range);
      const pts = filtered.length >= 1 ? filtered : flowAdjustedPortfolioPts;
      const tMin = pts[0].t;
      const tMax = pts[pts.length - 1].t;
      let narrowed = mergePortfolioWithSpyDaily(flowAdjustedPortfolioPts, spySeries!, tMin, tMax);
      if (isUsMarketExtendedHoursOpen()) {
        narrowed = appendOrReplaceLiveSpyComparisonRow(narrowed, pts, spyLiveQuote);
      }
      let extraFb = false;
      if (narrowed.length === 0 && flowAdjustedPortfolioPts.length > 0) {
        const fp = flowAdjustedPortfolioPts;
        narrowed = mergePortfolioWithSpyDaily(flowAdjustedPortfolioPts, spySeries!, fp[0].t, fp[fp.length - 1].t);
        if (isUsMarketExtendedHoursOpen()) {
          narrowed = appendOrReplaceLiveSpyComparisonRow(narrowed, fp, spyLiveQuote);
        }
        extraFb = true;
      }
      return {
        comparisonRows: toCumulativePercentRows(narrowed),
        usedFullHistoryFallback: fb || extraFb,
        spyAligned: narrowed.length > 0,
      };
    }

    const withT = flowAdjustedPortfolioPts.map((p) => ({ ...p, t: p.t }));
    const { filtered, usedFullHistoryFallback: fb } = filterDataByRange(withT, range);
    const pts = filtered.length >= 1 ? filtered : flowAdjustedPortfolioPts;
    return {
      comparisonRows: portfolioOnlyPercentRows(pts),
      usedFullHistoryFallback: fb,
      spyAligned: false,
    };
  }, [flowAdjustedPortfolioPts, spySeries, range, spyLoadedOk, spyLiveQuote]);

  const valueModeData = useMemo(() => {
    const rowsForRange = (targetRange: ChartRangePreset, allowFallback: boolean): ComparisonChartRow[] => {
      const fullSortedPts = [...fullPortfolioPts].sort((a, b) => a.t - b.t);
      if (fullSortedPts.length === 0) return [];
      const ptT = fullSortedPts.map((p) => ({ ...p, t: p.t }));
      const strictFiltered = targetRange === "max"
        ? ptT
        : ptT.filter((p) => p.t >= Date.now() - CHART_RANGE_MS[targetRange]);
      const sourcePts = allowFallback
        ? (strictFiltered.length >= 1 ? strictFiltered : fullSortedPts)
        : strictFiltered;
      const pts = interpolateOneDayValueSpikes(sourcePts);
      if (pts.length === 0) return [];

      const etDay = (ms: number) =>
        new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(ms));
      const todayDay = etDay(Date.now());
      const baseRows = pts.map((p) => {
        const day = etDay(p.t);
        const isToday = day === todayDay;
        const equityCostBasis = isToday
          ? liveEquityCostBasis
          : Number.isFinite(p.costBasis ?? NaN)
            ? Math.max(0, p.costBasis as number)
            : null;
        const cashValue = isToday
          ? cash
          : Number.isFinite(p.cashBalance ?? NaN)
            ? Math.max(0, p.cashBalance as number)
            : null;
        const fixedAssetsValue = isToday
          ? Math.max(0, fixedIncome)
          : Number.isFinite(p.unrealizedGain ?? NaN) && Number.isFinite(p.costBasis ?? NaN) && Number.isFinite(p.cashBalance ?? NaN)
            ? Math.max(0, p.value - (Number(p.costBasis) + Number(p.unrealizedGain) + Number(p.cashBalance)))
            : null;
        const equityCurrentValue = isToday
          ? liveEquityCurrentValue
          : Number.isFinite(equityCostBasis ?? NaN) && Number.isFinite(p.unrealizedGain ?? NaN)
            ? Math.max(0, Number(equityCostBasis) + Number(p.unrealizedGain))
            : Math.max(0, p.value - Math.max(0, cashValue ?? 0) - Math.max(0, fixedAssetsValue ?? 0));
        return {
          equityCostBasis,
          cashValue,
          fixedAssetsValue,
          dateMs: p.t,
          value: equityCurrentValue,
          valueGain: null,
          valueLoss: null,
          portfolioPct: 0,
          spyPct: 0,
        };
      });

      return baseRows.map((row) => {
        const isAboveCostBasis = row.equityCostBasis == null || row.value >= row.equityCostBasis;
        return {
          ...row,
          valueGain: isAboveCostBasis ? row.value : null,
          valueLoss: isAboveCostBasis ? null : row.value,
        };
      });
    };

    const addTransitionBridges = (rows: ComparisonChartRow[]): ComparisonChartRow[] => {
      if (rows.length <= 1) return rows;
      const out = rows.map((row) => ({ ...row }));
      for (let i = 1; i < out.length; i++) {
        const prev = out[i - 1]!;
        const cur = out[i]!;
        const prevAbove = prev.equityCostBasis == null || prev.value >= (prev.equityCostBasis as number);
        const curAbove = cur.equityCostBasis == null || cur.value >= (cur.equityCostBasis as number);
        if (prevAbove === curAbove) continue;
        if (curAbove) {
          // Red -> green: bridge at previous point using green.
          prev.valueGain = prev.value;
        } else {
          // Green -> red: bridge at previous point using red.
          prev.valueLoss = prev.value;
        }
      }
      return out;
    };

    const ptT = [...fullPortfolioPts].map((p) => ({ ...p, t: p.t }));
    const { filtered, usedFullHistoryFallback: fb } = filterDataByRange(ptT, range);
    if ((filtered.length >= 1 ? filtered : fullPortfolioPts).length === 0) {
      return { rows: [] as ComparisonChartRow[], usedFullHistoryFallback: fb };
    }
    const rows = addTransitionBridges(rowsForRange(range, true));

    const hasRequiredCoverage = (targetRange: ChartRangePreset) => {
      const rows = rowsForRange(targetRange, false);
      if (rows.length === 0) return false;
      const currentRows = rows.filter(
        (r) => Number.isFinite(r.value) && ((r.value ?? 0) > 0.005 || Number.isFinite(r.equityCostBasis ?? NaN))
      );
      // A present zero is a real value; only a missing value lacks coverage.
      const costRows = rows.filter((r) => Number.isFinite(r.equityCostBasis ?? NaN));
      const cashRows = rows.filter((r) => Number.isFinite(r.cashValue ?? NaN));
      if (targetRange === "max") return currentRows.length >= 1 && costRows.length >= 1 && cashRows.length >= 1;
      if (currentRows.length < 2 || costRows.length < 2 || cashRows.length < 2) return false;
      const endMs = rows[rows.length - 1]!.dateMs;
      const cutoffMs = endMs - CHART_RANGE_MS[targetRange];
      const toleranceMs = 4 * 86_400_000;
      const firstCurrent = currentRows[0]!.dateMs;
      const firstCost = costRows[0]!.dateMs;
      const firstCash = cashRows[0]!.dateMs;
      return firstCurrent <= cutoffMs + toleranceMs && firstCost <= cutoffMs + toleranceMs && firstCash <= cutoffMs + toleranceMs;
    };

    const portfolioDurationOptions = PORTFOLIO_DURATION_ORDER.filter((key) => hasRequiredCoverage(key));
    const safeOptions = portfolioDurationOptions.length > 0 ? portfolioDurationOptions : ["max"];
    return {
      rows,
      usedFullHistoryFallback: fb,
      portfolioDurationOptions: safeOptions as ChartRangePreset[],
    };
  }, [fullPortfolioPts, range, liveEquityCostBasis, liveEquityCurrentValue, cash, fixedIncome]);

  const portfolioDurationOptions = valueModeData.portfolioDurationOptions ?? PORTFOLIO_DURATION_ORDER;

  useEffect(() => {
    if (!showSpyOnlyChart && !vsSpy && !portfolioDurationOptions.includes(range)) {
      setRange(portfolioDurationOptions[0] ?? "max");
    }
  }, [showSpyOnlyChart, vsSpy, portfolioDurationOptions, range]);

  const loading =
    !historyReady ||
    spySeries === null ||
    (hasEnoughHistory && externalCashFlows === null);
  const showSpyLine = !showSpyOnlyChart && vsSpy && spyLoadedOk && spyAligned && comparisonRows.length > 0;

  function chooseMode(next: HomeChartMode) {
    if (next === "spy" && range === "max") setRange("1y");
    setChartMode(next);
  }

  return {
    mode: showSpyOnlyChart ? ("spy" as const) : chartMode,
    chooseMode,
    canChooseMode: hasEnoughHistory,
    forcedSpyOnly,
    range: showSpyOnlyChart ? spyDuration : range,
    setRange,
    portfolioDurationOptions,
    loading,
    rows: showSpyOnlyChart ? spyOnlyData.rows : vsSpy ? comparisonRows : valueModeData.rows,
    showSpyLine,
    usedFullHistoryFallback: (showSpyOnlyChart ? spyOnlyData : vsSpy ? { usedFullHistoryFallback } : valueModeData).usedFullHistoryFallback,
  };
}
