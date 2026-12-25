"use client";

import {
  mapTickerHydrationPriceRowToPatch,
  supplementalFetchEtDay,
  type TickerHydrationPriceRow,
  type TickerHydrationSentimentRow,
} from "@/lib/ticker-direct-hydration";
import { parseCloudSnapshotForStore } from "@/lib/cloud-snapshot-hydration";
import type { PortfolioSnapshotRow } from "@/lib/cloud-portfolio";
import {
  flushCurrentPortfolioSnapshotNow,
  localPortfolioMutationIsUnsaved,
  markLastPushedPortfolioFingerprint,
} from "@/lib/portfolio-snapshot-client";
import { localCalendarDay } from "@/lib/ios-recommendation";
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
    if (out.length >= MAX_REFRESH_SYMBOLS) break;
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
    const settingsChanged = await syncCloudSettingsIfChanged();
    if (options?.includeSnapshot === true) {
      const supabase = createClient();
      const { data } = await supabase.auth.getUser();
      const uid = data.user?.id;
      if (uid) {
        const dataUserId = await syncStocksPmAuthUser(supabase, uid);
        if (localPortfolioMutationIsUnsaved(dataUserId, usePortfolioStore.getState().lastLocalMutationAt)) {
          await flushCurrentPortfolioSnapshotNow(true);
        }
      }
    }
    const clean = sanitizeSymbols(symbols);
    const res = await fetch(`${basePath}/api/python/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        symbols: clean,
        include_snapshot: options?.includeSnapshot === true,
        ...(options?.supplementalSymbols !== undefined
          ? { supplemental_symbols: options.supplementalSymbols }
          : {}),
      }),
    });
    const data = (await res.json().catch(() => null)) as RefreshPipelineResponse | null;

    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        message: data?.message ?? "Refresh failed",
        hydratedSymbols: [],
        supplementalFetchedSymbols: [],
        freshSymbols: [],
        staleSymbols: [],
      };
    }

    const dataUserId = data.data_user_id?.trim() ?? "";

    const stateBeforeSnapshot = usePortfolioStore.getState();
    let snapshotApplied = false;
    let snapshotWritten = false;
    if (options?.includeSnapshot === true && data.snapshot && !stateBeforeSnapshot.optimizing) {
      const unsavedLocalEdit =
        !!dataUserId &&
        localPortfolioMutationIsUnsaved(dataUserId, stateBeforeSnapshot.lastLocalMutationAt);
      // Snapshot is the book of record after the latest local edit has been saved.
      const skipStaleSnapshot = unsavedLocalEdit;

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
    const supplementalFetchedSymbols = [...new Set((data.supplemental_fetched ?? []).map((symbol) => symbol.trim().toUpperCase()))];
    const supplementalFetchedSet = new Set(supplementalFetchedSymbols);
    const patches: Array<{ symbol: string; patch: Partial<StockHolding> }> = [];

    for (const [symbol, row] of Object.entries(prices)) {
      const patch = mapTickerHydrationPriceRowToPatch(row, sentiment[symbol]);
      if (supplementalFetchedSet.has(symbol.toUpperCase())) {
        patch.supplementalDataFetchedOn = supplementalFetchEtDay();
      }
      if (Object.keys(patch).length > 0) {
        patches.push({ symbol, patch });
      }
    }

    for (const symbol of supplementalFetchedSymbols) {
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
        recordMutation: false,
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
