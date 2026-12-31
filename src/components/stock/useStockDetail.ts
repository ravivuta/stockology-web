"use client";

import { useEffect, useMemo, useState } from "react";
import { shortlistHeartAppearance } from "@/components/stock/ShortlistHeart";
import { recommendationFactorGroups, sellFromWaitFactors, sellTargetFor } from "@/components/stock/recommendationPaths";
import { useSupabaseStockHistory } from "@/hooks/useSupabaseStockHistory";
import { cashEquivalentShareOfInvestedPct, retirementCashAvailable } from "@/lib/cash-accounts";
import {
  applyLossRotationTowardShortlist,
  applyOutlookCashRaise,
  computeRecommendationFactors,
  offloadHoldingOutsideShortlistIfNeeded,
  preferredSymbolsForShortlistIndicator,
  rankedStockSlotsForTopN,
  rankInTopWatchlist,
  scoreBreakdownRows,
  selectedAnalystTarget,
  snapshotSectorDisplay,
  topSectorStockStatus,
} from "@/lib/ios-recommendation";
import { effectiveOutlookCashTargetPct } from "@/lib/market-outlook";
import { parseNewsPublishedAt, type NewsSourceRow } from "@/lib/news-feed";
import { flushCurrentPortfolioSnapshotNow } from "@/lib/portfolio-snapshot-client";
import { postgrestEqValue } from "@/lib/postgrest-symbol";
import { buildRecommendation } from "@/lib/recommendation";
import { safeHttpUrlForHref } from "@/lib/safe-external-url";
import { appendOrReplaceIntradayPricePoint, lastSma } from "@/lib/stock-chart";
import { isWebsiteAdminEmail } from "@/lib/subscription-limits";
import { createClient } from "@/lib/supabase/client";
import { whenTabVisible } from "@/lib/tab-visibility";
import { usePortfolioStore } from "@/store/portfolioStore";

function isInsufficientHistoryComment(comment: string | undefined): boolean {
  return (comment ?? "").toLowerCase().startsWith("insufficient historical data");
}

export type StockSentimentNewsItem = {
  id: string;
  title: string;
  url: string | null;
  source: string;
  sentiment: string | null;
  publishedAtRaw: string;
  publishedAt: Date;
};

function normalizeAiNewsItems(raw: unknown): StockSentimentNewsItem[] {
  if (!Array.isArray(raw)) return [];

  const items = raw
    .filter((item): item is NewsSourceRow => item != null && typeof item === "object")
    .map((item, index) => {
      const title = typeof item.title === "string" ? item.title.trim() : "";
      if (!title) return null;
      const publishedAtRaw = typeof item.published_at === "string" ? item.published_at : "";
      const url = safeHttpUrlForHref(typeof item.url === "string" ? item.url : null);
      const source = typeof item.source === "string" && item.source.trim() ? item.source.trim() : "News";
      const sentiment = typeof item.sentiment === "string" && item.sentiment.trim() ? item.sentiment.trim() : null;
      return {
        id: `${title}|${url ?? ""}|${publishedAtRaw}|${index}`.slice(0, 400),
        title,
        url,
        source,
        sentiment,
        publishedAtRaw,
        publishedAt: parseNewsPublishedAt(publishedAtRaw),
      } satisfies StockSentimentNewsItem;
    })
    .filter((item): item is StockSentimentNewsItem => item != null);

  items.sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime());
  return items.slice(0, 5);
}

export type StockDetailData = ReturnType<typeof useStockDetail>;

/** Everything the stock page knows about one symbol, and what it can change. */
export function useStockDetail(symbol: string) {
  const stocks = usePortfolioStore((s) => s.stocks);
  const [isAdmin, setIsAdmin] = useState(false);
  const [etfSaving, setEtfSaving] = useState(false);
  const [etfError, setEtfError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    void createClient()
      .auth.getUser()
      .then(({ data }) => {
        if (!cancelled) setIsAdmin(isWebsiteAdminEmail(data.user?.email));
      });
    return () => {
      cancelled = true;
    };
  }, []);
  const updateStock = usePortfolioStore((s) => s.updateStock);
  const optimizeStock = usePortfolioStore((s) => s.optimizeStock);
  const optimizing = usePortfolioStore((s) => s.optimizing);
  const etfProfitTarget = usePortfolioStore((s) => s.etfProfitTarget);
  const stockProfitTarget = usePortfolioStore((s) => s.stockProfitTarget);
  const useAISentimentForRecommendations = usePortfolioStore((s) => s.useAISentimentForRecommendations);
  const useRSIGatingForRecommendations = usePortfolioStore((s) => s.useRSIGatingForRecommendations);
  const sellOnlyLongTermQualified = usePortfolioStore((s) => s.sellOnlyLongTermQualified);
  const limitWatchlistSize = usePortfolioStore((s) => s.limitWatchlistSize);
  const diversifyShortlistBySector = usePortfolioStore((s) => s.diversifyShortlistBySector);
  const enableRiskFilter = usePortfolioStore((s) => s.enableRiskFilter);
  const riskAppetite = usePortfolioStore((s) => s.riskAppetite);
  const portfolioSize = usePortfolioStore((s) => s.portfolioSize);
  const guideEtfShareByRisk = usePortfolioStore((s) => s.guideEtfShareByRisk);
  const etfShareMinPctLow = usePortfolioStore((s) => s.etfShareMinPctLow);
  const etfShareMaxPctLow = usePortfolioStore((s) => s.etfShareMaxPctLow);
  const etfShareMinPctMedium = usePortfolioStore((s) => s.etfShareMinPctMedium);
  const etfShareMaxPctMedium = usePortfolioStore((s) => s.etfShareMaxPctMedium);
  const etfShareMinPctHigh = usePortfolioStore((s) => s.etfShareMinPctHigh);
  const etfShareMaxPctHigh = usePortfolioStore((s) => s.etfShareMaxPctHigh);
  const cashBalance = usePortfolioStore((s) => s.cashBalance);
  const fixedIncomeByAccount = usePortfolioStore((s) => s.fixedIncomeByAccount);
  const useMarketRegimeCashTilt = usePortfolioStore((s) => s.useMarketRegimeCashTilt);
  const marketOutlook = usePortfolioStore((s) => s.marketOutlook);
  const marketOutlookCashTargetRiskOn = usePortfolioStore((s) => s.marketOutlookCashTargetRiskOn);
  const marketOutlookCashTargetNeutral = usePortfolioStore((s) => s.marketOutlookCashTargetNeutral);
  const marketOutlookCashTargetElevated = usePortfolioStore((s) => s.marketOutlookCashTargetElevated);
  const marketOutlookCashTargetRiskOff = usePortfolioStore((s) => s.marketOutlookCashTargetRiskOff);
  const marketOutlookCashTargetSevere = usePortfolioStore((s) => s.marketOutlookCashTargetSevere);
  const traderModeEnabled = usePortfolioStore((s) => s.traderModeEnabled);
  const lotsBySymbol = usePortfolioStore((s) => s.lotsBySymbol);

  const stock = useMemo(() => stocks.find((s) => s.symbol === symbol), [stocks, symbol]);
  const selectedTarget = useMemo(
    () => (stock ? selectedAnalystTarget(stock) : { value: undefined, tier: "fallback" as const }),
    [stock]
  );
  const { points, loading: histLoading, error: histError } = useSupabaseStockHistory(stock ? symbol : null);

  // Keep chart endpoint aligned with iOS: update or append today's ET row with live price.
  const pointsWithToday = useMemo(() => {
    if (!points || points.length === 0) return points;
    const livePrice = stock?.lastPrice ?? 0;
    return appendOrReplaceIntradayPricePoint(points, livePrice);
  }, [points, stock?.lastPrice]);

  const [aiNewsItems, setAiNewsItems] = useState<StockSentimentNewsItem[]>([]);
  const [aiNewsLoading, setAiNewsLoading] = useState(false);
  const [optimizationMessage, setOptimizationMessage] = useState<{ text: string; failed: boolean } | null>(null);

  const smaFromHistory = useMemo(() => {
    if (!points || !stock) return null;
    const p = Math.min(stock.shortSMA, points.length);
    return lastSma(points, p);
  }, [points, stock]);

  const smaForSnapshot =
    stock != null && stock.movingAvg != null && Number.isFinite(stock.movingAvg) && stock.movingAvg > 0
      ? stock.movingAvg
      : smaFromHistory;

  const lots = lotsBySymbol[symbol];
  const closes = useMemo(
    () => (points ?? []).map((point) => point.close).filter((value) => Number.isFinite(value)),
    [points]
  );
  const isShortlistedForPortfolio = useMemo(() => {
    if (!stock) return false;
    if (stock.excludeFromShortlist === true) return false;
    if (stock.isETF === true) return true;
    if ((stock.quantity ?? 0) > 0) return true;
    return stock.isShortlisted === true;
  }, [stock]);
  const autoShortlistedByRank = useMemo(() => {
    if (!stock) return false;
    const withoutManual = stocks.map((item) =>
      item.symbol === stock.symbol
        ? { ...item, includeInShortlist: false, excludeFromShortlist: false }
        : item
    );
    const preferred = preferredSymbolsForShortlistIndicator(withoutManual, {
      limitWatchlistSize,
      enableRiskFilter,
      riskAppetite,
      portfolioSize,
      diversifyShortlistBySector,
      guideEtfShareByRisk,
      etfShareMinPctLow,
      etfShareMaxPctLow,
      etfShareMinPctMedium,
      etfShareMaxPctMedium,
      etfShareMinPctHigh,
      etfShareMaxPctHigh,
    });
    return preferred.has(stock.symbol);
  }, [diversifyShortlistBySector, enableRiskFilter, etfShareMaxPctHigh, etfShareMaxPctLow, etfShareMaxPctMedium, etfShareMinPctHigh, etfShareMinPctLow, etfShareMinPctMedium, guideEtfShareByRisk, limitWatchlistSize, portfolioSize, riskAppetite, stock, stocks]);
  const lotSummary = useMemo(() => {
    const openLots = [...(lots?.open ?? [])].sort((a, b) => b.purchaseDate.localeCompare(a.purchaseDate));
    const soldLots = [...(lots?.sold ?? [])].sort((a, b) => b.saleDate.localeCompare(a.saleDate));
    return { openLots, soldLots };
  }, [lots]);
  const storedRec = stock?.recommendation;
  const fixedIncomeTotal = useMemo(
    () => Object.values(fixedIncomeByAccount ?? {}).reduce((sum, value) => sum + (Number.isFinite(value) ? Number(value) : 0), 0),
    [fixedIncomeByAccount]
  );
  const cashEquivalentBalance = cashBalance + fixedIncomeTotal;
  const holdingsCostBasis = stocks.reduce(
    (sum, item) => sum + Math.max(0, item.quantity) * Math.max(0, item.averageCost ?? 0),
    0
  );
  const cashSharePctInvested = cashEquivalentShareOfInvestedPct(cashBalance, fixedIncomeTotal, holdingsCostBasis);
  const marketOutlookCashTargetPct = useMemo(() => {
    if (!marketOutlook || marketOutlook.stale) return undefined;
    return effectiveOutlookCashTargetPct(marketOutlook, {
      riskOn: marketOutlookCashTargetRiskOn,
      neutral: marketOutlookCashTargetNeutral,
      elevated: marketOutlookCashTargetElevated,
      riskOff: marketOutlookCashTargetRiskOff,
      severe: marketOutlookCashTargetSevere,
    });
  }, [
    marketOutlook,
    marketOutlookCashTargetElevated,
    marketOutlookCashTargetNeutral,
    marketOutlookCashTargetRiskOff,
    marketOutlookCashTargetRiskOn,
    marketOutlookCashTargetSevere,
  ]);
  const rec = useMemo(() => {
    if (!stock) return undefined;
    if (!isShortlistedForPortfolio) return undefined;
    if (closes.length <= 0 && !(stock.movingAvg != null && Number.isFinite(stock.movingAvg) && stock.movingAvg > 0)) {
      if (storedRec && histLoading && isInsufficientHistoryComment(storedRec.comments)) {
        return {
          ...storedRec,
          comments: "Loading historical data for the recommendation…",
        };
      }
      return storedRec;
    }
    const cashSharePct = cashSharePctInvested;
    const marketTiltOn = useMarketRegimeCashTilt === true;
    const baseRec = buildRecommendation(stock, {
      closes,
      etfProfitTarget,
      stockProfitTarget,
      useTraderMode: traderModeEnabled,
      useAISentiment: traderModeEnabled ? useAISentimentForRecommendations : false,
      useRSIGating: traderModeEnabled ? useRSIGatingForRecommendations : false,
      rsiPeriod: 14,
      rsiOversoldThreshold: 30,
      rsiOverboughtThreshold: 70,
      rsiHysteresisPoints: 5,
      rsiMinRisingDays: 2,
      sellOnlyLongTermQualified,
      openLots: lotSummary.openLots,
      soldLots: lotSummary.soldLots,
      useMarketRegimeCashTilt: marketTiltOn,
      pauseBuysForOutlook: marketTiltOn,
      marketOutlookCashTargetPct,
      marketOutlookLabel: marketOutlook && !marketOutlook.stale ? marketOutlook.label : undefined,
      cashSharePct,
      availableCash: cashEquivalentBalance,
      retirementAvailableCash: retirementCashAvailable(lotsBySymbol),
    });
    const gateCtx = {
      enableRiskFilter,
      limitWatchlistSize,
      diversifyShortlistBySector,
      riskAppetite,
      portfolioSize,
      cashBalance: cashEquivalentBalance,
      cashSharePct,
      useMarketRegimeCashTilt: marketTiltOn,
      marketOutlookPrefersCash: marketOutlook?.preferCash === true,
      marketOutlookCashTargetPct,
      marketOutlookLabel: marketOutlook && !marketOutlook.stale ? marketOutlook.label : undefined,
      allStocks: stocks,
    };
    const outsideShortlistAdjusted = offloadHoldingOutsideShortlistIfNeeded(
      baseRec,
      stock,
      gateCtx,
      { sellOnlyLongTermQualified }
    );
    const raisedBook = applyOutlookCashRaise(
      stocks.map((item) => (item.symbol === stock.symbol ? { ...item, recommendation: outsideShortlistAdjusted } : item)),
      gateCtx,
      { sellOnlyLongTermQualified }
    );
    const gatedRec = raisedBook.find((item) => item.symbol === stock.symbol)?.recommendation ?? outsideShortlistAdjusted;
    const rotated = applyLossRotationTowardShortlist(
      raisedBook.map((item) => (item.symbol === stock.symbol ? { ...item, recommendation: gatedRec } : item)),
      {
        limitWatchlistSize,
        enableRiskFilter,
        riskAppetite,
        portfolioSize,
        diversifyShortlistBySector,
      }
    );
    return rotated.stocks.find((item) => item.symbol === stock.symbol)?.recommendation ?? gatedRec;
  }, [
    cashEquivalentBalance,
    cashSharePctInvested,
    closes,
    etfProfitTarget,
    marketOutlook,
    marketOutlookCashTargetPct,
    histLoading,
    lotSummary.openLots,
    lotSummary.soldLots,
    sellOnlyLongTermQualified,
    stock,
    stockProfitTarget,
    storedRec,
    isShortlistedForPortfolio,
    useAISentimentForRecommendations,
    useRSIGatingForRecommendations,
    traderModeEnabled,
    enableRiskFilter,
    limitWatchlistSize,
    diversifyShortlistBySector,
    riskAppetite,
    portfolioSize,
    useMarketRegimeCashTilt,
    lotsBySymbol,
    stocks,
  ]);
  const recommendationFactors = useMemo(() => {
    if (!stock || !rec) return [];
    return computeRecommendationFactors(stock, rec, {
      useAISentiment: traderModeEnabled ? useAISentimentForRecommendations : false,
      useRSIGating: traderModeEnabled ? useRSIGatingForRecommendations : false,
      rsiPeriod: 14,
      rsiOversoldThreshold: 30,
      rsiOverboughtThreshold: 70,
      rsiHysteresisPoints: 5,
      rsiMinRisingDays: 2,
      sellOnlyLongTermQualified,
      closes,
      availableCash: cashEquivalentBalance,
    });
  }, [
    cashEquivalentBalance,
    closes,
    rec,
    sellOnlyLongTermQualified,
    stock,
    useAISentimentForRecommendations,
    useRSIGatingForRecommendations,
    traderModeEnabled,
  ]);
  const recommendationActionFactors = useMemo(
    () =>
      recommendationFactors.filter(
        (factor) =>
          factor.label !== "Shortlisted" &&
          factor.label !== "User override: Excluded from Shortlist"
      ),
    [recommendationFactors]
  );
  const recommendationDecisionGroups = useMemo(
    () =>
      recommendationFactorGroups(
        rec?.action ?? "",
        recommendationActionFactors,
        {
          hasPosition: (stock?.quantity ?? 0) > 0,
          hasOversizePosition:
            (stock?.quantity ?? 0) * (stock?.averageCost ?? 0) > (stock?.stockLimit ?? Number.POSITIVE_INFINITY),
          recComments: rec?.comments ?? "",
          sellFromWaitFactors: sellFromWaitFactors({
            stock,
            rec,
            stocks,
            limitWatchlistSize,
            enableRiskFilter,
            riskAppetite,
            portfolioSize,
            diversifyShortlistBySector,
            guideEtfShareByRisk,
            etfShareMinPctLow,
            etfShareMaxPctLow,
            etfShareMinPctMedium,
            etfShareMaxPctMedium,
            etfShareMinPctHigh,
            etfShareMaxPctHigh,
            useMarketRegimeCashTilt,
            marketOutlookPrefersCash: marketOutlook?.preferCash === true,
            marketOutlookCashTargetPct,
            cashSharePct: cashSharePctInvested,
          }),
        }
      ),
    [
      rec,
      recommendationActionFactors,
      stock,
      stocks,
      limitWatchlistSize,
      enableRiskFilter,
      riskAppetite,
      portfolioSize,
      diversifyShortlistBySector,
      guideEtfShareByRisk,
      etfShareMinPctLow,
      etfShareMaxPctLow,
      etfShareMinPctMedium,
      etfShareMaxPctMedium,
      etfShareMinPctHigh,
      etfShareMaxPctHigh,
      useMarketRegimeCashTilt,
      marketOutlook?.preferCash,
      marketOutlookCashTargetPct,
      cashSharePctInvested,
    ]
  );
  const shortlistFactors = useMemo(() => {
    if (!stock) return [];

    if (stock.isETF === true) {
      const rows = [
        {
          label: "You hold it",
          detail: "",
          passes: stock.quantity > 0,
        },
        {
          label: "It is an ETF",
          detail: limitWatchlistSize && diversifyShortlistBySector
            ? "Always on the shortlist. Sector funds count toward that sector’s 25% cap."
            : "Always on the shortlist, whatever your filters",
          passes: true,
        },
      ];
      if (limitWatchlistSize && diversifyShortlistBySector) {
        const sectorLabel = snapshotSectorDisplay(stock);
        rows.push({
          label: "Within the 25% sector cap",
          detail:
            sectorLabel === "Not sector-focused" || sectorLabel === "—"
              ? "Broad fund, not counted"
              : `Counts toward ${sectorLabel}`,
          passes: true,
        });
      }

      if (stock.excludeFromShortlist === true) {
        rows.push({
          label: "You took it off your shortlist",
          detail: "So it gets no recommendation",
          passes: false,
        });
      }

      return rows;
    }

    const riskPasses = stock.isVisibleInRisk === true;
    const rows = [
      {
        label: "You hold it",
        detail: "",
        passes: stock.quantity > 0,
      },
    ];
    if (enableRiskFilter) {
      rows.push({
        label: `Fits your ${riskAppetite.toLowerCase()} risk level`,
        detail: "",
        passes: riskPasses,
      });
    }
    if (riskPasses && limitWatchlistSize && !diversifyShortlistBySector) {
      const topN = rankedStockSlotsForTopN(stocks, portfolioSize, {
        riskAppetite,
        guideEtfShareByRisk,
        etfShareMinPctLow,
        etfShareMaxPctLow,
        etfShareMinPctMedium,
        etfShareMaxPctMedium,
        etfShareMinPctHigh,
        etfShareMaxPctHigh,
      });
      const gateRank = rankInTopWatchlist(stocks, stock.symbol, {
        enableRiskFilter,
        riskAppetite,
        portfolioSize,
        diversifyShortlistBySector: false,
      });
      const inside = stock.includeInShortlist === true || (gateRank != null && gateRank <= topN);
      rows.push({
        label: stock.includeInShortlist === true ? "You pinned it" : "Ranked inside your shortlist",
        detail: gateRank != null ? `Ranked ${gateRank}, ${topN} places` : "",
        passes: inside,
      });
    }
    if (riskPasses && limitWatchlistSize && diversifyShortlistBySector) {
      const topN = rankedStockSlotsForTopN(stocks, portfolioSize, {
        riskAppetite,
        guideEtfShareByRisk,
        etfShareMinPctLow,
        etfShareMaxPctLow,
        etfShareMinPctMedium,
        etfShareMaxPctMedium,
        etfShareMinPctHigh,
        etfShareMaxPctHigh,
      });
      const rankUniverse = stocks.map((item) =>
        item.symbol === stock.symbol
          ? { ...item, excludeFromShortlist: false, includeInShortlist: false }
          : item
      );
      const gateRank = rankInTopWatchlist(rankUniverse, stock.symbol, {
        enableRiskFilter,
        riskAppetite,
        portfolioSize,
        diversifyShortlistBySector,
      });
      const rankedInsideSlots = gateRank != null && gateRank <= topN;
      const manualExclusion = stock.excludeFromShortlist === true && rankedInsideSlots;
      const sectorPlacement = topSectorStockStatus(rankUniverse, stock.symbol, {
        enableRiskFilter,
        riskAppetite,
        portfolioSize,
        guideEtfShareByRisk,
        etfShareMinPctLow,
        etfShareMaxPctLow,
        etfShareMinPctMedium,
        etfShareMaxPctMedium,
        etfShareMinPctHigh,
        etfShareMaxPctHigh,
      });
      rows.push({
        label: stock.includeInShortlist === true
          ? "You pinned it"
          : `In the top ${sectorPlacement.cap} for ${sectorPlacement.sector}`,
        detail: gateRank != null ? `Ranked ${gateRank}, ${topN} places` : "",
        passes: limitWatchlistSize
          ? stock.includeInShortlist === true || sectorPlacement.inTop
          : true,
      });
      if (manualExclusion) {
        rows.push({
          label: "You took it off your shortlist",
          detail: "It would qualify by risk and score",
          passes: false,
        });
      }
    }

    if (stock.includeInShortlist === true) {
      rows.push({
        label: "You added it to your shortlist",
        detail: "Uses one place when the shortlist limit is on",
        passes: true,
      });
    }

    if (stock.excludeFromShortlist === true && !rows.some((row) => row.label === "You took it off your shortlist")) {
      rows.push({
        label: "You took it off your shortlist",
        detail: "So it gets no recommendation",
        passes: false,
      });
    }

    return rows;
  }, [diversifyShortlistBySector, enableRiskFilter, etfShareMaxPctHigh, etfShareMaxPctLow, etfShareMaxPctMedium, etfShareMinPctHigh, etfShareMinPctLow, etfShareMinPctMedium, guideEtfShareByRisk, limitWatchlistSize, portfolioSize, riskAppetite, stock, stocks]);
  const shortlistReasons = useMemo(() => {
    if (!stock || isShortlistedForPortfolio) return [];

    const reasons: string[] = [];
    if (!stock.isETF && stock.isVisibleInRisk === false) {
      reasons.push("It does not fit your risk level.");
    } else if (!stock.isETF && stock.excludeFromShortlist !== true && stock.includeInShortlist !== true && limitWatchlistSize && stock.isInWatchlistSize === false) {
      const placement = topSectorStockStatus(stocks, stock.symbol, {
        enableRiskFilter,
        riskAppetite,
        portfolioSize,
        guideEtfShareByRisk,
        etfShareMinPctLow,
        etfShareMaxPctLow,
        etfShareMinPctMedium,
        etfShareMaxPctMedium,
        etfShareMinPctHigh,
        etfShareMaxPctHigh,
      });
      reasons.push(
        diversifyShortlistBySector && !placement.inTop
          ? `It is not in the top ${placement.cap} stocks for ${placement.sector}.`
          : "Your shortlist is full of higher-ranked stocks."
      );
    }
    return reasons;
  }, [diversifyShortlistBySector, enableRiskFilter, etfShareMaxPctHigh, etfShareMaxPctLow, etfShareMaxPctMedium, etfShareMinPctHigh, etfShareMinPctLow, etfShareMinPctMedium, guideEtfShareByRisk, isShortlistedForPortfolio, limitWatchlistSize, portfolioSize, riskAppetite, stock, stocks]);
  const scoreRows = useMemo(() => (stock ? scoreBreakdownRows(stock) : null), [stock]);

  const needsMoatScore = Boolean(stock) && stock?.isETF !== true && stock?.moatScore == null;
  useEffect(() => {
    if (!symbol || !needsMoatScore) return;
    let cancelled = false;
    const cancelVisible = whenTabVisible(() => void createClient()
      .from("ticker_data")
      .select("moat_score")
      .eq("symbol", symbol)
      .maybeSingle()
      .then(({ data }) => {
        if (cancelled || data?.moat_score == null) return;
        const moat = Number(data.moat_score);
        // Loaded data, not an edit.
        if (Number.isFinite(moat)) usePortfolioStore.getState().bulkUpdateStocks([{ symbol, patch: { moatScore: moat } }]);
      }));
    return () => {
      cancelled = true;
      cancelVisible();
    };
  }, [needsMoatScore, symbol]);
  const stockSymbol = stock?.symbol ?? null;
  const stockIsEtf = stock?.isETF === true;
  const aiSentimentScore = stock?.aiSentimentScore;
  const hasAiSentiment = stockIsEtf !== true && aiSentimentScore != null && Number.isFinite(aiSentimentScore) && aiSentimentScore > 0;
  const showAiScore = traderModeEnabled === true && useAISentimentForRecommendations === true;
  const excludeFromShortlist = stock?.excludeFromShortlist ?? false;
  const excludedFromRankedShortlist = excludeFromShortlist && autoShortlistedByRank;
  const includeInShortlist = stock?.includeInShortlist ?? false;
  const heartHeld = (stock?.quantity ?? 0) > 0;
  const heartAppearance = shortlistHeartAppearance({
    pinned: includeInShortlist,
    excluded: excludeFromShortlist,
    autoShortlisted: autoShortlistedByRank,
    shortlisted: !excludeFromShortlist && (includeInShortlist || autoShortlistedByRank),
  });
  useEffect(() => {
    if (!stockSymbol) {
      setAiNewsItems([]);
      setAiNewsLoading(false);
      return;
    }

    let cancelled = false;

    const loadAiNews = async () => {
      setAiNewsLoading(true);
      try {
        const supabase = createClient();

        // Trigger a smart one-symbol refresh first so this panel can show newer headlines.
        // The edge function internally skips heavy work when cached sentiment is still fresh.
        try {
          await supabase.functions.invoke("refresh-ai-sentiment", {
            body: { symbols: [stockSymbol], limit: 1, incremental_news: true },
          });
        } catch (refreshError) {
          console.warn("[stock ai sentiment refresh]", refreshError);
        }

        const { data, error } = await supabase
          .from("ai_sentiment_scores")
          .select("news_sources, last_updated")
          .filter("symbol", "eq", postgrestEqValue(stockSymbol))
          .order("last_updated", { ascending: false })
          .limit(1)
          .maybeSingle();

        if (error) throw error;
        if (!cancelled) {
          setAiNewsItems(normalizeAiNewsItems(data?.news_sources));
        }
      } catch (error) {
        console.warn("[stock ai sentiment news]", error);
        if (!cancelled) setAiNewsItems([]);
      } finally {
        if (!cancelled) setAiNewsLoading(false);
      }
    };

    void loadAiNews();

    return () => {
      cancelled = true;
    };
  }, [stockIsEtf, stockSymbol]);

  const sellTarget = useMemo(() => (stock ? sellTargetFor(stock, etfProfitTarget, stockProfitTarget) : null), [stock, etfProfitTarget, stockProfitTarget]);

  async function optimize() {
    setOptimizationMessage(null);
    const result = await optimizeStock(symbol);
    if (!result.ok) {
      setOptimizationMessage({ failed: true, text: result.error ?? `Unable to optimize ${symbol}.` });
      return;
    }
    const latest = usePortfolioStore.getState().stocks.find((item) => item.symbol === symbol.toUpperCase());
    setOptimizationMessage({
      failed: false,
      text: latest
        ? `Tuned to past prices: ${latest.shortSMA}-day average, buys ${Math.round(latest.dynamicFactor)}% lower.`
        : `Tuned ${symbol.toUpperCase()} to past prices.`,
    });
    await flushCurrentPortfolioSnapshotNow(true);
  }

  function handleExcludeFromShortlistChange(nextValue: boolean) {
    updateStock(symbol, { excludeFromShortlist: nextValue, includeInShortlist: nextValue ? false : includeInShortlist });
    void flushCurrentPortfolioSnapshotNow(true);
  }

  function handleIncludeInShortlistChange(nextValue: boolean) {
    updateStock(symbol, { includeInShortlist: nextValue, excludeFromShortlist: nextValue ? false : excludeFromShortlist });
    void flushCurrentPortfolioSnapshotNow(true);
  }

  const shortlistChange = includeInShortlist
    ? {
        title: `Remove your pin from ${symbol}?`,
        confirm: "Remove pin",
        danger: false,
        message:
          heartHeld && autoShortlistedByRank
            ? "It stays on your shortlist, because it ranks high enough on its own. The heart turns green."
            : heartHeld
              ? "You added it yourself. Without the pin, this holding comes off your shortlist and the heart gets a slash."
              : "You added it yourself. Without the pin, it stays only if it ranks high enough on its own. The heart then turns green, or gets a slash if it does not.",
        apply: () => handleIncludeInShortlistChange(false),
      }
    : excludedFromRankedShortlist
      ? {
          title: `Put ${symbol} back on your shortlist?`,
          confirm: "Put back",
          danger: false,
          message: "It ranks high enough on its own. You took it off before. The heart turns green again.",
          apply: () => handleExcludeFromShortlistChange(false),
        }
      : autoShortlistedByRank
        ? {
            title: `Take ${symbol} off your shortlist?`,
            confirm: "Take off",
            danger: true,
            message: heartHeld
              ? "You hold it, so its recommendations stop too, including sell and trim. It stays off until you put it back, and the heart turns blue with a slash."
              : "It stays off until you put it back, even if it ranks high enough. The heart turns blue with a slash.",
            apply: () => handleExcludeFromShortlistChange(true),
          }
        : {
            title: `Add ${symbol} to your shortlist?`,
            confirm: "Add to shortlist",
            danger: false,
            message: "It stays there whatever its rank, and uses one place when your shortlist has a limit. The heart turns blue.",
            apply: () => handleIncludeInShortlistChange(true),
          };

  /** Admin only. Changes the fund flag for every account. */
  async function setEtf(next: boolean) {
    setEtfSaving(true);
    setEtfError(null);
    const supabase = createClient();
    const { data: authData } = await supabase.auth.getUser();
    if (!isWebsiteAdminEmail(authData.user?.email)) {
      setEtfError("Only an admin account can change this.");
      setEtfSaving(false);
      return;
    }
    const { error } = await supabase.functions.invoke("set-ticker-etf", { body: { symbol, is_etf: next } });
    if (error) setEtfError(error.message || "The server rejected the change.");
    else updateStock(symbol, { isETF: next });
    setEtfSaving(false);
  }

  return {
    stock,
    stocks,
    openLots: lotSummary.openLots,
    soldLots: lotSummary.soldLots,
    points: pointsWithToday,
    historyLoading: histLoading,
    historyError: histError,
    closesCount: closes.length,
    movingAverage: smaForSnapshot,
    selectedTarget,
    sellTarget,
    rec,
    recommendationGroups: recommendationDecisionGroups,
    checksPassed: recommendationActionFactors.filter((factor) => factor.passes).length,
    checksTotal: recommendationActionFactors.length,
    outlook: { on: useMarketRegimeCashTilt === true, cashPct: cashSharePctInvested, targetPct: marketOutlookCashTargetPct },
    shortlist: {
      getsRecommendations: isShortlistedForPortfolio,
      pinned: includeInShortlist,
      excluded: excludeFromShortlist,
      ranked: autoShortlistedByRank,
      appearance: heartAppearance,
      held: heartHeld,
      checks: shortlistFactors,
      reasons: shortlistReasons,
      change: shortlistChange,
    },
    scoreRows,
    sentiment: showAiScore && hasAiSentiment ? (aiSentimentScore ?? null) : null,
    showAiScore,
    news: aiNewsItems,
    newsLoading: aiNewsLoading,
    optimize,
    optimizing,
    optimizationMessage,
    etf: { isAdmin, saving: etfSaving, error: etfError, set: setEtf },
    settings: { etfProfitTarget, stockProfitTarget, portfolioSize, limitWatchlistSize },
    updateStock,
  };
}
