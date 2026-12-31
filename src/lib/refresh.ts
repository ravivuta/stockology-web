"use client";

import {
  mapTickerHydrationPriceRowToPatch,
  supplementalFetchEtDay,
  type TickerHydrationPriceRow,
  type TickerHydrationSentimentRow,
} from "@/lib/ticker-direct-hydration";
import {
  noteSupplementalAttempts,
  noteTickerAttempts,
  recordIndexQuotes,
  recordSupplementalSuccess,
  recordTickerSuccess,
  supplementalDue,
  tickerDue,
  tickerQuoteToday,
  withIndexSymbols,
} from "@/lib/ticker-day-pull";
import { parseCloudSnapshotForStore } from "@/lib/cloud-snapshot-hydration";
import type { PortfolioSnapshotRow } from "@/lib/cloud-portfolio";
import {
  flushCurrentPortfolioSnapshotNow,
  localPortfolioMutationIsUnsaved,
  markLastPushedPortfolioFingerprint,
  rememberAppliedCloudSnapshot,
} from "@/lib/portfolio-snapshot-client";
import { localCalendarDay } from "@/lib/ios-recommendation";
import { recordLiveHistoricalPrice } from "@/lib/historical-price-cache";
import { reimportHistoryIfSplitSuspected } from "@/lib/supabase-stock-history";
import { portfolioSyncFingerprint, loadGlobalSettingsForUser, patchFromCloudGlobalSettings } from "@/lib/portfolio-cloud-sync";
import { createClient } from "@/lib/supabase/client";
import { syncStocksPmAuthUser } from "@/lib/stocks-pm-account";
import type { StockHolding } from "@/store/portfolioStore";
import { localSettingsAreDirty, usePortfolioStore } from "@/store/portfolioStore";

const MAX_REFRESH_SYMBOLS = 250;
const MAX_SYMBOL_LEN = 16;
type RefreshPipelineResponse = {
  ok: boolean;
  message?: string;
  refreshed_at?: string;
  data_user_id?: string;
  prices?: Record<string, TickerHydrationPriceRow>;
  sentiment?: Record<string, TickerHydrationSentimentRow>;
  supplemental_fetched?: string[];
  snapshot?: (PortfolioSnapshotRow & { updated_at?: string | null }) | null;
  fresh_symbols?: string[];
  stale_symbols?: string[];
};

const SOLD_LOT_CLEANUP_LAST_ET_DATE_KEY = "stocks-pm-sold-lot-cleanup-last-et-date";

export type RefreshPipelineResult = {
  ok: boolean;
  message?: string;
  refreshedAt?: string;
  hydratedSymbols: string[];
  supplementalFetchedSymbols: string[];
  freshSymbols: string[];
  staleSymbols: string[];
};

function currentStoreSettings() {
  const store = usePortfolioStore.getState();
  return {
    etfProfitTarget: store.etfProfitTarget,
    stockProfitTarget: store.stockProfitTarget,
    riskAppetite: store.riskAppetite,
    enableRiskFilter: store.enableRiskFilter,
    useAISentimentForRecommendations: store.useAISentimentForRecommendations,
    useRSIGatingForRecommendations: store.useRSIGatingForRecommendations,
    rsiPeriodForRecommendations: store.rsiPeriodForRecommendations,
    rsiOversoldThresholdForRecommendations: store.rsiOversoldThresholdForRecommendations,
    rsiOverboughtThresholdForRecommendations: store.rsiOverboughtThresholdForRecommendations,
    rsiHysteresisPointsForRecommendations: store.rsiHysteresisPointsForRecommendations,
    rsiMinRisingDaysForRecommendations: store.rsiMinRisingDaysForRecommendations,
    sellOnlyLongTermQualified: store.sellOnlyLongTermQualified,
    useMarketRegimeCashTilt: store.useMarketRegimeCashTilt,
    marketOutlookCashTargetRiskOn: store.marketOutlookCashTargetRiskOn,
    marketOutlookCashTargetNeutral: store.marketOutlookCashTargetNeutral,
    marketOutlookCashTargetElevated: store.marketOutlookCashTargetElevated,
    marketOutlookCashTargetRiskOff: store.marketOutlookCashTargetRiskOff,
    marketOutlookCashTargetSevere: store.marketOutlookCashTargetSevere,
    traderModeEnabled: store.traderModeEnabled,
    limitWatchlistSize: store.limitWatchlistSize,
    diversifyShortlistBySector: store.diversifyShortlistBySector,
    guideEtfShareByRisk: store.guideEtfShareByRisk,
    etfShareMinPctLow: store.etfShareMinPctLow,
    etfShareMaxPctLow: store.etfShareMaxPctLow,
    etfShareMinPctMedium: store.etfShareMinPctMedium,
    etfShareMaxPctMedium: store.etfShareMaxPctMedium,
    etfShareMinPctHigh: store.etfShareMinPctHigh,
    etfShareMaxPctHigh: store.etfShareMaxPctHigh,
    etfSharePercentUserSet: store.etfSharePercentUserSet,
    timezone: store.timezone,
    region: store.region,
  };
}

async function syncCloudSettingsIfChanged(): Promise<boolean> {
  try {
    const supabase = createClient();
    const { data } = await supabase.auth.getUser();
    const uid = data.user?.id;
    if (!uid) return false;
    const dataUserId = await syncStocksPmAuthUser(supabase, uid);
    const cloud = await loadGlobalSettingsForUser(supabase, dataUserId);
    if (!cloud) return false;
    if (localSettingsAreDirty()) return false;
    const patch = patchFromCloudGlobalSettings(currentStoreSettings(), cloud);
    if (Object.keys(patch).length === 0) return false;
    usePortfolioStore.setState(patch);
    return true;
  } catch (error) {
    console.warn("[refresh settings sync]", error);
    return false;
  }
}

function keepLocalMarketFields(local: StockHolding, incoming: StockHolding): StockHolding {
  const next: StockHolding = { ...incoming };
  next.supplementalDataFetchedOn = local.supplementalDataFetchedOn;
  if ((next.lastPrice ?? 0) <= 0 && (local.lastPrice ?? 0) > 0) {
    next.lastPrice = local.lastPrice;
    next.dailyChangePercent = local.dailyChangePercent;
  } else if ((next.lastPrice ?? 0) > 0 && next.dailyChangePercent == null) {
    next.dailyChangePercent = 0;
  }
  if (next.analystTarget == null && local.analystTarget != null) next.analystTarget = local.analystTarget;
  if (next.analystTargetLow == null && local.analystTargetLow != null) next.analystTargetLow = local.analystTargetLow;
  if (next.analystTargetMedian == null && local.analystTargetMedian != null) next.analystTargetMedian = local.analystTargetMedian;
  if (next.analystTargetHigh == null && local.analystTargetHigh != null) next.analystTargetHigh = local.analystTargetHigh;
  if (next.analystTargetMean == null && local.analystTargetMean != null) next.analystTargetMean = local.analystTargetMean;
  if (next.analystAvg == null && local.analystAvg != null) next.analystAvg = local.analystAvg;
  if (next.marketCap == null && local.marketCap != null) next.marketCap = local.marketCap;
  if (next.peg == null && local.peg != null) next.peg = local.peg;
  if (next.beta == null && local.beta != null) next.beta = local.beta;
  if (next.returnOnEquity == null && local.returnOnEquity != null) next.returnOnEquity = local.returnOnEquity;
  if (next.profitMargin == null && local.profitMargin != null) next.profitMargin = local.profitMargin;
  if (next.moatScore == null && local.moatScore != null) next.moatScore = local.moatScore;
  if (next.trailingPE == null && local.trailingPE != null) next.trailingPE = local.trailingPE;
  if (next.debtToEquity == null && local.debtToEquity != null) next.debtToEquity = local.debtToEquity;
  if (next.dividendYield == null && local.dividendYield != null) next.dividendYield = local.dividendYield;
  if (next.payoutRatio == null && local.payoutRatio != null) next.payoutRatio = local.payoutRatio;
  if (next.aiSentimentScore == null && local.aiSentimentScore != null) {
    next.aiSentimentScore = local.aiSentimentScore;
    next.aiSentimentLastUpdated = local.aiSentimentLastUpdated;
  }
  if (!next.name && local.name) next.name = local.name;
  if (next.isETF == null && local.isETF != null) next.isETF = local.isETF;
  if ((next.sector == null || next.sector === "") && local.sector) next.sector = local.sector;
  const today = localCalendarDay();
  if (
    local.movingAvgComputedOn === today &&
    local.movingAvgPeriod === (local.shortSMA ?? 50) &&
    (local.movingAvg ?? 0) > 0 &&
    (local.shortSMA ?? 50) === (incoming.shortSMA ?? 50)
  ) {
    next.movingAvg = local.movingAvg;
    next.movingAvgComputedOn = local.movingAvgComputedOn;
    next.movingAvgPeriod = local.movingAvgPeriod;
  }
  return next;
}

function sanitizeSymbols(symbols: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const s of symbols) {
    if (typeof s !== "string") continue;
    const u = s.trim().toUpperCase();
    if (!u || u.length > MAX_SYMBOL_LEN) continue;
    if (!/^[A-Z0-9.\-]+$/.test(u)) continue;
    if (seen.has(u)) continue;
    seen.add(u);
    out.push(u);
  }
  return out;
}

function etCalendarDateString(d = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(d);
}

async function runDailySoldLotCleanupIfNeeded(): Promise<void> {
  if (typeof window === "undefined") return;

  const todayEt = etCalendarDateString();
  try {
    if (window.localStorage.getItem(SOLD_LOT_CLEANUP_LAST_ET_DATE_KEY) === todayEt) return;
  } catch {
    return;
  }

  const { removedLots } = usePortfolioStore.getState().cleanupSoldLotsOlderThanRetention();
  try {
    window.localStorage.setItem(SOLD_LOT_CLEANUP_LAST_ET_DATE_KEY, todayEt);
  } catch {
    // Ignore storage write failures; cleanup already ran for this tab.
  }

  if (removedLots > 0) {
    await flushCurrentPortfolioSnapshotNow(true);
  }
}

export async function runRefreshPipeline(
  symbols: string[],
  options?: {
    optimizePending?: boolean;
    includeSnapshot?: boolean;
    supplementalSymbols?: string[];
  }
): Promise<RefreshPipelineResult> {
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

  try {
    const mutationAtStart = usePortfolioStore.getState().lastLocalMutationAt;
    const settingsChanged = await syncCloudSettingsIfChanged();
    if (options?.includeSnapshot === true) {
      const supabase = createClient();
      const { data } = await supabase.auth.getUser();
      const uid = data.user?.id;
      if (uid) {
        const dataUserId = await syncStocksPmAuthUser(supabase, uid);
        if (localPortfolioMutationIsUnsaved(dataUserId)) {
          await flushCurrentPortfolioSnapshotNow(true);
        }
      }
    }
    const clean = sanitizeSymbols(symbols);
    const stocksBySymbol = new Map(usePortfolioStore.getState().stocks.map((stock) => [stock.symbol.trim().toUpperCase(), stock]));
    const supplemental = new Set((options?.supplementalSymbols ?? clean)
      .map((symbol) => symbol.trim().toUpperCase())
      .filter((symbol) => tickerDue(symbol) && supplementalDue(symbol, stocksBySymbol.get(symbol)?.supplementalDataFetchedOn)));
    // Each stock, including SPY and IWM, is pulled once per Eastern day on this device.
    const requestSymbols = withIndexSymbols(clean).filter((symbol) => tickerDue(symbol));
    if (requestSymbols.length > 0) noteTickerAttempts(requestSymbols);
    if (supplemental.size > 0) noteSupplementalAttempts([...supplemental]);
    const data: RefreshPipelineResponse = { ok: true, prices: {}, sentiment: {}, supplemental_fetched: [], fresh_symbols: [], stale_symbols: [] };
    if (requestSymbols.length === 0 && options?.includeSnapshot === true) {
      const supabase = createClient();
      const { data: userData } = await supabase.auth.getUser();
      const uid = userData.user?.id;
      if (uid) {
        const dataUserId = await syncStocksPmAuthUser(supabase, uid);
        const snapshotRes = await supabase.rpc("get_latest_portfolio_snapshot", { p_user_id: dataUserId });
        data.data_user_id = dataUserId;
        data.snapshot = snapshotRes.error ? null : snapshotRes.data;
      }
    }
    for (let index = 0; index < requestSymbols.length; index += MAX_REFRESH_SYMBOLS) {
      const batch = requestSymbols.slice(index, index + MAX_REFRESH_SYMBOLS);
      const res = await fetch(`${basePath}/api/python/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbols: batch,
          include_snapshot: index === 0 && options?.includeSnapshot === true,
          supplemental_symbols: batch.filter((symbol) => supplemental.has(symbol)),
        }),
      });
      const result = (await res.json().catch(() => null)) as RefreshPipelineResponse | null;
      if (!res.ok || !result?.ok) {
        return {
          ok: false,
          message: result?.message ?? "Refresh failed",
          hydratedSymbols: [],
          supplementalFetchedSymbols: [],
          freshSymbols: [],
          staleSymbols: [],
        };
      }
      if (index === 0) Object.assign(data, result);
      else {
        Object.assign(data.prices ??= {}, result.prices);
        Object.assign(data.sentiment ??= {}, result.sentiment);
        data.supplemental_fetched = [...(data.supplemental_fetched ?? []), ...(result.supplemental_fetched ?? [])];
        data.fresh_symbols = [...(data.fresh_symbols ?? []), ...(result.fresh_symbols ?? [])];
        data.stale_symbols = [...(data.stale_symbols ?? []), ...(result.stale_symbols ?? [])];
      }
    }

    const dataUserId = data.data_user_id?.trim() ?? "";

    const stateBeforeSnapshot = usePortfolioStore.getState();
    let snapshotApplied = false;
    let snapshotWritten = false;
    if (options?.includeSnapshot === true && data.snapshot && !stateBeforeSnapshot.optimizing) {
      const unsavedLocalEdit =
        !!dataUserId &&
        localPortfolioMutationIsUnsaved(dataUserId);
      // An edit made while prices were loading may already be saved, but this snapshot was read before it.
      const editedSinceStart =
        stateBeforeSnapshot.lastLocalMutationAt != null && stateBeforeSnapshot.lastLocalMutationAt !== mutationAtStart;
      // Snapshot is the book of record after the latest local edit has been saved.
      const skipStaleSnapshot = unsavedLocalEdit || editedSinceStart;

      if (!skipStaleSnapshot) {
        const parsed = parseCloudSnapshotForStore(data.snapshot);
        const localBySymbol = new Map(
          stateBeforeSnapshot.stocks.map((stock) => [stock.symbol.toUpperCase(), stock])
        );
        const stocks = parsed.stocks.map((stock) => {
          const local = localBySymbol.get(stock.symbol.toUpperCase());
          return local ? keepLocalMarketFields(local, stock) : stock;
        });
        usePortfolioStore.getState().replaceFromCloudSync({
          ...parsed,
          stocks,
          onboardingComplete: true,
        });
        if (dataUserId) {
          const applied = usePortfolioStore.getState();
          markLastPushedPortfolioFingerprint(
            dataUserId,
            portfolioSyncFingerprint({
              cashBalance: applied.cashBalance,
              fixedIncomeByAccount: applied.fixedIncomeByAccount,
              stocks: applied.stocks,
              lotsBySymbol: applied.lotsBySymbol,
            })
          );
          rememberAppliedCloudSnapshot(dataUserId, data.snapshot.updated_at);
        }
        snapshotWritten = true;
      }
      snapshotApplied = true;
    }

    const portfolioSizeAfter = usePortfolioStore.getState().portfolioSize;
    const portfolioSizeBefore = stateBeforeSnapshot.portfolioSize;
    // Limits stay on the book. Recalculate only when a newer snapshot changed portfolio size.
    let recalculateLimits = false;
    if (
      snapshotApplied &&
      portfolioSizeBefore > 0 &&
      portfolioSizeAfter > 0 &&
      Math.abs(portfolioSizeAfter - portfolioSizeBefore) / portfolioSizeBefore > 0.1
    ) {
      recalculateLimits = true;
    }

    const prices = data.prices ?? {};
    const sentiment = data.sentiment ?? {};
    const historyClient = createClient();
    await Promise.all(Object.entries(prices).map(([symbol, row]) =>
      reimportHistoryIfSplitSuspected(historyClient, symbol, Number(row.last_price), row.last_updated)
    ));
    const supplementalFetchedSymbols = [...new Set((data.supplemental_fetched ?? []).map((symbol) => symbol.trim().toUpperCase()))];
    if (supplementalFetchedSymbols.length > 0) recordSupplementalSuccess(supplementalFetchedSymbols);
    const pricedCount = Object.values(prices).filter((row) => row.last_price != null && Number(row.last_price) > 0).length;
    console.info(`[refresh] prices=${pricedCount}/${clean.length}, supplementalRequested=${clean.filter((symbol) => supplemental.has(symbol)).length}, supplementalConfirmed=${supplementalFetchedSymbols.length}`);
    recordIndexQuotes(prices);
    const supplementalFetchedSet = new Set(supplementalFetchedSymbols);
    const completeSymbols = Object.entries(prices).flatMap(([symbol, row]) => {
      const upper = symbol.trim().toUpperCase();
      if (!(Number(row.last_price) > 0)) return [];
      if (supplemental.has(upper) && !supplementalFetchedSet.has(upper)) return [];
      return [upper];
    });
    recordTickerSuccess(completeSymbols);
    const restored = clean.flatMap((symbol) => {
      const stored = tickerQuoteToday(symbol);
      if (!stored) return [];
      const current = usePortfolioStore.getState().stocks.find((stock) => stock.symbol.trim().toUpperCase() === symbol);
      if ((current?.lastPrice ?? 0) === stored.price && (current?.dailyChangePercent ?? 0) === stored.dailyChangePercent) return [];
      if (requestSymbols.includes(symbol) && Number(prices[symbol]?.last_price) > 0) return [];
      return [{ symbol, patch: { lastPrice: stored.price, dailyChangePercent: stored.dailyChangePercent } }];
    });
    if (restored.length > 0) usePortfolioStore.getState().bulkUpdateStocks(restored, { shouldRecalculateLimits: false });
    const patches: Array<{ symbol: string; patch: Partial<StockHolding> }> = [];

    const holdingSymbols = new Set(clean);
    for (const [symbol, row] of Object.entries(prices)) {
      if (!holdingSymbols.has(symbol.trim().toUpperCase())) continue;
      const patch = mapTickerHydrationPriceRowToPatch(row, sentiment[symbol]);
      if (row.last_price != null && Number(row.last_price) > 0) {
        recordLiveHistoricalPrice(symbol, Number(row.last_price), row.last_updated);
      }
      if (supplementalFetchedSet.has(symbol.toUpperCase())) {
        patch.supplementalDataFetchedOn = supplementalFetchEtDay();
      }
      if (Object.keys(patch).length > 0) {
        patches.push({ symbol, patch });
      }
    }

    for (const symbol of supplementalFetchedSymbols) {
      if (!holdingSymbols.has(symbol)) continue;
      if (patches.some((item) => item.symbol.toUpperCase() === symbol)) continue;
      patches.push({ symbol, patch: { supplementalDataFetchedOn: supplementalFetchEtDay() } });
    }

    const etfClassChanged = patches.some((item) => item.patch.isETF !== undefined);
    if (patches.length > 0) {
      usePortfolioStore.getState().bulkUpdateStocks(patches, {
        shouldRecalculateLimits: recalculateLimits || etfClassChanged,
      });
    } else if (!snapshotWritten || recalculateLimits || settingsChanged) {
      usePortfolioStore.getState().recalcMetrics({
        shouldRecalculateLimits: recalculateLimits,
      });
    }

    if (options?.optimizePending !== false) {
      const optimizedCount = await usePortfolioStore.getState().optimizePendingStocks();
      if (optimizedCount > 0) {
        await flushCurrentPortfolioSnapshotNow(true);
      }
    }

    if (etfClassChanged) {
      await flushCurrentPortfolioSnapshotNow(true);
    }

    await runDailySoldLotCleanupIfNeeded();

    usePortfolioStore.setState({
      lastRefreshAt: data.refreshed_at ?? new Date().toISOString(),
    });

    // Prices, cost, gain, and recommendations are calculated here. They are not
    // read back from the snapshot, and a price refresh does not write a snapshot.

    return {
      ok: true,
      message: data.message,
      refreshedAt: data.refreshed_at,
      hydratedSymbols: patches.map((item) => item.symbol),
      supplementalFetchedSymbols,
      freshSymbols: data.fresh_symbols ?? [],
      staleSymbols: data.stale_symbols ?? [],
    };
  } catch (e) {
    return {
      ok: false,
      message: e instanceof Error ? e.message : String(e),
      hydratedSymbols: [],
      supplementalFetchedSymbols: [],
      freshSymbols: [],
      staleSymbols: [],
    };
  }
}

/** Periodic update: fetches live prices only and leaves settings, holdings and fundamentals as they are. */
export async function runLivePriceRefresh(symbols: string[]): Promise<RefreshPipelineResult> {
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
  const clean = sanitizeSymbols(symbols);
  const requestSymbols = withIndexSymbols(clean).filter((symbol) => tickerDue(symbol));
  const holdingSymbols = new Set(clean);
  const prices: Record<string, TickerHydrationPriceRow> = {};
  const sentiment: Record<string, TickerHydrationSentimentRow> = {};
  const supplementalFetched: string[] = [];
  let refreshedAt = new Date().toISOString();
  if (requestSymbols.length === 0) {
    const restored = clean.flatMap((symbol) => {
      const stored = tickerQuoteToday(symbol);
      const current = usePortfolioStore.getState().stocks.find((stock) => stock.symbol.trim().toUpperCase() === symbol);
      if (!stored || ((current?.lastPrice ?? 0) === stored.price && (current?.dailyChangePercent ?? 0) === stored.dailyChangePercent)) return [];
      return [{ symbol, patch: { lastPrice: stored.price, dailyChangePercent: stored.dailyChangePercent } }];
    });
    if (restored.length > 0) usePortfolioStore.getState().bulkUpdateStocks(restored, { shouldRecalculateLimits: false });
    return { ok: true, refreshedAt, hydratedSymbols: restored.map((item) => item.symbol), supplementalFetchedSymbols: [], freshSymbols: [], staleSymbols: [] };
  }
  noteTickerAttempts(requestSymbols);
  const supplemental = requestSymbols.filter((symbol) => holdingSymbols.has(symbol));
  if (supplemental.length > 0) noteSupplementalAttempts(supplemental);

  for (let index = 0; index < requestSymbols.length; index += MAX_REFRESH_SYMBOLS) {
    const batch = requestSymbols.slice(index, index + MAX_REFRESH_SYMBOLS);
    const res = await fetch(`${basePath}/api/python/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        symbols: batch,
        supplemental_symbols: batch.filter((symbol) => supplemental.includes(symbol)),
      }),
    });
    const result = (await res.json().catch(() => null)) as RefreshPipelineResponse | null;
    if (!res.ok || !result?.ok) {
      return { ok: false, message: result?.message ?? "Live price refresh failed", hydratedSymbols: [], supplementalFetchedSymbols: [], freshSymbols: [], staleSymbols: [] };
    }
    Object.assign(prices, result.prices);
    Object.assign(sentiment, result.sentiment);
    supplementalFetched.push(...(result.supplemental_fetched ?? []));
    refreshedAt = result.refreshed_at ?? refreshedAt;
  }

  recordIndexQuotes(prices);
  const supplementalFetchedSet = new Set(supplementalFetched.map((symbol) => symbol.trim().toUpperCase()));
  const supplementalNeeded = new Set(supplemental);
  recordTickerSuccess(Object.entries(prices).flatMap(([symbol, row]) => {
    const upper = symbol.trim().toUpperCase();
    if (!(Number(row.last_price) > 0)) return [];
    if (supplementalNeeded.has(upper) && !supplementalFetchedSet.has(upper)) return [];
    return [upper];
  }));
  if (supplementalFetchedSet.size > 0) recordSupplementalSuccess([...supplementalFetchedSet]);
  const patches: Array<{ symbol: string; patch: Partial<StockHolding> }> = [];
  for (const [symbol, row] of Object.entries(prices)) {
    if (!holdingSymbols.has(symbol.trim().toUpperCase())) continue;
    const price = Number(row.last_price);
    if (!Number.isFinite(price) || price <= 0) continue;
    recordLiveHistoricalPrice(symbol, price, row.last_updated);
    const patch = mapTickerHydrationPriceRowToPatch(row, sentiment[symbol]);
    if (supplementalFetchedSet.has(symbol.trim().toUpperCase())) patch.supplementalDataFetchedOn = supplementalFetchEtDay();
    patches.push({ symbol, patch });
  }
  if (patches.length > 0) {
    usePortfolioStore.getState().bulkUpdateStocks(patches, { shouldRecalculateLimits: false });
  }
  usePortfolioStore.setState({ lastRefreshAt: refreshedAt });
  return {
    ok: true,
    refreshedAt,
    hydratedSymbols: patches.map((item) => item.symbol),
    supplementalFetchedSymbols: [],
    freshSymbols: [],
    staleSymbols: [],
  };
}
