"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Heart, Info, Pencil, PlusCircle, RefreshCw, Settings, X, XCircle } from "lucide-react";
import {
  analystTargetSourceLabel,
  computeRecommendationFactors,
  dividendYieldPercent,
  payoutRatioDecimal,
  rankInTopWatchlist,
  preferredSymbolsForShortlistIndicator,
  rankedStockSlotsForTopN,
  snapshotSectorDisplay,
  topSectorStockStatus,
  selectedAnalystTarget,
  scoreBreakdownRows,
  sentimentLabelForScore,
  applyLossRotationTowardShortlist,
  offloadHoldingOutsideShortlistIfNeeded,
  applyOutlookCashRaise,
} from "@/lib/ios-recommendation";
import { analystTargetUpsidePct, formatScore, formatUpsidePct } from "@/lib/marketFormat";
import { effectiveOutlookCashTargetPct } from "@/lib/market-outlook";
import { formatNewsRelativeDate, parseNewsPublishedAt, sentimentDotClass, type NewsSourceRow } from "@/lib/news-feed";
import { buildRecommendation, recommendationActionDisplay } from "@/lib/recommendation";
import { activeHoldingAccountNames, cashEquivalentShareOfInvestedPct, retirementCashAvailable } from "@/lib/cash-accounts";
import { deduplicatedProfiles, loadSavedProfiles, upsertProfile } from "@/lib/account-profiles";
import { formatCompactCurrency, formatCurrency, formatDecimal, formatNumberMax2, formatPercent } from "@/lib/numberFormat";
import { safeHttpUrlForHref } from "@/lib/safe-external-url";
import { postgrestEqValue } from "@/lib/postgrest-symbol";
import { createClient } from "@/lib/supabase/client";
import { isWebsiteAdminEmail } from "@/lib/subscription-limits";
import { flushCurrentPortfolioSnapshotNow } from "@/lib/portfolio-snapshot-client";
import { usePortfolioStore, type StockHolding } from "@/store/portfolioStore";
import { useSupabaseStockHistory } from "@/hooks/useSupabaseStockHistory";
import { appendOrReplaceIntradayPricePoint, lastSma } from "@/lib/stock-chart";
import { appCtaButton } from "@/lib/appCtaClasses";
import { cn } from "@/lib/utils";
import { AppModal, ModalSection } from "@/components/ui/AppModal";
import { StockHistoricalChart } from "./StockHistoricalChart";
import { StockStrategyModal } from "./StockStrategyModal";

function formatDateLabel(value: string | undefined): string {
  if (!value) return "Unknown";

  const trimmed = value.trim();
  const isoMatch = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    const middayUtc = Date.UTC(year, month - 1, day, 12, 0, 0);
    const offsetMinutes = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      timeZoneName: "shortOffset",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).formatToParts(new Date(middayUtc)).find((part) => part.type === "timeZoneName")?.value ?? "GMT";
    const offsetMatch = offsetMinutes.match(/GMT([+-])(\d{1,2})(?::?(\d{2}))?/);
    const sign = offsetMatch?.[1] === "-" ? -1 : 1;
    const hours = Number(offsetMatch?.[2] ?? 0);
    const minutes = Number(offsetMatch?.[3] ?? 0);
    const etDate = new Date(middayUtc - sign * (hours * 60 + minutes) * 60 * 1000);
    return etDate.toLocaleDateString("en-US", {
      timeZone: "America/New_York",
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  }

  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) return value;

  return new Date(ms).toLocaleDateString("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatScoreDisplay(score: number | undefined | null): string {
  return formatScore(score);
}

function isInsufficientHistoryComment(comment: string | undefined): boolean {
  return (comment ?? "").toLowerCase().startsWith("insufficient historical data");
}

function recommendationTone(action: string | undefined): string {
  const normalized = action?.toUpperCase() ?? "";
  if (normalized === "SELL") return "border-red-600/25 bg-red-600/12 text-red-700 dark:border-red-300/30 dark:bg-red-400/18 dark:text-red-200";
  if (normalized === "REDUCE") return "border-amber-500/30 bg-amber-500/14 text-amber-800 dark:text-amber-200";
  if (normalized.startsWith("WAIT")) return "border-border/80 bg-background/75 text-subtle dark:border-white/[0.08] dark:bg-white/[0.05]";
  return "border-emerald-500/30 bg-emerald-500/14 text-emerald-700 dark:text-emerald-300";
}

function recommendationTextTone(action: string | undefined): string {
  const normalized = action?.toUpperCase() ?? "";
  if (normalized === "SELL") return "text-red-700 dark:text-red-200";
  if (normalized === "REDUCE") return "text-amber-800 dark:text-amber-200";
  if (normalized.startsWith("WAIT")) return "text-subtle";
  return "text-emerald-700 dark:text-emerald-300";
}

function valueTone(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value) || value === 0) return "text-foreground";
  return value > 0 ? "text-primary" : "text-error";
}

function analystRatingTone(value: string | null | undefined): string {
  const rating = typeof value === "string" ? Number.parseFloat(value) : Number.NaN;
  if (!Number.isFinite(rating)) return "text-foreground";
  if (rating >= 4.5) return "text-emerald-600 dark:text-emerald-400";
  if (rating >= 4.0) return "text-emerald-600/90 dark:text-emerald-300";
  if (rating >= 3.5) return "text-primary dark:text-primary";
  if (rating >= 3.0) return "text-amber-600 dark:text-amber-300";
  if (rating >= 2.5) return "text-red-600/85 dark:text-red-300";
  return "text-red-600 dark:text-red-400";
}

function scoreTone(score: number | null | undefined): string {
  if (score == null || !Number.isFinite(score)) return "text-foreground";
  if (score >= 90) return "text-emerald-600 dark:text-emerald-400";
  if (score >= 80) return "text-emerald-600/90 dark:text-emerald-300";
  if (score >= 70) return "text-primary dark:text-primary";
  if (score >= 60) return "text-amber-600 dark:text-amber-300";
  if (score >= 50) return "text-red-600/85 dark:text-red-300";
  return "text-red-600 dark:text-red-400";
}

function sentimentTone(score: number | null | undefined): string {
  if (score == null || !Number.isFinite(score)) return "text-foreground";
  if (score >= 70) return "text-emerald-600 dark:text-emerald-400";
  if (score >= 55) return "text-primary dark:text-primary";
  if (score >= 45) return "text-foreground";
  if (score >= 30) return "text-amber-600 dark:text-amber-300";
  return "text-red-600 dark:text-red-400";
}

function sentimentFill(score: number | null | undefined): string {
  if (score == null || !Number.isFinite(score)) return "bg-border";
  if (score >= 70) return "bg-emerald-500";
  if (score >= 55) return "bg-primary";
  if (score >= 45) return "bg-slate-400 dark:bg-slate-500";
  if (score >= 30) return "bg-amber-500";
  return "bg-red-500";
}

type Props = {
  symbol: string;
  embedded?: boolean;
  onClose?: () => void;
  showBackLink?: boolean;
};

type StockSentimentNewsItem = {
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

type SavedTradeAccountProfile = {
  name: string;
  isRetirementAccount: boolean | null;
};

const NEW_PROFILE_VALUE = "__new__";
const SHARE_FRACTION_TOLERANCE = 0.000001;

function plainShareQuantity(value: number): string {
  if (!Number.isFinite(value)) return "";
  return String(Number(value.toFixed(8)));
}

function loadSavedTradeAccountProfiles(): SavedTradeAccountProfile[] {
  return loadSavedProfiles();
}

function SectionCard({
  title,
  description,
  children,
  compact,
}: {
  title: React.ReactNode;
  description?: string;
  children: React.ReactNode;
  compact?: boolean;
}) {
  return (
    <section
      className={cn(
        "border border-border/80 bg-background/70 shadow-sm backdrop-blur-[1px] dark:border-white/[0.08] dark:bg-white/[0.04]",
        compact ? "rounded-xl p-3" : "rounded-[1.15rem] p-3"
      )}
    >
      <div className={cn("border-b border-border/60 dark:border-white/[0.06]", compact ? "pb-2" : "pb-2")}>
        <h3 className={cn("font-semibold text-foreground", compact ? "text-sm" : "text-base")}>{title}</h3>
        {description ? (
          <p className={cn("mt-1 text-subtle", compact ? "line-clamp-2 text-xs leading-snug" : "text-xs leading-snug")}>
            {description}
          </p>
        ) : null}
      </div>
      <div className={compact ? "pt-3" : "pt-2.5"}>{children}</div>
    </section>
  );
}

type DetailField = {
  label: string;
  value: React.ReactNode;
  detail?: React.ReactNode;
  valueClassName?: string;
  fullWidth?: boolean;
};

function DetailFieldGrid({
  items,
  compact,
  columns = 2,
}: {
  items: DetailField[];
  compact?: boolean;
  columns?: 2 | 3 | 4;
}) {
  const gridColumnsClass =
    columns === 4
      ? "sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
      : columns === 3
        ? "sm:grid-cols-2 xl:grid-cols-3"
        : "sm:grid-cols-2";
  const fullWidthClass =
    columns === 4
      ? "sm:col-span-2 lg:col-span-3 xl:col-span-4"
      : columns === 3
        ? "sm:col-span-2 xl:col-span-3"
        : "sm:col-span-2";

  return (
    <dl className={cn("grid gap-x-4 gap-y-2", gridColumnsClass)}>
      {items.map((item, index) => (
        <div
          key={`${item.label}-${index}`}
          className={cn(
            "border-b border-border/50 pb-2 last:border-b-0 dark:border-white/[0.06]",
            item.fullWidth ? fullWidthClass : ""
          )}
        >
          <dt className={cn("font-semibold uppercase tracking-[0.12em] text-subtle", compact ? "text-[9px]" : "text-[11px]")}>
            {item.label}
          </dt>
          <dd className={cn("mt-1 font-medium tabular-nums text-foreground", compact ? "text-sm" : "text-base", item.valueClassName)}>
            {item.value}
          </dd>
          {item.detail ? (
            <p className={cn("mt-0.5 text-subtle", compact ? "text-[10px] leading-snug" : "text-xs leading-relaxed")}>
              {item.detail}
            </p>
          ) : null}
        </div>
      ))}
    </dl>
  );
}

export function StockDetailExpandPanel({ symbol, embedded, onClose, showBackLink }: Props) {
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
  const recordTrade = usePortfolioStore((s) => s.recordTrade);
  const editOpenLot = usePortfolioStore((s) => s.editOpenLot);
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

  const [strategyOpen, setStrategyOpen] = useState(false);
  const [shortlistConfirmOpen, setShortlistConfirmOpen] = useState(false);
  const [tradeModalOpen, setTradeModalOpen] = useState(false);
  const [editingLotId, setEditingLotId] = useState<string | null>(null);
  const [tradeSide, setTradeSide] = useState<"BUY" | "SELL">("BUY");
  const [sellAccount, setSellAccount] = useState("");
  const [tradeError, setTradeError] = useState<string | null>(null);
  const [qty, setQty] = useState("");
  const [price, setPrice] = useState("");
  const [tradeDate, setTradeDate] = useState(new Date().toISOString().slice(0, 10));
  const [savedTradeProfiles, setSavedTradeProfiles] = useState<SavedTradeAccountProfile[]>([]);
  const [selectedTradeProfile, setSelectedTradeProfile] = useState(NEW_PROFILE_VALUE);
  const [tradeAccountName, setTradeAccountName] = useState("");
  const [tradeAccountType, setTradeAccountType] = useState<"unknown" | "retirement" | "taxable">("unknown");
  const [lotDate, setLotDate] = useState("");
  const [lotQuantity, setLotQuantity] = useState("");
  const [lotPrice, setLotPrice] = useState("");
  const [lotAccount, setLotAccount] = useState("");
  const [lotAccountType, setLotAccountType] = useState<"unknown" | "retirement" | "taxable">("unknown");
  const [aiNewsItems, setAiNewsItems] = useState<StockSentimentNewsItem[]>([]);
  const [aiNewsLoading, setAiNewsLoading] = useState(false);
  const [optimizationMessage, setOptimizationMessage] = useState<string | null>(null);
  const [flowChartOpen, setFlowChartOpen] = useState(false);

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
    if (!stock) {
      return {
        openLots,
        soldLots,
      };
    }

    return {
      openLots,
      soldLots,
    };
  }, [lots, stock]);
  const lotHistoryRows = useMemo(() => {
    const opens = lotSummary.openLots.map((lot) => ({
      kind: "open" as const,
      date: lot.purchaseDate,
      lot,
    }));
    const sold = lotSummary.soldLots.map((lot, index) => ({
      kind: "sold" as const,
      date: lot.saleDate,
      lot,
      index,
    }));
    return [...opens, ...sold].sort((a, b) => b.date.localeCompare(a.date));
  }, [lotSummary]);
  const shouldScrollLots = lotHistoryRows.length > 4;
  const editingLot = useMemo(
    () => lotSummary.openLots.find((lot) => lot.id === editingLotId) ?? null,
    [editingLotId, lotSummary.openLots]
  );
  const sellAccounts = useMemo(() => {
    const grouped = new Map<string, { name: string; quantity: number }>();
    for (const lot of lotSummary.openLots) {
      const name = lot.account?.trim() || "Default Account";
      const key = name.toLowerCase();
      const current = grouped.get(key);
      grouped.set(key, { name: current?.name ?? name, quantity: (current?.quantity ?? 0) + lot.quantity });
    }
    return [...grouped.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [lotSummary.openLots]);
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
          comments: "Loading historical data for recommendation…",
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
    marketOutlook?.label,
    marketOutlook?.preferCash,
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
          label: "Because either you are holding a position of this stock",
          detail: stock.quantity > 0 ? "Yes" : "No",
          passes: stock.quantity > 0,
        },
        {
          label: "ETF handling",
          detail: limitWatchlistSize && diversifyShortlistBySector
            ? "ETFs always stay on the shortlist. Sector-focused ETFs count toward that sector's 25% cap."
            : "ETFs are always included for recommendations regardless of filters",
          passes: true,
        },
      ];
      if (limitWatchlistSize && diversifyShortlistBySector) {
        const sectorLabel = snapshotSectorDisplay(stock);
        rows.push({
          label: "Sector mix (25% cap)",
          detail:
            sectorLabel === "Not sector-focused" || sectorLabel === "—"
              ? "Broad ETF; not counted toward the sector cap"
              : `Sector-focused ETF; counts toward ${sectorLabel}`,
          passes: true,
        });
      }

      if (stock.excludeFromShortlist === true) {
        rows.push({
          label: "User override: Excluded from shortlist",
          detail: "You excluded this stock — no recommendations generated",
          passes: false,
        });
      }

      return rows;
    }

    const riskPasses = stock.isVisibleInRisk === true;
    const rows = [
      {
        label: "Because either you are holding a position of this stock",
        detail: stock.quantity > 0 ? "Yes" : "No",
        passes: stock.quantity > 0,
      },
    ];
    if (enableRiskFilter) {
      rows.push({
        label: `${riskAppetite} Risk Appetite Filter`,
        detail: riskPasses ? "Passes" : "Filtered",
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
        label: stock.includeInShortlist === true ? "Pinned on the shortlist" : "Inside the shortlist slots",
        detail: inside ? "Yes" : "No",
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
          ? "Pinned on the shortlist, same as a ranked name"
          : `In top ${sectorPlacement.cap} stocks for ${sectorPlacement.sector}`,
        detail: limitWatchlistSize ? "" : "Limit disabled",
        passes: limitWatchlistSize
          ? stock.includeInShortlist === true || sectorPlacement.inTop
          : true,
      });
      if (manualExclusion) {
        rows.push({
          label: "Excluded by manual override",
          detail: "You removed this name after risk and score had shortlisted it",
          passes: false,
        });
      }
    }

    if (stock.includeInShortlist === true) {
      rows.push({
        label: "User override: Included in shortlist",
        detail: "Pinned in Top N — uses one stock slot when the shortlist limit is on",
        passes: true,
      });
    }

    if (stock.excludeFromShortlist === true && !rows.some((row) => row.label === "Excluded by manual override")) {
      rows.push({
        label: "User override: Excluded from shortlist",
        detail: "You excluded this stock — no recommendations generated",
        passes: false,
      });
    }

    return rows;
  }, [diversifyShortlistBySector, enableRiskFilter, etfShareMaxPctHigh, etfShareMaxPctLow, etfShareMaxPctMedium, etfShareMinPctHigh, etfShareMinPctLow, etfShareMinPctMedium, guideEtfShareByRisk, limitWatchlistSize, portfolioSize, riskAppetite, stock, stocks]);
  const shortlistReasons = useMemo(() => {
    if (!stock || isShortlistedForPortfolio) return [];

    const reasons: string[] = [];
    if (!stock.isETF && stock.isVisibleInRisk === false) {
      reasons.push("Does not meet the current risk appetite criteria.");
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
          ? `Not in the top ${placement.cap} stocks for ${placement.sector}.`
          : "Outside the shortlist slots."
      );
    }
    return reasons;
  }, [diversifyShortlistBySector, enableRiskFilter, etfShareMaxPctHigh, etfShareMaxPctLow, etfShareMaxPctMedium, etfShareMinPctHigh, etfShareMinPctLow, etfShareMinPctMedium, guideEtfShareByRisk, isShortlistedForPortfolio, limitWatchlistSize, portfolioSize, riskAppetite, stock, stocks]);
  const scoreRows = useMemo(() => (stock ? scoreBreakdownRows(stock) : null), [stock]);

  useEffect(() => {
    if (!symbol || !stock || stock.isETF === true || stock.moatScore != null) return;
    let cancelled = false;
    const supabase = createClient();
    void supabase
      .from("ticker_data")
      .select("moat_score")
      .eq("symbol", symbol)
      .maybeSingle()
      .then(({ data }) => {
        if (cancelled || data?.moat_score == null) return;
        const moat = Number(data.moat_score);
        if (Number.isFinite(moat)) updateStock(symbol, { moatScore: moat });
      });
    return () => {
      cancelled = true;
    };
  }, [stock, symbol, updateStock]);
  const dense = Boolean(embedded);
  const stockSymbol = stock?.symbol ?? null;
  const stockIsEtf = stock?.isETF === true;
  const aiSentimentScore = stock?.aiSentimentScore;
  const hasAiSentiment = stockIsEtf !== true && aiSentimentScore != null && Number.isFinite(aiSentimentScore) && aiSentimentScore > 0;
  const showAiScore = traderModeEnabled === true && useAISentimentForRecommendations === true;
  const excludeFromShortlist = stock?.excludeFromShortlist ?? false;
  const excludedFromRankedShortlist = excludeFromShortlist && autoShortlistedByRank;
  const includeInShortlist = stock?.includeInShortlist ?? false;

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
            body: { symbols: [stockSymbol], limit: 1 },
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

  useEffect(() => {
    if (!tradeModalOpen) return;

    const saved = loadSavedTradeAccountProfiles();
    const holdingNames = activeHoldingAccountNames(lotsBySymbol, fixedIncomeByAccount);
    const nextProfiles = deduplicatedProfiles(
      saved,
      holdingNames
    ).map((profile) => {
      const match = saved.find((item) => item.name.toLowerCase() === profile.name.toLowerCase());
      return {
        name: profile.name,
        isRetirementAccount: match?.isRetirementAccount ?? profile.isRetirementAccount ?? null,
      };
    });
    setSavedTradeProfiles(nextProfiles);
    setSelectedTradeProfile(NEW_PROFILE_VALUE);
    setTradeAccountName("");
    setTradeAccountType("unknown");
    setTradeDate(new Date().toISOString().slice(0, 10));
    setQty("");
    setPrice("");
  }, [tradeModalOpen]);

  useEffect(() => {
    if (selectedTradeProfile === NEW_PROFILE_VALUE) return;
    const profile = savedTradeProfiles.find((item) => item.name === selectedTradeProfile);
    if (!profile) return;
    setTradeAccountName(profile.name);
    setTradeAccountType(
      profile.isRetirementAccount == null
        ? "unknown"
        : profile.isRetirementAccount
          ? "retirement"
          : "taxable"
    );
  }, [savedTradeProfiles, selectedTradeProfile]);

  if (!stock) {
    return (
      <div className={`border-border bg-muted/30 px-4 py-6 text-sm text-subtle ${embedded ? "border-t" : ""}`}>
        {showBackLink && (
          <Link href="/portfolio" className="mb-2 inline-block text-primary hover:underline">
            ← Portfolio
          </Link>
        )}
        <p>No data for {symbol}. Add it from Portfolio or import.</p>
      </div>
    );
  }

  const last = stock.lastPrice ?? 0;
  const hasPosition = stock.quantity > 0;
  const positionValue = stock.quantity * last;
  const unrealized = positionValue - stock.quantity * stock.averageCost;
  const unrealizedPct = stock.quantity * stock.averageCost > 0 ? (unrealized / (stock.quantity * stock.averageCost)) * 100 : 0;

  function inputDateValue(value: string | undefined) {
    if (!value) return new Date().toISOString().slice(0, 10);
    const parsed = Date.parse(value);
    if (!Number.isFinite(parsed)) return new Date().toISOString().slice(0, 10);
    return new Date(parsed).toISOString().slice(0, 10);
  }

  function openLotEditor(lot: (typeof lotSummary.openLots)[number]) {
    setEditingLotId(lot.id);
    setLotDate(inputDateValue(lot.purchaseDate));
    setLotQuantity(plainShareQuantity(lot.quantity));
    setLotPrice(String(lot.costBasis.toFixed(2)));
    setLotAccount(lot.account ?? "");
    setLotAccountType(
      lot.isRetirementAccount == null
        ? "unknown"
        : lot.isRetirementAccount
          ? "retirement"
          : "taxable"
    );
  }

  function closeLotEditor() {
    setEditingLotId(null);
    setLotDate("");
    setLotQuantity("");
    setLotPrice("");
    setLotAccount("");
    setLotAccountType("unknown");
  }

  function saveLotEdit() {
    if (!editingLot) return;
    const nextQty = Number.parseFloat(lotQuantity);
    const nextPrice = Number.parseFloat(lotPrice);
    if (!lotDate || !Number.isFinite(nextQty) || nextQty <= 0 || !Number.isFinite(nextPrice) || nextPrice <= 0) {
      return;
    }

    editOpenLot(symbol, editingLot.id, {
      purchaseDate: lotDate,
      quantity: nextQty,
      costBasis: nextPrice,
      account: editingLot.account?.trim() || "",
      isRetirementAccount: editingLot.isRetirementAccount ?? null,
    });
    void flushCurrentPortfolioSnapshotNow(true);
    closeLotEditor();
  }

  function applyTrade() {
    if (!stock) return;
    setTradeError(null);

    const enteredQty = Number.parseFloat(qty);
    const enteredPrice = Number.parseFloat(price);
    if (!Number.isFinite(enteredQty) || enteredQty <= 0 || !Number.isFinite(enteredPrice) || enteredPrice <= 0 || !tradeDate) {
      setTradeError("Enter a valid quantity, price, and date.");
      return;
    }

    const normalizedQty = Math.abs(enteredQty);
    if (normalizedQty <= 0) return;

    if (tradeSide === "SELL") {
      const account = sellAccounts.find((item) => item.name === sellAccount) ?? (sellAccounts.length === 1 ? sellAccounts[0] : undefined);
      if (!account) {
        setTradeError(sellAccounts.length === 0 ? "No open lots to sell." : "Select the account to sell from.");
        return;
      }
      if (normalizedQty - account.quantity > SHARE_FRACTION_TOLERANCE) {
        setTradeError(`Sell quantity cannot exceed ${formatNumberMax2(account.quantity)} shares in ${account.name}.`);
        return;
      }
      recordTrade(symbol, "SELL", normalizedQty, enteredPrice, tradeDate, {
        account: account.name,
      });
    } else {
      if (selectedTradeProfile === NEW_PROFILE_VALUE && !tradeAccountName.trim()) {
        setTradeError("Account/Profile is required.");
        return;
      }
      if (tradeAccountType === "unknown") {
        setTradeError("Select account type: Retirement or Taxable.");
        return;
      }
      const retirementFlag = tradeAccountType === "retirement";
      const rawAccount =
        selectedTradeProfile === NEW_PROFILE_VALUE
          ? tradeAccountName.trim()
          : tradeAccountName.trim() || selectedTradeProfile;
      const canonicalAccountName = upsertProfile(
        rawAccount,
        retirementFlag,
        savedTradeProfiles.map((profile) => profile.name)
      );
      if (selectedTradeProfile === NEW_PROFILE_VALUE && canonicalAccountName) {
        setTradeAccountName(canonicalAccountName);
      }
      recordTrade(symbol, "BUY", normalizedQty, enteredPrice, tradeDate, {
        account: canonicalAccountName || undefined,
        isRetirementAccount: retirementFlag,
      });
    }
    void flushCurrentPortfolioSnapshotNow(true);
    setTradeModalOpen(false);
    setTradeSide("BUY");
    setSellAccount("");
    setTradeError(null);
    setQty("");
    setPrice("");
    setTradeDate(new Date().toISOString().slice(0, 10));
    setSelectedTradeProfile(NEW_PROFILE_VALUE);
    setTradeAccountName("");
    setTradeAccountType("unknown");
  }

  async function handleOptimize() {
    setOptimizationMessage(null);
    const result = await optimizeStock(symbol);
    if (!result.ok) {
      setOptimizationMessage(result.error ?? `Unable to optimize ${symbol}.`);
      return;
    }
    const latest = usePortfolioStore.getState().stocks.find((item) => item.symbol === symbol.toUpperCase());
    const confirmationMessage = latest
      ? `Optimization completed for ${symbol.toUpperCase()}.\nSMA: ${latest.shortSMA} days • Rebuy factor: ${Math.round(latest.dynamicFactor)}%`
      : `Optimization completed for ${symbol.toUpperCase()}.`;
    setOptimizationMessage("Parameters optimized from historical data.");
    window.alert(confirmationMessage);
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

  const shortlistHeartCanToggle = Boolean(stock) && stock?.symbol !== "$CASH";
  const holdingBlocksShortlistRemoval =
    (stock?.quantity ?? 0) > 0 &&
    !excludeFromShortlist &&
    !includeInShortlist &&
    autoShortlistedByRank;
  const shortlistStatusTitle = includeInShortlist
    ? "You Shortlisted"
    : excludeFromShortlist
      ? "Excluded"
      : autoShortlistedByRank
        ? "App Shortlisted"
        : "Not Shortlisted";
  const shortlistStatusClass = includeInShortlist || excludeFromShortlist
    ? "text-blue-600 dark:text-blue-400"
    : autoShortlistedByRank
      ? "text-emerald-600 dark:text-emerald-400"
      : "text-foreground dark:text-white";
  const shortlistActionTitle = includeInShortlist
    ? "Remove from shortlist"
    : excludeFromShortlist
      ? "Add to Shortlist"
      : autoShortlistedByRank
        ? holdingBlocksShortlistRemoval
          ? null
          : "Remove from shortlist"
        : "Add to Shortlist";

  const shortlistConfirmCopy = holdingBlocksShortlistRemoval
    ? {
        title: "Holding stays shortlisted",
        message: `${symbol} is a holding. Removing it from the shortlist would stop its recommendations, including SELL and REDUCE. This action is not allowed.`,
      }
    : includeInShortlist
      ? {
          title: "Remove shortlist pin?",
          message:
            (stock?.quantity ?? 0) > 0 && autoShortlistedByRank
              ? `${symbol} stays on the shortlist from risk and score. Removing the pin turns the heart green.`
              : (stock?.quantity ?? 0) > 0
                ? `${symbol} was pinned. Removing the pin takes this holding off the shortlist. The heart turns grey to show it is a holding outside the shortlist.`
                : `${symbol} was pinned. Removing the pin lets risk and score decide. If it still qualifies, the heart stays green. If it does not, the heart uses the normal text color.`,
        }
      : excludedFromRankedShortlist
        ? {
            title: "Allow shortlisting again?",
            message: `${symbol} was shortlisted by risk and score, then excluded. Allowing it again puts it back on that shortlist, and the heart turns green.`,
          }
        : autoShortlistedByRank
          ? {
              title: "Remove from shortlist?",
              message: `${symbol} is on the shortlist from risk and score. Excluding it keeps it out until you allow it again, and the heart becomes a blue outline with a slash. This is saved with your portfolio.`,
            }
          : {
              title: "Pin into shortlist?",
              message: `Pinning adds ${symbol} to the shortlist. The heart turns blue, and the pin uses one stock slot when the shortlist limit is on.`,
            };

  function applyShortlistHeartToggle() {
    if (holdingBlocksShortlistRemoval) {
      setShortlistConfirmOpen(false);
      return;
    }
    if (includeInShortlist) handleIncludeInShortlistChange(false);
    else if (excludedFromRankedShortlist) handleExcludeFromShortlistChange(false);
    else if (autoShortlistedByRank) handleExcludeFromShortlistChange(true);
    else handleIncludeInShortlistChange(true);
    setShortlistConfirmOpen(false);
  }

  return (
    <div
      className={cn(
        "relative flex h-full max-h-full min-h-0 flex-1 flex-col overflow-hidden text-foreground",
        embedded
          ? "border-t border-border/70 bg-transparent"
          : "rounded-[1.4rem] border border-border/80 bg-elevated shadow-[0_22px_60px_-46px_rgba(15,23,42,0.55)] dark:border-white/[0.08]"
      )}
    >
      {/* Header */}
      <div
        className={cn(
          "relative border-b border-border/70 dark:border-white/[0.08]",
          dense ? "px-3 py-3" : "px-4 py-3.5 sm:px-5 sm:py-4"
        )}
      >
        <div className={cn("grid items-stretch gap-3", dense ? "grid-cols-1" : "lg:grid-cols-[minmax(0,1.2fr)_minmax(18rem,0.95fr)] lg:gap-3")}>
          <div className="min-w-0">
            {showBackLink && (
              <Link
                href="/portfolio"
                className={cn("mb-2 inline-block font-medium text-primary hover:underline", dense ? "text-xs" : "text-sm")}
              >
                ← Portfolio
              </Link>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={cn(
                  "inline-flex rounded-full border px-2.5 py-1 font-semibold uppercase tracking-[0.18em] text-subtle",
                  dense ? "text-[9px]" : "text-[10px]",
                  hasPosition ? "border-primary/20 bg-primary/10" : "border-border/70 bg-background/60 dark:border-white/[0.08] dark:bg-white/[0.04]"
                )}
              >
                {hasPosition ? "Holding" : "Watchlist"}
              </span>
            </div>
            <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <button
                type="button"
                className={cn(
                  "relative inline-flex items-center self-center",
                  includeInShortlist || excludedFromRankedShortlist
                    ? "text-blue-600"
                    : autoShortlistedByRank && !includeInShortlist
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-foreground dark:text-white",
                  shortlistHeartCanToggle ? "cursor-pointer" : "cursor-default"
                )}
                title={
                  excludedFromRankedShortlist
                    ? "Blue heart with a slash. You excluded a name that risk and score had shortlisted."
                    : includeInShortlist
                      ? (stock.quantity ?? 0) > 0 && autoShortlistedByRank
                        ? "Blue heart. Pinned on the shortlist. Risk and score would still shortlist this holding, so the pin can be removed."
                        : (stock.quantity ?? 0) > 0
                          ? "Blue heart. Pinned on the shortlist. Removing the pin takes this holding off the shortlist, and the heart turns grey."
                          : "Blue heart. Pinned on the shortlist."
                      : autoShortlistedByRank
                        ? (stock.quantity ?? 0) > 0
                          ? "Green filled heart. Shortlisted by risk and score."
                          : "Green outline. Shortlisted by risk and score."
                        : (stock.quantity ?? 0) > 0
                          ? "Filled heart in the normal text color. This holding is outside the shortlist and is not pinned."
                          : "Outline heart in the normal text color. Not shortlisted."
                }
                aria-label={
                  excludedFromRankedShortlist
                    ? "Blue heart with a slash. You excluded a name that risk and score had shortlisted."
                    : includeInShortlist
                      ? (stock.quantity ?? 0) > 0 && autoShortlistedByRank
                        ? "Blue heart. Pinned on the shortlist. Risk and score would still shortlist this holding, so the pin can be removed."
                        : (stock.quantity ?? 0) > 0
                          ? "Blue heart. Pinned on the shortlist. Removing the pin takes this holding off the shortlist, and the heart turns grey."
                          : "Blue heart. Pinned on the shortlist."
                      : autoShortlistedByRank
                        ? (stock.quantity ?? 0) > 0
                          ? "Green filled heart. Shortlisted by risk and score."
                          : "Green outline. Shortlisted by risk and score."
                        : (stock.quantity ?? 0) > 0
                          ? "Filled heart in the normal text color. This holding is outside the shortlist and is not pinned."
                          : "Outline heart in the normal text color. Not shortlisted."
                }
                onClick={() => {
                  if (shortlistHeartCanToggle) setShortlistConfirmOpen(true);
                }}
              >
                <Heart
                  className={cn(
                    dense ? "h-5 w-5" : "h-7 w-7",
                    !excludedFromRankedShortlist && (stock.quantity ?? 0) > 0 && "fill-current"
                  )}
                />
                {excludedFromRankedShortlist ? (
                  <span className="pointer-events-none absolute left-1/2 top-1/2 h-[2px] w-[130%] -translate-x-1/2 -translate-y-1/2 rotate-[-35deg] bg-current" />
                ) : null}
              </button>
              <h2
                className={cn(
                  "font-bold tracking-tight",
                  dense ? "text-2xl" : "text-[2.4rem] leading-none",
                  includeInShortlist || excludedFromRankedShortlist
                    ? "text-blue-600"
                    : autoShortlistedByRank && !includeInShortlist
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-foreground dark:text-white"
                )}
              >
                {stock.symbol}
              </h2>
              {stock.name ? (
                <span
                  className={cn("max-w-full truncate text-foreground/70", dense ? "max-w-[min(100%,16rem)] text-xs" : "text-lg")}
                  title={stock.name}
                >
                  {stock.name}
                </span>
              ) : null}
            </div>
            {shortlistHeartCanToggle ? (
              <div className="mt-1 flex flex-wrap items-baseline gap-x-1">
                <span
                  className={cn(
                    "font-semibold",
                    dense ? "text-[10px]" : "text-[11px]",
                    shortlistStatusClass
                  )}
                >
                  {shortlistStatusTitle}
                </span>
                {shortlistActionTitle ? (
                  <>
                    <span
                      className={cn(
                        "font-semibold",
                        dense ? "text-[10px]" : "text-[11px]",
                        shortlistStatusClass
                      )}
                    >
                      :
                    </span>
                    <button
                      type="button"
                      className={cn(
                        "font-medium text-blue-600 hover:underline dark:text-blue-400",
                        dense ? "text-[11px]" : "text-xs"
                      )}
                      onClick={() => setShortlistConfirmOpen(true)}
                    >
                      {shortlistActionTitle}
                    </button>
                  </>
                ) : null}
              </div>
            ) : null}
            <div className={cn("mt-2 flex items-start gap-3", dense ? "mt-2 flex-col" : "sm:gap-4")}>
              <div className="space-y-2">
                <div className="space-y-0.5">
                  <span
                    className={cn("block font-semibold tabular-nums tracking-tight text-foreground", dense ? "text-3xl" : "text-5xl leading-none")}
                  >
                    {formatCurrency(last)}
                  </span>
                  {stock.dailyChangePercent != null ? (
                    <p className={cn("font-semibold tabular-nums", dense ? "text-sm" : "text-lg", valueTone(stock.dailyChangePercent))}>
                      {formatPercent(stock.dailyChangePercent, true)} today
                    </p>
                  ) : null}
                </div>
                {hasPosition ? (
                  <div className={cn("space-y-0.5", dense ? "text-[11px]" : "text-sm")}>
                    <p className="tabular-nums text-foreground/88">
                      Position value {formatCurrency(positionValue)}
                    </p>
                    <p className={cn("tabular-nums", valueTone(unrealized))}>
                      P/L {formatCurrency(unrealized)} ({formatPercent(unrealizedPct, true)})
                    </p>
                  </div>
                ) : null}
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setTradeModalOpen(true)}
                    className={cn(
                      "ui-hover-pop inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 font-semibold text-primary",
                      dense ? "px-2.5 py-1 text-[10px]" : "px-3 py-1.5 text-xs"
                    )}
                  >
                    <PlusCircle className={dense ? "h-3.5 w-3.5" : "h-4 w-4"} />
                    Record Trade
                  </button>
                </div>
              </div>
              {hasPosition || lotSummary.soldLots.length > 0 ? (
                <div className="min-w-0 flex-1 rounded-xl border border-border/70 bg-background/60 p-3 dark:border-white/[0.08] dark:bg-white/[0.04]">
                  <div className="mb-2">
                    <p className={cn("font-semibold text-foreground", dense ? "text-[11px]" : "text-xs uppercase tracking-[0.12em]")}>
                      Lots
                    </p>
                    <p className="mt-0.5 text-[11px] text-subtle">
                      Lot history for {stock.symbol}
                      {lotSummary.openLots.length > 0 ? ` · ${lotSummary.openLots.length} open` : ""}
                      {lotSummary.soldLots.length > 0 ? ` · ${lotSummary.soldLots.length} sold` : ""}
                      {shouldScrollLots ? ". Scroll for more rows." : "."}
                    </p>
                  </div>
                  {lotHistoryRows.length > 0 ? (
                    <div className={cn("pr-1", shouldScrollLots ? "h-[190px] overflow-y-auto" : "overflow-y-visible")}>
                      <table className="w-full text-left">
                        <thead className="border-b border-border/60 text-[11px] uppercase tracking-[0.12em] text-subtle dark:border-white/[0.06]">
                          <tr>
                            <th className="sticky top-0 z-10 bg-background/95 pb-2 pr-3 font-semibold backdrop-blur">Date</th>
                            <th className="sticky top-0 z-10 bg-background/95 pb-2 pr-3 text-right font-semibold backdrop-blur">Qty</th>
                            <th className="sticky top-0 z-10 bg-background/95 pb-2 pr-3 text-right font-semibold backdrop-blur">Price</th>
                            <th className="sticky top-0 z-10 bg-background/95 pb-2 pr-3 font-semibold backdrop-blur">Account</th>
                            <th className="sticky top-0 z-10 bg-background/95 pb-2 text-right font-semibold backdrop-blur">Edit</th>
                          </tr>
                        </thead>
                        <tbody>
                          {lotHistoryRows.map((row) =>
                            row.kind === "open" ? (
                            <tr key={row.lot.id} className="border-b border-border/50 text-foreground last:border-b-0 dark:border-white/[0.06]">
                              <td className="py-2 pr-3 text-sm">{formatDateLabel(row.lot.purchaseDate)}</td>
                              <td className="py-2 pr-3 text-right text-sm tabular-nums">{formatNumberMax2(row.lot.quantity)}</td>
                              <td className="py-2 pr-3 text-right text-sm tabular-nums">{formatCurrency(row.lot.costBasis)}</td>
                              <td className="py-2 pr-3 text-sm text-subtle">{row.lot.account?.trim() || "—"}</td>
                              <td className="py-2 text-right">
                                <button
                                  type="button"
                                  onClick={() => openLotEditor(row.lot)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-border/70 px-2.5 py-1 text-xs text-foreground hover:bg-background/70 dark:border-white/[0.08] dark:hover:bg-white/[0.05]"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                  Edit
                                </button>
                              </td>
                            </tr>
                            ) : (
                            <tr key={`sold-${row.index}-${row.lot.saleDate}-${row.lot.quantity}-${row.lot.salePrice}`} className="border-b border-border/50 text-subtle last:border-b-0 dark:border-white/[0.06]">
                              <td className="py-2 pr-3 text-sm">{formatDateLabel(row.lot.saleDate)}</td>
                              <td className="py-2 pr-3 text-right text-sm tabular-nums">{formatNumberMax2(row.lot.quantity)}</td>
                              <td className="py-2 pr-3 text-right text-sm tabular-nums">{formatCurrency(row.lot.salePrice)}</td>
                              <td className="py-2 pr-3 text-sm">{row.lot.account?.trim() || "—"}</td>
                              <td className={cn("py-2 text-right text-sm tabular-nums", valueTone(row.lot.realizedGainLoss))}>
                                Sold {formatCurrency(row.lot.realizedGainLoss)}
                              </td>
                            </tr>
                            )
                          )}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="text-sm text-subtle">No lot records are available for this symbol yet.</p>
                  )}
                </div>
              ) : null}
            </div>
          </div>
          <div className="min-w-0 rounded-xl border border-border/70 bg-background/72 p-2 shadow-sm dark:border-white/[0.08] dark:bg-white/[0.04]">
              <div className="mb-1 flex items-center justify-between gap-3">
                <div>
                  <p className={cn("font-semibold text-foreground", dense ? "text-xs" : "text-sm")}>Price chart</p>
                  <p className={cn("text-subtle", dense ? "mt-0.5 text-[10px]" : "mt-0.5 text-[11px]")}>
                    Choose a range (1w–5y). The dashed line is your average cost when you hold a position. Green dots mark open-lot buys. Red dots mark sold lots.
                  </p>
                </div>
              </div>
              <StockHistoricalChart
                symbol={stock.symbol}
                smaPeriod={stock.shortSMA}
                averageCost={hasPosition && stock.averageCost > 0 ? stock.averageCost : null}
                buyLots={lotSummary.openLots}
                soldLots={lotSummary.soldLots}
                points={pointsWithToday}
                loading={histLoading}
                error={histError}
              />
          </div>
        </div>
        {onClose && embedded ? (
          <div className="mt-3 flex shrink-0 items-center justify-end gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={onClose}
              className={cn(
                "rounded-xl border border-transparent bg-transparent text-subtle hover:border-border/80 hover:bg-white/55 hover:text-foreground dark:hover:border-white/[0.08] dark:hover:bg-white/[0.06]",
                dense ? "p-1.5" : "p-2.5"
              )}
              aria-label="Close stock details"
            >
              <X className={dense ? "h-4 w-4" : "h-5 w-5"} />
            </button>
          </div>
        ) : null}
      </div>

      <div
        style={{ scrollbarGutter: "stable" }}
        className={cn(
          dense ? "min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3 pr-2" : "min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3 pr-3 sm:px-5 sm:py-4"
        )}
      >
        <div className={dense ? "space-y-3" : "space-y-3"}>
          <div className={cn("grid items-start", dense ? "gap-3" : "gap-3 xl:grid-cols-[minmax(0,1.9fr)_minmax(0,1.15fr)]")}>
            <div className={dense ? "space-y-3" : "space-y-3"}>
              <SectionCard
                compact={dense}
                title="Snapshot"
                description="Latest quote context and core fundamentals."
              >
                <div className="rounded-xl border border-border/60 bg-background/35 p-3 dark:border-white/[0.07] dark:bg-white/[0.02]">
                  <DetailFieldGrid
                    compact={dense}
                    columns={dense ? 2 : 4}
                    items={[
                      { label: "Beta", value: stock.beta != null ? formatDecimal(stock.beta) : "—" },
                      { label: "Market cap", value: stock.marketCap != null ? formatCompactCurrency(stock.marketCap) : "—" },
                      { label: "PEG ratio", value: stock.peg != null ? formatDecimal(stock.peg) : "—" },
                      {
                        label: "ROE",
                        value: stock.returnOnEquity != null ? formatPercent(stock.returnOnEquity * 100) : "—",
                      },
                      {
                        label: "Profit margin",
                        value: stock.profitMargin != null ? formatPercent(stock.profitMargin * 100) : "—",
                      },
                      { label: "P/E ratio", value: stock.trailingPE != null ? formatNumberMax2(stock.trailingPE) : "—" },
                      {
                        label: "Debt/Equity",
                        value: stock.debtToEquity != null ? formatNumberMax2(stock.debtToEquity) : "—",
                      },
                      {
                        label: "Dividend yield",
                        value: stock.dividendYield != null ? formatPercent(dividendYieldPercent(stock.dividendYield)) : "—",
                      },
                      {
                        label: "Payout ratio",
                        value: stock.payoutRatio != null ? formatPercent(payoutRatioDecimal(stock.payoutRatio) * 100) : "—",
                      },
                      {
                        label: "Analyst avg",
                        value: stock.analystAvg?.trim() || "—",
                        valueClassName: analystRatingTone(stock.analystAvg),
                      },
                      {
                        label: selectedTarget.value != null ? analystTargetSourceLabel(selectedTarget.tier) : "Analyst target",
                        value: selectedTarget.value != null ? formatCurrency(selectedTarget.value) : "—",
                        detail: formatUpsidePct(analystTargetUpsidePct(stock.lastPrice, selectedTarget.value)),
                        valueClassName: valueTone(analystTargetUpsidePct(stock.lastPrice, selectedTarget.value)),
                      },
                      {
                        label: `SMA(${stock.shortSMA})`,
                        value: smaForSnapshot != null ? formatCurrency(smaForSnapshot) : "—",
                      },
                      ...(isAdmin
                        ? []
                        : [
                            {
                              label: "ETF",
                              value: stock.isETF === true ? "Yes" : stock.isETF === false ? "No" : "Unknown",
                            },
                          ]),
                      {
                        label: "Sector",
                        value: snapshotSectorDisplay(stock),
                      },
                    ]}
                  />
                  {isAdmin ? (
                    <label className="mt-3 flex items-center justify-between gap-3 border-t border-border/50 pt-3 text-sm dark:border-white/[0.06]">
                      <span>
                        <span className="font-medium text-foreground">ETF</span>
                        <span className="mt-0.5 block text-[11px] text-subtle">Saves to Supabase for every account.</span>
                      </span>
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-primary"
                        checked={stock.isETF === true}
                        disabled={etfSaving}
                        onChange={(event) => {
                          const next = event.target.checked;
                          const symbolToSave = stock.symbol;
                          setEtfSaving(true);
                          setEtfError(null);
                          void (async () => {
                            const supabase = createClient();
                            const { data: authData } = await supabase.auth.getUser();
                            if (!isWebsiteAdminEmail(authData.user?.email)) {
                              setEtfError("Only an admin account can change this.");
                              setEtfSaving(false);
                              return;
                            }
                            const { error } = await supabase.functions.invoke("set-ticker-etf", {
                              body: { symbol: symbolToSave, is_etf: next },
                            });
                            if (error) {
                              setEtfError(error.message || "Supabase rejected the ETF update.");
                              setEtfSaving(false);
                              return;
                            }
                            updateStock(symbolToSave, { isETF: next });
                            setEtfSaving(false);
                          })();
                        }}
                      />
                    </label>
                  ) : null}
                  {etfError ? <p className="mt-2 text-xs text-red-600 dark:text-red-400">{etfError}</p> : null}
                </div>
              </SectionCard>

              <SectionCard
                compact={dense}
                title={
                  <span className="flex items-center justify-between gap-3">
                    <span>News</span>
                    {showAiScore && hasAiSentiment ? (
                      <span className={cn("tabular-nums", dense ? "text-sm" : "text-base", sentimentTone(aiSentimentScore))}>
                        {Math.round(aiSentimentScore)}/100
                      </span>
                    ) : null}
                  </span>
                }
              >
                <div className={dense ? "space-y-3" : "space-y-3"}>
                    {showAiScore && hasAiSentiment ? (
                      <>
                        <div className="flex items-center justify-between gap-3">
                          <span className={cn("font-semibold", dense ? "text-sm" : "text-base", sentimentTone(aiSentimentScore))}>
                            {sentimentLabelForScore(aiSentimentScore)}
                          </span>
                          <span className={cn("tabular-nums text-subtle", dense ? "text-[11px]" : "text-xs")}>
                            {Math.round(aiSentimentScore)}/100
                          </span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-border/80 dark:bg-white/[0.08]">
                          <div
                            className={cn("h-full rounded-full transition-[width]", sentimentFill(aiSentimentScore))}
                            style={{ width: `${Math.max(0, Math.min(100, aiSentimentScore))}%` }}
                          />
                        </div>
                      </>
                    ) : null}
                    <div className={cn("border-t border-border/60 pt-3 dark:border-white/[0.06]", dense ? "space-y-2.5" : "space-y-3")}>
                      <div className="flex items-center justify-between gap-3">
                        <p className={cn("font-semibold text-foreground", dense ? "text-sm" : "text-base")}>Latest news</p>
                        {aiNewsLoading ? (
                          <span className={cn("text-subtle", dense ? "text-[10px]" : "text-xs")}>Loading…</span>
                        ) : null}
                      </div>
                      {aiNewsItems.length > 0 ? (
                        <div className={dense ? "space-y-2" : "space-y-2.5"}>
                          {aiNewsItems.map((item) => (
                            <div key={item.id} className="border-b border-border/50 pb-2 last:border-b-0 last:pb-0 dark:border-white/[0.06]">
                              {item.url ? (
                                <a
                                  href={item.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className={cn(
                                    "line-clamp-2 font-medium text-foreground hover:text-primary",
                                    dense ? "text-xs" : "text-sm"
                                  )}
                                >
                                  {item.title}
                                </a>
                              ) : (
                                <p className={cn("line-clamp-2 font-medium text-foreground", dense ? "text-xs" : "text-sm")}>
                                  {item.title}
                                </p>
                              )}
                              <div className={cn("mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-subtle", dense ? "text-[10px]" : "text-xs")}>
                                <span>{item.source}</span>
                                {item.publishedAtRaw ? <span>{formatNewsRelativeDate(item.publishedAt)}</span> : null}
                                {showAiScore && item.sentiment ? (
                                  <span className="inline-flex items-center gap-1">
                                    <span className={cn("h-1.5 w-1.5 rounded-full", sentimentDotClass(item.sentiment))} />
                                    {item.sentiment}
                                  </span>
                                ) : null}
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : aiNewsLoading ? null : (
                        <p className={cn("text-subtle", dense ? "text-xs" : "text-sm")}>
                          No news yet. Stories appear after the next refresh.
                        </p>
                      )}
                    </div>
                  </div>
              </SectionCard>
            </div>

            <div className={dense ? "space-y-3" : "space-y-3"}>
              <SectionCard
                compact={dense}
                title={
                  <span className="flex items-center justify-between gap-3">
                  <span>Recommendation</span>
                  <span className="flex items-center gap-2">
                    {stock.pendingOptimization ? (
                      <button
                        type="button"
                        onClick={handleOptimize}
                        disabled={optimizing}
                        className={cn(
                          "ui-hover-pop inline-flex items-center gap-1.5 border font-semibold shadow-sm backdrop-blur-lg sm:gap-2 disabled:cursor-not-allowed disabled:opacity-60",
                          "border-primary/25 bg-primary/10 text-primary",
                          dense ? "rounded-lg px-2 py-1 text-[10px]" : "rounded-lg px-2.5 py-1.5 text-xs"
                        )}
                        aria-label="Optimize parameters"
                      >
                        {optimizing ? "Optimizing…" : "Optimize"}
                      </button>
                    ) : (
                      <>
                        <span
                          className={cn(
                            "inline-flex items-center gap-1.5 border border-emerald-500/25 bg-emerald-500/10 font-semibold text-emerald-700 shadow-sm backdrop-blur-lg dark:text-emerald-300 sm:gap-2",
                            dense ? "rounded-lg px-2 py-1 text-[10px]" : "rounded-lg px-2.5 py-1.5 text-xs"
                          )}
                          aria-label="Stock is optimized"
                        >
                          Optimized
                        </span>
                        <button
                          type="button"
                          onClick={handleOptimize}
                          disabled={optimizing}
                          className={cn(
                            "ui-hover-pop inline-flex items-center justify-center border border-primary/25 bg-primary/10 font-semibold text-primary shadow-sm backdrop-blur-lg disabled:cursor-not-allowed disabled:opacity-60",
                            dense ? "h-6 w-6 rounded-lg" : "h-7 w-7 rounded-lg"
                          )}
                          aria-label="Re-optimize parameters"
                          title={optimizing ? "Optimizing…" : "Re-optimize"}
                        >
                          <RefreshCw className={cn(dense ? "h-3.5 w-3.5" : "h-4 w-4", optimizing ? "animate-spin" : "")} />
                          <span className="sr-only">{optimizing ? "Optimizing…" : "Re-optimize"}</span>
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => setStrategyOpen(true)}
                      className={cn(
                          "ui-hover-pop inline-flex items-center gap-1.5 border border-white/45 bg-white/75 font-semibold text-foreground shadow-sm backdrop-blur-lg dark:border-white/10 dark:bg-white/[0.06] sm:gap-2",
                          dense ? "rounded-lg px-2 py-1 text-[10px]" : "rounded-lg px-2.5 py-1.5 text-xs"
                        )}
                        aria-label="Strategy"
                      >
                        <Settings className={dense ? "h-3.5 w-3.5" : "h-4 w-4"} />
                        Strategy
                      </button>
                    </span>
                  </span>
                }
              >
                <div className={dense ? "space-y-3" : "space-y-3"}>
                  {optimizationMessage ? (
                    <p className={cn("text-subtle", dense ? "text-[11px]" : "text-xs")}>{optimizationMessage}</p>
                  ) : null}
                  <div className="flex flex-wrap items-center gap-3">
                    {rec ? (
                      <p
                        className={cn(
                          "inline-flex rounded-lg border font-bold tracking-tight",
                          recommendationTone(rec.action),
                          dense ? "px-2.5 py-1 text-sm" : "px-3 py-1.5 text-lg"
                        )}
                      >
                        {recommendationActionDisplay(rec.action)}
                      </p>
                    ) : null}
                  </div>
                  {rec ? (
                    <>
                      <p className={cn("leading-snug", recommendationTextTone(rec.action), dense ? "text-sm" : "text-sm")}>
                        {rec.comments}
                      </p>
                      <div className="flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          onClick={() => setFlowChartOpen(true)}
                          className={cn(
                            "inline-flex items-center gap-1.5 text-subtle hover:text-foreground",
                            dense ? "text-[11px]" : "text-xs"
                          )}
                        >
                          <Info className={dense ? "h-3.5 w-3.5" : "h-4 w-4"} />
                          Flow chart
                        </button>
                      </div>
                    </>
                  ) : (
                    <p className={cn("text-subtle", dense ? "text-sm" : "text-base")}>
                      {excludeFromShortlist
                        ? "Excluded from the shortlist by your manual override, so no recommendation is generated."
                        : "Not shortlisted for recommendations for your portfolio based on preference settings, portfolio size, and risk appetite level."}
                    </p>
                  )}
                  {recommendationActionFactors.length > 0 ? (
                    <div className={cn("border-t border-border/60 dark:border-white/[0.06]", dense ? "pt-3" : "pt-3")}>
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <p className={cn("font-semibold text-foreground", dense ? "text-sm" : "text-base")}>Factors considered</p>
                        </div>
                        <span className={cn("font-medium text-subtle", dense ? "text-[10px]" : "text-xs")}>
                          {recommendationActionFactors.filter((factor) => factor.passes).length}/{recommendationActionFactors.length} passed
                        </span>
                      </div>
                      <div className="mt-3 space-y-2">
                        {recommendationDecisionGroups.map((group) => (
                          <details key={group.title} className="rounded-md border border-border/70 px-2 py-1 dark:border-white/[0.08]">
                            <summary className="cursor-pointer text-xs font-semibold text-subtle">{group.title}</summary>
                            {group.description ? <p className="mt-1 text-[11px] text-subtle">{group.description}</p> : null}
                            <div className="mt-2 space-y-1.5">
                              {group.factors.map((factor) => (
                                <FactorFlagRow
                                  key={`${group.title}-${factor.label}-${factor.detail}`}
                                  compact={dense}
                                  label={factor.label}
                                  detail={factor.detail}
                                  passes={factor.passes}
                                />
                              ))}
                            </div>
                          </details>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              </SectionCard>

              <SectionCard
                compact={dense}
                title={
                  <span className="flex items-center justify-between gap-3">
                    <span>Generating Recommendations</span>
                    <span
                      className={cn(
                        "inline-flex rounded-lg border px-2.5 py-1 font-semibold tracking-tight",
                        isShortlistedForPortfolio
                          ? "border-emerald-500/30 bg-emerald-500/14 text-emerald-700 dark:text-emerald-300"
                          : "border-red-500/30 bg-red-500/14 text-red-700 dark:text-red-200",
                        dense ? "text-[10px]" : "text-xs"
                      )}
                    >
                      {isShortlistedForPortfolio ? "YES" : "NO"}
                    </span>
                  </span>
                }
              >
                <div className={dense ? "space-y-3" : "space-y-3"}>
                  <div>
                    <div className={cn(dense ? "space-y-1.5" : "space-y-1.5")}>
                      {shortlistFactors.map((factor, index) => (
                        <div key={`${factor.label}-${factor.detail}`}>
                          <FactorFlagRow
                            compact={dense}
                            label={factor.label}
                            detail={factor.detail}
                            passes={factor.passes}
                          />
                          {index === 0 && shortlistFactors.length > 1 ? (
                            <p className={cn("py-0.5 text-center font-semibold tracking-wide text-subtle", dense ? "text-[10px]" : "text-xs")}>
                              OR
                            </p>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </div>
                  {shortlistReasons.length > 0 ? (
                    <div className="rounded-xl border border-border/70 bg-background/45 px-3 py-2 dark:border-white/[0.08] dark:bg-white/[0.03]">
                      {shortlistReasons.map((reason) => (
                        <p key={reason} className={cn("text-subtle", dense ? "text-[11px]" : "text-xs")}>
                          {reason}
                        </p>
                      ))}
                    </div>
                  ) : null}
                  {includeInShortlist ? (
                    <p className={cn("text-subtle", dense ? "text-[11px]" : "text-xs")}>
                      Pinned into the shortlist from the heart next to the ticker.
                    </p>
                  ) : null}
                </div>
              </SectionCard>

              <SectionCard
                compact={dense}
                title={
                  <span className="flex items-center justify-between gap-3">
                    <span>Score:</span>
                    <span className={cn("tabular-nums", dense ? "text-sm" : "text-base", scoreTone(stock.score))}>
                      {formatScoreDisplay(stock.score)}
                    </span>
                  </span>
                }
              >
                <div className={dense ? "space-y-3" : "space-y-3"}>
                  <div>
                    <p className={cn("font-semibold text-foreground", dense ? "text-sm" : "text-base")}>Score inputs</p>
                    {scoreRows ? (
                      <div className={dense ? "mt-3 space-y-2" : "mt-3 space-y-2"}>
                        <SnapshotRow
                          compact={dense}
                          label="Analyst rating"
                          value={scoreRows.analystLine}
                          hint={scoreRows.analystPoints}
                          valueClassName={analystRatingTone(stock.analystAvg)}
                        />
                        <SnapshotRow compact={dense} label="Market cap" value={scoreRows.capLine} hint={scoreRows.capPoints} />
                        {scoreRows.qualityMetrics.length > 0 ? (
                          <>
                            {scoreRows.groupQualityMetrics ? (
                              <SnapshotRow compact={dense} label="Quality" hint={scoreRows.qualityPoints} />
                            ) : null}
                            {scoreRows.qualityMetrics.map((metric) => (
                              <SnapshotRow
                                key={metric.label}
                                compact={dense}
                                indent={scoreRows.groupQualityMetrics}
                                nested={scoreRows.groupQualityMetrics}
                                label={metric.label}
                                value={metric.value}
                                hint={metric.points}
                              />
                            ))}
                          </>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                </div>
              </SectionCard>
            </div>
          </div>
        </div>
      </div>

      <AppModal open={tradeModalOpen} onClose={() => setTradeModalOpen(false)} size="md" titleId="trade-modal-title">
        <ModalSection className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-elevated px-4 py-3 dark:border-foreground/10">
          <div>
            <h3 id="trade-modal-title" className="text-base font-semibold tracking-tight text-foreground">
              Record Trade
            </h3>
            <p className="mt-0.5 text-xs text-subtle">
              Buy or sell {stock.symbol}. A sell uses the oldest open lots in the chosen account.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setTradeModalOpen(false)}
            className="rounded-lg border border-transparent p-2 text-subtle hover:border-border/80 hover:bg-white/55 hover:text-foreground dark:hover:border-white/[0.08] dark:hover:bg-white/[0.06]"
            aria-label="Close trade dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </ModalSection>
        <ModalSection className="min-h-0 flex-1 space-y-4 px-4 py-4">
          <label className="flex flex-col gap-1.5 text-sm font-medium text-foreground">
            Type
            <select
              value={tradeSide}
              onChange={(e) => {
                const next = e.target.value === "SELL" ? "SELL" : "BUY";
                setTradeSide(next);
                setTradeError(null);
                if (next === "SELL" && sellAccounts.length === 1) setSellAccount(sellAccounts[0].name);
              }}
              className="rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground dark:border-white/10"
            >
              <option value="BUY">Buy</option>
              <option value="SELL">Sell</option>
            </select>
          </label>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5 text-sm font-medium text-foreground">
              <span className="flex items-center justify-between gap-2">
                Quantity
                {tradeSide === "SELL" && (sellAccounts.find((account) => account.name === sellAccount) ?? (sellAccounts.length === 1 ? sellAccounts[0] : undefined)) ? (
                  <button
                    type="button"
                    className="text-xs font-medium text-foreground underline-offset-2 hover:underline"
                    onClick={() => {
                      const account = sellAccounts.find((item) => item.name === sellAccount) ?? sellAccounts[0];
                      if (account) setQty(String(account.quantity));
                    }}
                  >
                    Sell all
                  </button>
                ) : null}
              </span>
              <input
                value={qty}
                onChange={(e) => setQty(e.target.value)}
                placeholder="Quantity"
                className="min-w-0 flex-1 rounded-xl border border-border bg-background px-3 py-2 text-sm tabular-nums text-foreground dark:border-white/10"
              />
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-medium text-foreground">
              Price
              <div className="flex gap-2">
                <input
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  placeholder="Price"
                  className="min-w-0 flex-1 rounded-xl border border-border bg-background px-3 py-2 text-sm tabular-nums text-foreground dark:border-white/10"
                />
                <button
                  type="button"
                  onClick={() => setPrice(last > 0 ? last.toFixed(2) : "")}
                  disabled={last <= 0}
                  className="rounded-xl border border-border px-3 py-2 text-xs font-medium text-foreground disabled:opacity-60"
                >
                  Current
                </button>
              </div>
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-medium text-foreground sm:col-span-2">
              Trade Date
              <input
                type="date"
                value={tradeDate}
                onChange={(e) => setTradeDate(e.target.value)}
                className="rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground dark:border-white/10"
              />
            </label>
          </div>

          {tradeSide === "SELL" ? (
            <section className="rounded-2xl border border-border/80 bg-background/45 p-3 dark:border-white/[0.08] dark:bg-white/[0.03]">
              <h4 className="text-sm font-semibold text-foreground">Account</h4>
              {sellAccounts.length === 0 ? (
                <p className="mt-2 text-sm text-subtle">No open lots to sell.</p>
              ) : sellAccounts.length === 1 ? (
                <p className="mt-2 text-sm text-foreground">
                  {sellAccounts[0].name}
                  <span className="mt-1 block text-xs text-subtle">
                    Available: {formatNumberMax2(sellAccounts[0].quantity)} shares. Oldest lots in this account are sold first.
                  </span>
                </p>
              ) : (
                <label className="mt-3 flex flex-col gap-1.5 text-sm font-medium text-foreground">
                  Account
                  <select
                    value={sellAccount}
                    onChange={(e) => {
                      setSellAccount(e.target.value);
                      setTradeError(null);
                    }}
                    className="rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground dark:border-white/10"
                  >
                    <option value="">Select Account</option>
                    {sellAccounts.map((account) => (
                      <option key={account.name} value={account.name}>
                        {account.name} ({formatNumberMax2(account.quantity)})
                      </option>
                    ))}
                  </select>
                  {sellAccounts.find((account) => account.name === sellAccount) ? (
                    <span className="text-xs font-normal text-subtle">
                      Available: {formatNumberMax2(sellAccounts.find((account) => account.name === sellAccount)?.quantity ?? 0)} shares. Oldest lots in this account are sold first.
                    </span>
                  ) : null}
                </label>
              )}
            </section>
          ) : (
          <section className="rounded-2xl border border-border/80 bg-background/45 p-3 dark:border-white/[0.08] dark:bg-white/[0.03]">
            <h4 className="text-sm font-semibold text-foreground">Lot Details</h4>
            <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
              <label className="flex flex-col gap-1.5 text-sm font-medium text-foreground sm:col-span-2">
                Use Existing Profile
                <select
                  value={selectedTradeProfile}
                  onChange={(e) => setSelectedTradeProfile(e.target.value)}
                  className="rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground dark:border-white/10"
                >
                  <option value={NEW_PROFILE_VALUE}>Add New Account/Profile</option>
                  {savedTradeProfiles.map((profile) => (
                    <option key={profile.name} value={profile.name}>
                      {profile.name}
                    </option>
                  ))}
                </select>
              </label>
              {selectedTradeProfile === NEW_PROFILE_VALUE ? (
                <>
                  <label className="flex flex-col gap-1.5 text-sm font-medium text-foreground sm:col-span-2">
                    Account/Profile (required)
                    <input
                      value={tradeAccountName}
                      onChange={(e) => setTradeAccountName(e.target.value)}
                      placeholder="Brokerage / IRA"
                      className="rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground dark:border-white/10"
                    />
                  </label>
                  <label className="flex flex-col gap-1.5 text-sm font-medium text-foreground sm:col-span-2">
                    Account Type
                    <select
                      value={tradeAccountType}
                      onChange={(e) => setTradeAccountType(e.target.value as "unknown" | "retirement" | "taxable")}
                      className="rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground dark:border-white/10"
                    >
                      <option value="unknown">Unknown</option>
                      <option value="retirement">Retirement</option>
                      <option value="taxable">Taxable</option>
                    </select>
                  </label>
                </>
              ) : (
                <>
                  <div className="sm:col-span-2">
                    <span className="text-xs font-medium uppercase tracking-[0.12em] text-subtle">Account/Profile</span>
                    <p className="mt-1 rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground dark:border-white/10">
                      {selectedTradeProfile}
                    </p>
                  </div>
                  <div className="sm:col-span-2">
                    <span className="text-xs font-medium uppercase tracking-[0.12em] text-subtle">Account Type</span>
                    <p className="mt-1 rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground dark:border-white/10">
                      {tradeAccountType === "unknown" ? "Unknown" : tradeAccountType === "retirement" ? "Retirement" : "Taxable"}
                    </p>
                  </div>
                </>
              )}
            </div>
          </section>
          )}
          {tradeError ? <p className="text-xs text-red-600">{tradeError}</p> : null}
        </ModalSection>
        <ModalSection className="flex justify-end gap-2 border-t border-border px-4 py-4 dark:border-foreground/10">
          <button
            type="button"
            onClick={() => setTradeModalOpen(false)}
            className="ui-hover-pop rounded-xl border border-border px-4 py-2 text-sm text-foreground"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={applyTrade}
            className={cn(appCtaButton("ui-hover-spotlight justify-center"), "rounded-xl px-4 py-2 text-sm")}
            disabled={qty.trim().length === 0 || price.trim().length === 0}
          >
            Save
          </button>
        </ModalSection>
      </AppModal>

      <AppModal open={editingLot != null} onClose={closeLotEditor} size="md" titleId="edit-lot-modal-title">
        <ModalSection className="border-b border-border bg-elevated px-4 py-3 dark:border-foreground/10">
          <h3 id="edit-lot-modal-title" className="text-base font-semibold tracking-tight text-foreground">
            Edit Lot
          </h3>
        </ModalSection>
        <ModalSection className="space-y-4 px-4 py-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="space-y-1 text-sm text-foreground">
              <span>Bought</span>
              <input
                type="date"
                value={lotDate}
                onChange={(e) => setLotDate(e.target.value)}
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-foreground"
              />
            </label>
            <label className="space-y-1 text-sm text-foreground">
              <span>Quantity</span>
              <input
                type="number"
                min="0"
                step="any"
                value={lotQuantity}
                onChange={(e) => setLotQuantity(e.target.value)}
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-foreground"
              />
            </label>
            <label className="space-y-1 text-sm text-foreground">
              <span>Price per share</span>
              <input
                type="number"
                min="0"
                step="0.01"
                value={lotPrice}
                onChange={(e) => setLotPrice(e.target.value)}
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-foreground"
              />
            </label>
            <div className="space-y-1 text-sm text-foreground">
              <span>Account</span>
              <p className="rounded-lg border border-border bg-background/60 px-3 py-2 text-subtle">
                {lotAccount.trim() || "Unassigned"}
              </p>
            </div>
          </div>
          <div className="space-y-1 text-sm text-foreground">
            <span>Account type</span>
            <p className="rounded-lg border border-border bg-background/60 px-3 py-2 text-subtle">
              {lotAccountType === "retirement" ? "Retirement" : lotAccountType === "taxable" ? "Taxable" : "Unknown"}
            </p>
          </div>
          {Number.isFinite(Number.parseFloat(lotQuantity)) && Number.isFinite(Number.parseFloat(lotPrice)) ? (
            <div className="rounded-lg border border-border/70 bg-background/50 px-3 py-2 text-sm text-subtle">
              Total cost {formatCurrency((Number.parseFloat(lotQuantity) || 0) * (Number.parseFloat(lotPrice) || 0))}
            </div>
          ) : null}
        </ModalSection>
        <ModalSection className="flex items-center justify-end gap-2 border-t border-border bg-elevated px-4 py-3 dark:border-foreground/10">
          <button
            type="button"
            onClick={closeLotEditor}
            className="rounded-lg border border-border px-3 py-2 text-sm text-foreground hover:bg-background/70"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={saveLotEdit}
            disabled={!lotDate || (Number.parseFloat(lotQuantity) || 0) <= 0 || (Number.parseFloat(lotPrice) || 0) <= 0}
            className={cn(appCtaButton("ui-hover-spotlight rounded-lg px-3 py-2 text-sm"), "disabled:opacity-50")}
          >
            Save
          </button>
        </ModalSection>
      </AppModal>

      <AppModal
        open={flowChartOpen}
        onClose={() => setFlowChartOpen(false)}
        size="xl"
        panelClassName="h-[94vh] max-w-[min(98vw,1320px)]"
        shellClassName="sm:p-2"
        titleId="flowchart-modal-title"
      >
        <ModalSection className="border-b border-border bg-elevated px-4 py-3 sm:px-5 sm:py-3.5 dark:border-foreground/10">
          <h3 id="flowchart-modal-title" className="text-base font-semibold tracking-tight text-foreground sm:text-lg">
            Recommendation Flow
          </h3>
          <p className="mt-1 text-xs text-subtle sm:text-sm">Schematic flow for how this stock reaches its current recommendation.</p>
        </ModalSection>
        <ModalSection className="min-h-0 flex-1 space-y-2 px-3 py-3 sm:px-5 sm:py-4">
          <RecommendationFlowSvgDiagram stock={stock} recommendation={rec} />
        </ModalSection>
      </AppModal>

      {shortlistConfirmOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-2xl border border-border bg-elevated p-5 shadow-xl">
            <h3 className="text-base font-semibold text-foreground">{shortlistConfirmCopy.title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-subtle">{shortlistConfirmCopy.message}</p>
            <div className="mt-4 flex justify-end gap-2">
              {holdingBlocksShortlistRemoval ? (
                <button
                  type="button"
                  className="rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground"
                  onClick={() => setShortlistConfirmOpen(false)}
                >
                  OK
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="rounded-lg border border-border px-3 py-2 text-sm text-foreground"
                    onClick={() => setShortlistConfirmOpen(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="rounded-lg bg-red-600 px-3 py-2 text-sm font-semibold text-white"
                    onClick={applyShortlistHeartToggle}
                  >
                    Confirm
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      ) : null}

      <StockStrategyModal
        open={strategyOpen}
        onClose={() => setStrategyOpen(false)}
        stock={stock}
        etfProfitTarget={etfProfitTarget}
        stockProfitTarget={stockProfitTarget}
        portfolioSize={portfolioSize}
        limitWatchlistSize={limitWatchlistSize}
        activeStockCount={Math.max(
          stocks.filter((s) => s.excludeFromShortlist !== true && (s.quantity > 0 || s.isETF === true || true)).length,
          1
        )}
        onSave={(patch) => {
          updateStock(symbol, patch);
        }}
      />
    </div>
  );
}

const ADD_FACTOR_LABELS = new Set([
  "Price below",
  "Min Score > 50",
  "Expected return > 25%",
  "AI sentiment",
  "RSI gate",
  "RSI reversal",
  "RSI overbought",
  "RSI not blocking",
  "Holding size within limits",
  "Wash sale",
  "Eligible to ADD",
  "Cash for at least 1 share",
]);

const REDUCE_FACTOR_LABELS = new Set([
  "Cost basis above limit",
  "Excess investment is significant (> Transaction limit)?",
  "Unrealized gain sufficient to reduce",
  "Score < 70",
]);

function labelIn(set: Set<string>, label: string): boolean {
  for (const prefix of set) {
    if (label === prefix || label.startsWith(prefix)) return true;
  }
  return false;
}

type RecFactor = { label: string; detail: string; passes: boolean };

function selectiveWaitFactors(
  factors: RecFactor[],
  includePassingLabels: Set<string> = new Set()
): RecFactor[] {
  const selected: RecFactor[] = [];
  const seen = new Set<string>();

  for (const factor of factors) {
    if (!factor.passes && !seen.has(factor.label)) {
      selected.push(factor);
      seen.add(factor.label);
    }
  }

  for (const factor of factors) {
    if (factor.passes && includePassingLabels.has(factor.label) && !seen.has(factor.label)) {
      selected.push(factor);
      seen.add(factor.label);
    }
  }

  return selected;
}

function sellFromWaitFactors({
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
  marketOutlookPrefersCash,
  marketOutlookCashTargetPct,
  cashSharePct,
}: {
  stock:
    | {
        symbol: string;
        quantity: number;
        averageCost: number;
        lastPrice?: number;
    shortSMA: number;
    score?: number;
    isETF?: boolean;
    analystTarget?: number;
    analystTargetLow?: number;
    analystTargetMedian?: number;
    analystTargetHigh?: number;
    analystTargetMean?: number;
    upsidePercent?: number;
    isInWatchlistSize?: boolean;
    includeInShortlist?: boolean;
    excludeFromShortlist?: boolean;
  }
    | undefined;
  rec: { movingAvg: number } | undefined;
  stocks: StockHolding[];
  limitWatchlistSize: boolean;
  enableRiskFilter: boolean;
  riskAppetite: "Low" | "Medium" | "High";
  portfolioSize: number;
  diversifyShortlistBySector: boolean;
  guideEtfShareByRisk: boolean;
  etfShareMinPctLow?: number;
  etfShareMaxPctLow?: number;
  etfShareMinPctMedium?: number;
  etfShareMaxPctMedium?: number;
  etfShareMinPctHigh?: number;
  etfShareMaxPctHigh?: number;
  useMarketRegimeCashTilt: boolean;
  marketOutlookPrefersCash: boolean;
  marketOutlookCashTargetPct?: number;
  cashSharePct: number;
}): RecFactor[] {
  if (!stock || !rec) return [];
  if (stock.quantity <= 0 || stock.isETF === true) return [];

  const filtersOn = limitWatchlistSize && enableRiskFilter;
  const outlookRaiseCashEnabled = useMarketRegimeCashTilt && marketOutlookPrefersCash;
  if (!filtersOn && !outlookRaiseCashEnabled) return [];

  const currentPrice = stock.lastPrice ?? 0;
  const avgPrice = stock.averageCost ?? 0;
  const gainPct = avgPrice > 0 ? ((currentPrice - avgPrice) / avgPrice) * 100 : 0;
  const selectedTarget = selectedAnalystTarget(stock);
  const upside =
    selectedTarget.value != null && currentPrice > 0
      ? ((selectedTarget.value - currentPrice) / currentPrice) * 100
      : (stock.upsidePercent ?? 0);
  const insidePreferredShortlist =
    stock.includeInShortlist === true ||
    (stock.excludeFromShortlist !== true &&
      preferredSymbolsForShortlistIndicator(stocks, {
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
      }).has(stock.symbol));
  const outside = filtersOn && !insidePreferredShortlist;
  const aboveSMA = rec.movingAvg > 0 && currentPrice > rec.movingAvg;
  const cashShare = cashSharePct / 100;
  const cashFloor = outlookRaiseCashEnabled ? Math.max(0.2, (marketOutlookCashTargetPct ?? 20) / 100) : 0.2;
  const cashNeedsRaise = cashShare < cashFloor;

  const factors: RecFactor[] = [];

  if (outside) {
    factors.push({
      label: "Outside shortlist and risk gates",
      detail: "Not in the current shortlist after score rank and sector mix",
      passes: true,
    });
    factors.push({
      label: `Price above ${stock.shortSMA}-day SMA`,
      detail: rec.movingAvg > 0 ? `${formatCurrency(currentPrice)} vs ${formatCurrency(rec.movingAvg)}` : "Moving average is not available",
      passes: aboveSMA,
    });
    factors.push({
      label: "Unrealized gain is positive",
      detail: `${gainPct >= 0 ? "+" : ""}${gainPct.toFixed(1)}%`,
      passes: currentPrice > avgPrice,
    });
    factors.push({
      label: "Gain larger than leftover upside",
      detail: `${gainPct >= 0 ? "+" : ""}${gainPct.toFixed(1)}% gain vs ${upside >= 0 ? "+" : ""}${upside.toFixed(1)}% upside`,
      passes: gainPct > upside,
    });
  }

  if (outlookRaiseCashEnabled && cashNeedsRaise) {
    factors.push({
      label: "Need to increase cash per market outlook",
      detail: `Have ${(cashShare * 100).toFixed(1)}%, need ${(cashFloor * 100).toFixed(0)}%`,
      passes: true,
    });
  }

  return factors;
}

function recommendationFactorGroups(
  action: string,
  factors: RecFactor[],
  context: {
    hasPosition: boolean;
    hasOversizePosition: boolean;
    recComments: string;
    sellFromWaitFactors: RecFactor[];
  }
) {
  const normalized = action.toUpperCase();
  if (normalized === "BUY" || normalized === "ADD" || normalized === "SELL" || normalized === "REDUCE") {
    const title = normalized === "BUY" ? "Buy path" : normalized === "ADD" ? "Add path" : normalized === "SELL" ? "Sell path" : "Reduce path";
    return [{ title, description: null as string | null, factors }];
  }
  if (normalized === "WAIT_ADD" || normalized === "WAIT_REDUCE") {
    const groups: Array<{ title: string; description: string | null; factors: RecFactor[] }> = [];
    const common = factors.filter((factor) => !labelIn(ADD_FACTOR_LABELS, factor.label) && !REDUCE_FACTOR_LABELS.has(factor.label));
    const addPath = factors.filter((factor) => labelIn(ADD_FACTOR_LABELS, factor.label));
    const reducePath = context.hasPosition ? factors.filter((factor) => REDUCE_FACTOR_LABELS.has(factor.label)) : [];
    const showReduceGroup = context.hasPosition && (context.hasOversizePosition || normalized === "WAIT_REDUCE" || context.recComments.includes("REDUCE"));
    const commonForWait = selectiveWaitFactors(common, new Set([
      "User override: Excluded from Shortlist",
      "Trade actions enabled",
      "Long-term sale qualified",
    ]));
    if (commonForWait.length > 0) {
      groups.push({ title: "Common gates", description: "Shared checks that apply regardless of price direction.", factors: commonForWait });
    }
    const addForWait = selectiveWaitFactors(addPath, new Set([
      "Price below next buy target",
      "Holding size within limits",
      "Wash sale",
    ]));
    if (addForWait.length > 0) {
      groups.push({
        title: "For Adding more stocks (price weakness)",
        description: "Averaging-down checks used when price pulls back to your buy zone.",
        factors: addForWait,
      });
    }
    const reduceForWait = selectiveWaitFactors(reducePath, new Set([
      "Cost basis above limit",
      "Unrealized gain sufficient to reduce",
    ]));
    if (showReduceGroup && reduceForWait.length > 0) {
      groups.push({
        title: "For reducing holding size (oversize + profit)",
        description: "Trim checks used when position size is high and gains are sufficient.",
        factors: reduceForWait,
      });
    }
    const sellForWait = selectiveWaitFactors(context.sellFromWaitFactors, new Set([
      "Outside shortlist and risk gates",
      "Need to increase cash per market outlook",
    ]));
    if (sellForWait.length > 0) {
      groups.push({
        title: "For selling the position",
        description:
          "A WAIT holding can become a full sale when it is outside the shortlist, price is above the moving average, and the gain is larger than leftover upside, or when cash is below the floor in cash-first regimes.",
        factors: sellForWait,
      });
    }
    return groups;
  }
  return [{ title: "Active path", description: null as string | null, factors }];
}

type FlowHighlightData = {
  activeNodes: Set<string>;
  activeEdges: Set<string>;
  finalNode: string;
  shortlistOverlayTriggered: boolean;
  marketOverlayTriggered: boolean;
};

function buildRecommendationFlowHighlight(
  stock: StockHolding | undefined,
  recommendation: { action?: string; comments?: string } | undefined
): FlowHighlightData {
  const activeNodes = new Set<string>(["start_a", "decision_b", "overlay_p", "overlay_q", "final_r"]);
  const activeEdges = new Set<string>(["a_to_b", "p_to_q", "q_to_r"]);
  const action = (recommendation?.action ?? "").toUpperCase();
  const lowerComment = (recommendation?.comments ?? "").toLowerCase();
  const shortlistOverlayTriggered = lowerComment.includes("outside shortlist") || lowerComment.includes("shortlist/risk");
  const marketOverlayTriggered = lowerComment.includes("market outlook is") || lowerComment.includes("need to increase cash");

  if (lowerComment.includes("insufficient historical data") || lowerComment.includes("loading historical data")) {
    activeNodes.add("decision_c");
    activeNodes.add("wait_history");
    activeEdges.add("b_no_to_c");
    activeEdges.add("c_no_to_wait_history");
    activeEdges.add("wait_history_to_p");
    return {
      activeNodes,
      activeEdges,
      finalNode: "wait_history",
      shortlistOverlayTriggered,
      marketOverlayTriggered,
    };
  }

  activeNodes.add("decision_c");
  activeNodes.add("levels_d");
  activeNodes.add("decision_e");
  activeEdges.add("b_no_to_c");
  activeEdges.add("c_yes_to_d");
  activeEdges.add("d_to_e");

  const hasPosition = (stock?.quantity ?? 0) > 0;

  if (!hasPosition) {
    activeNodes.add("decision_f");
    activeEdges.add("e_no_to_f");
    if (action === "BUY") {
      activeNodes.add("buy");
      activeEdges.add("f_yes_to_buy");
      activeEdges.add("buy_to_p");
      return { activeNodes, activeEdges, finalNode: "buy", shortlistOverlayTriggered, marketOverlayTriggered };
    }
    activeNodes.add("wait_buy");
    activeEdges.add("f_no_to_wait_buy");
    activeEdges.add("wait_buy_to_p");
    return { activeNodes, activeEdges, finalNode: "wait_buy", shortlistOverlayTriggered, marketOverlayTriggered };
  }

  activeNodes.add("decision_i");
  activeEdges.add("e_yes_to_i");

  if (action === "SELL") {
    activeNodes.add("sell_reduce");
    activeEdges.add("i_yes_to_sell_reduce");
    activeEdges.add("sell_reduce_to_p");
    return { activeNodes, activeEdges, finalNode: "sell_reduce", shortlistOverlayTriggered, marketOverlayTriggered };
  }

  if (action === "REDUCE") {
    const reduceFromSizePath =
      lowerComment.includes("consider diversifying") ||
      lowerComment.includes("trim") ||
      lowerComment.includes("position is above stock limit");
    if (reduceFromSizePath) {
      activeNodes.add("decision_k");
      activeNodes.add("decision_m");
      activeNodes.add("reduce");
      activeEdges.add("i_no_to_k");
      activeEdges.add("k_no_to_m");
      activeEdges.add("m_yes_to_reduce");
      activeEdges.add("reduce_to_p");
      return { activeNodes, activeEdges, finalNode: "reduce", shortlistOverlayTriggered, marketOverlayTriggered };
    }
    activeNodes.add("sell_reduce");
    activeEdges.add("i_yes_to_sell_reduce");
    activeEdges.add("sell_reduce_to_p");
    return { activeNodes, activeEdges, finalNode: "sell_reduce", shortlistOverlayTriggered, marketOverlayTriggered };
  }

  if (action === "ADD") {
    activeNodes.add("decision_k");
    activeNodes.add("add");
    activeEdges.add("i_no_to_k");
    activeEdges.add("k_yes_to_add");
    activeEdges.add("add_to_p");
    return { activeNodes, activeEdges, finalNode: "add", shortlistOverlayTriggered, marketOverlayTriggered };
  }

  activeNodes.add("decision_k");
  activeNodes.add("decision_m");
  activeNodes.add("wait_hold");
  activeEdges.add("i_no_to_k");
  activeEdges.add("k_no_to_m");
  activeEdges.add("m_no_to_wait_hold");
  activeEdges.add("wait_hold_to_p");
  return { activeNodes, activeEdges, finalNode: "wait_hold", shortlistOverlayTriggered, marketOverlayTriggered };
}

function RecommendationFlowSvgDiagram({
  stock,
  recommendation,
}: {
  stock: StockHolding | undefined;
  recommendation: { action?: string; comments?: string } | undefined;
}) {
  const flow = buildRecommendationFlowHighlight(stock, recommendation);
  const orderedNodeIds = orderedActiveFlowNodes(flow.activeEdges, flow.activeNodes);

  return (
    <div className="rounded-lg border border-border/70 bg-background/40 p-2 dark:border-white/[0.08]">
      <div className="mb-2 flex flex-wrap items-center gap-3 text-[10px] text-subtle sm:text-xs">
        <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-sky-400" /> Active path</span>
        <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-emerald-500" /> Final action</span>
        <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-red-400" /> Final wait</span>
        <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-amber-500" /> Overlay trigger</span>
      </div>
      <div className="h-[70vh] overflow-auto rounded-md border border-border/50 bg-background/30 p-2 sm:h-[74vh] sm:p-3 dark:border-white/[0.08]">
        <div className="mx-auto flex max-w-[420px] flex-col items-center gap-2">
          {orderedNodeIds.map((nodeId, index) => {
            const copy = FLOW_NODE_COPY[nodeId];
            if (!copy) return null;
            const isFinalWait = nodeId === flow.finalNode && WAIT_FINAL_NODES.has(nodeId);
            const isFinalAction = nodeId === flow.finalNode && !WAIT_FINAL_NODES.has(nodeId);
            const isOverlay = (nodeId === "overlay_p" && flow.shortlistOverlayTriggered) || (nodeId === "overlay_q" && flow.marketOverlayTriggered);
            const isDecision = DECISION_FLOW_NODES.has(nodeId);

            return (
              <div key={nodeId} className="w-full">
                <div
                  className={cn(
                    "rounded-lg border px-3 py-2",
                    isFinalWait
                      ? "border-red-400/80 bg-red-500/15"
                      : isFinalAction
                        ? "border-emerald-400/80 bg-emerald-500/15"
                        : isOverlay
                          ? "border-amber-400/80 bg-amber-500/15"
                          : isDecision
                            ? "border-amber-400/65 bg-amber-500/10"
                            : "border-sky-400/70 bg-sky-500/10"
                  )}
                >
                  <p className="text-xs font-semibold text-foreground">{copy.title}</p>
                  <p className="mt-0.5 text-[11px] leading-snug text-subtle">{copy.detail}</p>
                </div>
                {index < orderedNodeIds.length - 1 ? (
                  <div className="py-1 text-center text-sm text-sky-400">↓</div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
      <div className="mt-1 rounded-md border border-border/70 bg-background/30 px-2 py-1 dark:border-white/[0.08]">
        <p className="text-[11px] font-semibold text-foreground sm:text-xs">Active decision path only</p>
        <p className="text-[10px] text-subtle sm:text-[11px]">Only the highlighted branch that produced this stock&apos;s current recommendation is shown.</p>
      </div>
    </div>
  );
}

const WAIT_FINAL_NODES = new Set(["wait_buy", "wait_hold", "wait_override", "wait_history"]);
const DECISION_FLOW_NODES = new Set(["decision_b", "decision_c", "decision_e", "decision_f", "decision_i", "decision_k", "decision_m"]);

const FLOW_NODE_COPY: Record<string, { title: string; detail: string }> = {
  start_a: { title: "A. Start", detail: "Live price + latest data loaded" },
  decision_b: { title: "B. Stock excluded / suppressed by user?", detail: "User-level recommendation override check" },
  wait_override: { title: "WAIT", detail: "No action due to your override" },
  decision_c: { title: "C. Has enough price history?", detail: "Requires sufficient closes for stable SMA-based logic" },
  wait_history: { title: "WAIT", detail: "Need more historical data" },
  levels_d: { title: "D. Compute key levels", detail: "SMA, next buy price, selected target, upside %" },
  decision_e: { title: "E. Holding shares now?", detail: "Switches between entry path and holding-management path" },
  decision_f: { title: "F. Price ≤ SMA and entry gates pass?", detail: "New-entry checks for watchlist positions" },
  buy: { title: "BUY", detail: "Entry signal triggered" },
  wait_buy: { title: "WAIT_BUY", detail: "Entry conditions not met" },
  decision_i: { title: "I. RSI sell / target-hit sell condition?", detail: "Primary sell/reduce trigger for holdings" },
  sell_reduce: { title: "SELL or REDUCE", detail: "Profit-taking condition hit" },
  decision_k: { title: "K. Price ≤ next buy and add gates pass?", detail: "ADD eligibility check for existing positions" },
  add: { title: "ADD", detail: "Averaging-down entry" },
  decision_m: { title: "M. Over size limit + trim gates pass?", detail: "Oversize-trim gate for REDUCE actions" },
  reduce: { title: "REDUCE", detail: "Trim oversized holding" },
  wait_hold: { title: "WAIT_ADD / WAIT_REDUCE", detail: "Holding, but conditions pending" },
  overlay_p: { title: "P. Apply shortlist / risk rules", detail: "Portfolio shortlist/risk overlays can adjust base action" },
  overlay_q: { title: "Q. Apply market outlook cash-raise rules", detail: "Cash-target overlay can escalate to SELL/REDUCE" },
  final_r: { title: "R. Final recommendation shown in app", detail: "Action + comments + factors shown in Recommendation tab" },
};

function orderedActiveFlowNodes(activeEdges: Set<string>, activeNodes: Set<string>): string[] {
  const transitions: Array<{ edge: string; from: string; to: string }> = [
    { edge: "a_to_b", from: "start_a", to: "decision_b" },
    { edge: "b_yes_to_wait_override", from: "decision_b", to: "wait_override" },
    { edge: "b_no_to_c", from: "decision_b", to: "decision_c" },
    { edge: "c_no_to_wait_history", from: "decision_c", to: "wait_history" },
    { edge: "c_yes_to_d", from: "decision_c", to: "levels_d" },
    { edge: "d_to_e", from: "levels_d", to: "decision_e" },
    { edge: "e_no_to_f", from: "decision_e", to: "decision_f" },
    { edge: "e_yes_to_i", from: "decision_e", to: "decision_i" },
    { edge: "f_yes_to_buy", from: "decision_f", to: "buy" },
    { edge: "f_no_to_wait_buy", from: "decision_f", to: "wait_buy" },
    { edge: "i_yes_to_sell_reduce", from: "decision_i", to: "sell_reduce" },
    { edge: "i_no_to_k", from: "decision_i", to: "decision_k" },
    { edge: "k_yes_to_add", from: "decision_k", to: "add" },
    { edge: "k_no_to_m", from: "decision_k", to: "decision_m" },
    { edge: "m_yes_to_reduce", from: "decision_m", to: "reduce" },
    { edge: "m_no_to_wait_hold", from: "decision_m", to: "wait_hold" },
    { edge: "wait_override_to_p", from: "wait_override", to: "overlay_p" },
    { edge: "wait_history_to_p", from: "wait_history", to: "overlay_p" },
    { edge: "buy_to_p", from: "buy", to: "overlay_p" },
    { edge: "wait_buy_to_p", from: "wait_buy", to: "overlay_p" },
    { edge: "sell_reduce_to_p", from: "sell_reduce", to: "overlay_p" },
    { edge: "add_to_p", from: "add", to: "overlay_p" },
    { edge: "reduce_to_p", from: "reduce", to: "overlay_p" },
    { edge: "wait_hold_to_p", from: "wait_hold", to: "overlay_p" },
    { edge: "p_to_q", from: "overlay_p", to: "overlay_q" },
    { edge: "q_to_r", from: "overlay_q", to: "final_r" },
  ];
  const nextByFrom = new Map<string, string>();
  for (const t of transitions) {
    if (activeEdges.has(t.edge)) nextByFrom.set(t.from, t.to);
  }

  const ordered: string[] = ["start_a"];
  const visited = new Set<string>(["start_a"]);
  let current = "start_a";
  while (nextByFrom.has(current)) {
    const next = nextByFrom.get(current);
    if (!next || visited.has(next)) break;
    ordered.push(next);
    visited.add(next);
    current = next;
  }
  if (!ordered.includes("final_r") && activeNodes.has("final_r")) ordered.push("final_r");
  return ordered;
}

function FactorFlagRow({
  label,
  detail,
  passes,
  compact,
}: {
  label: string;
  detail: string;
  passes: boolean;
  compact?: boolean;
}) {
  const statusPrefix = (() => {
    const lower = label.toLowerCase();
    const useBoolean = lower.includes("user override") || lower.includes("enabled") || lower.includes("suppressed");
    if (useBoolean) return passes ? "True" : "False";
    return passes ? "Yes" : "No";
  })();
  const questionLabel = label.trim().endsWith("?") ? label.trim() : `${label.trim()}?`;
  const normalizedDetail = detail.trim();
  const prefixedDetail = `${statusPrefix}${normalizedDetail.length > 0 ? ` — ${normalizedDetail}` : ""}`;

  return (
    <div className={cn("flex items-start gap-2", compact ? "py-1" : "py-1.5")}>
      {passes ? (
        <CheckCircle2 className={cn("mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400", compact ? "h-3.5 w-3.5" : "h-4 w-4")} />
      ) : (
        <XCircle className={cn("mt-0.5 shrink-0 text-red-600 dark:text-red-400", compact ? "h-3.5 w-3.5" : "h-4 w-4")} />
      )}
      <p className={cn("min-w-0 flex-1 text-foreground/88", compact ? "text-xs" : "text-sm")}>{questionLabel}</p>
      <p
        className={cn(
          "shrink-0 text-right leading-snug",
          passes ? "text-subtle" : "text-red-600 dark:text-red-300",
          compact ? "max-w-[45%] text-[10px]" : "max-w-[48%] text-xs"
        )}
      >
        {prefixedDetail}
      </p>
    </div>
  );
}

function SnapshotRow({
  label,
  value,
  hint,
  compact,
  indent,
  nested,
  valueClassName,
}: {
  label: string;
  value?: string;
  hint?: string;
  compact?: boolean;
  indent?: boolean;
  nested?: boolean;
  valueClassName?: string;
}) {
  const labelSize = nested ? (compact ? "text-[10px]" : "text-xs") : compact ? "text-xs" : "text-sm";
  const valueSize = nested ? (compact ? "text-[10px]" : "text-xs") : compact ? "text-xs" : "text-sm";
  const hintSize = nested ? (compact ? "text-[9px]" : "text-[10px]") : compact ? "text-[10px]" : "text-xs";
  return (
    <li
      className={cn(
        compact ? "pb-1.5 last:pb-0" : "pb-2 last:pb-0",
        indent && "pl-4"
      )}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <span className={cn(nested ? "font-normal text-subtle" : "font-medium text-foreground/80", labelSize)}>{label}</span>
          {value ? (
            <span
              className={cn(
                "tabular-nums",
                nested ? "font-medium text-subtle" : "font-semibold text-foreground",
                valueSize,
                valueClassName
              )}
            >
              {value}
            </span>
          ) : null}
        </div>
        {hint ? (
          <span className={cn("shrink-0 text-subtle", hintSize)}>
            {hint}
          </span>
        ) : null}
      </div>
    </li>
  );
}
