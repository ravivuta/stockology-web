"use client";

import { Fragment, useEffect, useRef, useMemo, useState } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { ShortlistHeart, shortlistHeartAppearance } from "@/components/stock/ShortlistHeart";
import { StockRowSummary, stockRowSummarySurfaceClass } from "@/components/stock/StockRowSummary";
import { ActionableFilterIcon, HoldingsFilterBriefcaseIcon, ShortlistFilterHeartIcon } from "@/components/stock/FilterBarIcons";
import { createClient } from "@/lib/supabase/client";
import { fetchSectorsBySymbol } from "@/lib/ticker-direct-hydration";
import { usePortfolioStore } from "@/store/portfolioStore";
import {
  dividendYieldPercent,
  preferredSymbolsForShortlistIndicator,
  shortlistCapacityDiagnostics,
  shortlistCapacityAlertCopy,
  shortlistSectorMixLine,
  shortlistNonETFSectorCounts,
  prioritizeStockPickerByOpenSectors,
  rankedStockSlotsForTopN,
  selectedAnalystTarget,
  symbolShortlistTextClass,
} from "@/lib/ios-recommendation";
import { analystTargetUpsidePct, formatScore, formatUpsidePct } from "@/lib/marketFormat";
import { formatCurrency, formatDecimal, formatPercent } from "@/lib/numberFormat";
import { useOneYearChangePercents } from "@/hooks/useOneYearChangePercents";
import { recommendationActionDisplay } from "@/lib/recommendation";
import { CsvImportExportBar } from "@/components/portfolio/CsvImportExportBar";
import { AddAssetButton } from "@/components/portfolio/AddAssetForm";
import { StockDetailModal } from "@/components/stock/StockDetailModal";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { AppModal } from "@/components/ui/AppModal";
import { SortableHeaderCell, type SortDirection } from "@/components/ui/SortableHeaderCell";
import { fieldInputClass } from "@/lib/field-input";
import {
  flushCurrentPortfolioSnapshotNow,
  patchCurrentPortfolioSnapshotHoldings,
} from "@/lib/portfolio-snapshot-client";

type SortKey = "symbol" | "lastPrice" | "change" | "year" | "analyst" | "peg" | "debt" | "upside" | "yield" | "score" | "signal";
type CandidatePickerMode = "stocks" | "etfs";
type QualifiedStockCandidate = {
  symbol: string;
  upside: number;
  analyst_average: number;
  market_cap: number;
  company_name?: string | null;
  sector?: string | null;
};

const DEFAULT_SORT_DIRECTION: Record<SortKey, SortDirection> = {
  symbol: "asc",
  lastPrice: "desc",
  change: "desc",
  year: "desc",
  analyst: "desc",
  peg: "asc",
  debt: "asc",
  upside: "desc",
  yield: "desc",
  score: "desc",
  signal: "asc",
};

function recBadgeClass(action: string): string {
  const u = action.toUpperCase();
  if (u === "SELL")
    return "bg-red-600/12 text-red-700 dark:bg-red-400/18 dark:text-red-200";
  if (u === "REDUCE") return "bg-amber-500/15 text-amber-800 dark:bg-amber-400/20 dark:text-amber-200";
  if (u.startsWith("WAIT")) return "bg-muted/80 text-subtle dark:bg-white/[0.08]";
  return "bg-primary/15 text-primary dark:bg-primary/20 dark:text-primary";
}

function scoreTextClass(score: number | null | undefined): string {
  if (score == null || !Number.isFinite(score)) return "text-subtle";
  if (score >= 90) return "text-emerald-600 dark:text-emerald-400";
  if (score >= 80) return "text-emerald-600/90 dark:text-emerald-300";
  if (score >= 70) return "text-primary dark:text-primary";
  if (score >= 60) return "text-amber-600 dark:text-amber-300";
  if (score >= 50) return "text-red-600/85 dark:text-[#ff6157]";
  return "text-red-600 dark:text-[#ff6157]";
}

function upsideTextClass(upside: number | null | undefined): string {
  if (upside == null || !Number.isFinite(upside)) return "text-subtle";
  if (upside > 50) return "text-emerald-600 dark:text-emerald-400";
  if (upside >= 25) return "text-orange-600 dark:text-orange-400";
  return "text-red-600 dark:text-[#ff6157]";
  return "text-subtle";
}

function pegTextClass(peg: number | null | undefined): string {
  if (peg == null || !Number.isFinite(peg) || peg <= 0) return "text-subtle";
  if (peg <= 1) return "text-emerald-700 dark:text-emerald-400";
  if (peg > 2) return "text-red-700 dark:text-[#ff6157]";
  return "text-foreground";
}

function debtRatioTextClass(raw: number | null | undefined): string {
  if (raw == null || !Number.isFinite(raw) || raw < 0) return "text-subtle";
  const ratio = raw > 1 ? raw / 100 : raw;
  if (ratio < 0.5) return "text-emerald-700 dark:text-emerald-400";
  if (ratio > 1) return "text-red-700 dark:text-[#ff6157]";
  return "text-foreground";
}

function analystRatingTextClass(value: string | null | undefined): string {
  const rating = typeof value === "string" ? Number.parseFloat(value) : Number.NaN;
  if (!Number.isFinite(rating)) return "text-subtle";
  if (rating >= 4.5) return "text-emerald-600 dark:text-emerald-400";
  if (rating >= 4.0) return "text-emerald-600/90 dark:text-emerald-300";
  if (rating >= 3.5) return "text-primary dark:text-primary";
  if (rating >= 3.0) return "text-amber-600 dark:text-amber-300";
  if (rating >= 2.5) return "text-red-600/85 dark:text-[#ff6157]";
  return "text-red-600 dark:text-[#ff6157]";
}

function filterChipClass(active: boolean, tone: "green" | "gold") {
  const base = "no-ui-hover inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold leading-tight";
  if (!active) return `${base} border-border bg-background text-foreground`;
  if (tone === "green") return `${base} border-transparent bg-emerald-500/90 text-black`;
  return `${base} border-transparent bg-[#f3c74a] text-black`;
}

function filterIconButtonClass(active: boolean, tone: "green" | "gold") {
  const base = "no-ui-hover inline-flex h-6 w-6 items-center justify-center rounded-full border";
  if (!active) return `${base} border-border bg-background text-foreground`;
  if (tone === "green") return `${base} border-transparent bg-emerald-500/90 text-black`;
  return `${base} border-transparent bg-[#f3c74a] text-black`;
}

function candidatePassesRisk(
  candidate: QualifiedStockCandidate,
  riskAppetite: "Low" | "Medium" | "High",
  options?: { allowMissingAnalyst?: boolean }
): boolean {
  const marketCap = Number(candidate.market_cap) || 0;
  const analystRating = Number(candidate.analyst_average) || 0;
  const upside = Number(candidate.upside) || 0;
  const lowCap = 50_000_000_000;
  const mediumCap = 10_000_000_000;

  if (options?.allowMissingAnalyst && analystRating <= 0) {
    if (riskAppetite === "Low") return marketCap >= lowCap;
    if (riskAppetite === "Medium") return marketCap >= mediumCap;
    return marketCap > 0;
  }

  if (riskAppetite === "Low") {
    return marketCap >= lowCap && analystRating >= 4.5;
  }
  if (riskAppetite === "Medium") {
    const meetsLow = marketCap >= lowCap && analystRating >= 4.5;
    const meetsMedium = marketCap >= mediumCap && analystRating >= 4.0;
    return meetsLow || meetsMedium;
  }

  const meetsLow = marketCap >= lowCap && analystRating >= 4.5;
  const meetsMedium = marketCap >= mediumCap && analystRating >= 4.0;
  const hasHighUpside = upside > 25;
  const smallerCapOk = marketCap >= 10_000_000_000 && analystRating >= 3.5;
  return meetsLow || meetsMedium || hasHighUpside || smallerCapOk;
}

function formatMarketCapCompact(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "—";
  if (value >= 1_000_000_000_000) return `$${(value / 1_000_000_000_000).toFixed(1)}T`;
  if (value >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(1)}B`;
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(1)}M`;
  return `$${Math.round(value)}`;
}

/**
 * Watchlist matches iOS: holdings and unowned names. Holdings are green when
 * auto shortlisted by risk and score, and blue when they fall outside that list.
 * A pinned name is blue whether or not it is a holding. Other unowned names stay white.
 */
export default function WatchlistPage() {
  const stocks = usePortfolioStore((s) => s.stocks);
  const portfolioSize = usePortfolioStore((s) => s.portfolioSize);
  const limitWatchlistSize = usePortfolioStore((s) => s.limitWatchlistSize);
  const diversifyShortlistBySector = usePortfolioStore((s) => s.diversifyShortlistBySector);
  const guideEtfShareByRisk = usePortfolioStore((s) => s.guideEtfShareByRisk);
  const etfShareMinPctLow = usePortfolioStore((s) => s.etfShareMinPctLow);
  const etfShareMaxPctLow = usePortfolioStore((s) => s.etfShareMaxPctLow);
  const etfShareMinPctMedium = usePortfolioStore((s) => s.etfShareMinPctMedium);
  const etfShareMaxPctMedium = usePortfolioStore((s) => s.etfShareMaxPctMedium);
  const etfShareMinPctHigh = usePortfolioStore((s) => s.etfShareMinPctHigh);
  const etfShareMaxPctHigh = usePortfolioStore((s) => s.etfShareMaxPctHigh);
  const enableRiskFilter = usePortfolioStore((s) => s.enableRiskFilter);
  const riskAppetite = usePortfolioStore((s) => s.riskAppetite);
  const removeStock = usePortfolioStore((s) => s.removeStock);
  const addStock = usePortfolioStore((s) => s.addStock);
  const recalc = usePortfolioStore((s) => s.recalcMetrics);
  const [query, setQuery] = useState("");
  const [assetFilter, setAssetFilter] = useState<"all" | "etfs" | "companies">("all");
  const [showActionable, setShowActionable] = useState(false);
  const [shortlistFilter, setShortlistFilter] = useState<"" | "in" | "out">("in");
  const [holdingsFilter, setHoldingsFilter] = useState<"" | "held" | "unheld">("");
  const [pinNotice, setPinNotice] = useState<string | null>(null);
  const pinNoticeReady = useRef(false);
  const pinNoticeSource = useRef<"shortlist" | "holdings" | null>(null);
  useEffect(() => {
    if (!pinNoticeReady.current) {
      pinNoticeReady.current = true;
      return;
    }
    const message =
      pinNoticeSource.current === "shortlist"
        ? shortlistFilter === "in"
          ? "Shortlisted"
          : shortlistFilter === "out"
            ? "Not in Shortlisted"
            : "All"
        : holdingsFilter === "held"
          ? "Holding position"
          : holdingsFilter === "unheld"
            ? "Not Holding position"
            : "All";
    setPinNotice(message);
    const timer = window.setTimeout(() => setPinNotice(null), 2000);
    return () => window.clearTimeout(timer);
  }, [shortlistFilter, holdingsFilter]);

  useEffect(() => {
    if (!limitWatchlistSize && shortlistFilter === "out") {
      setShortlistFilter("");
    }
  }, [shortlistFilter, limitWatchlistSize]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [sort, setSort] = useState<SortKey>("symbol");
  const [sortDirection, setSortDirection] = useState<SortDirection>(DEFAULT_SORT_DIRECTION.symbol);
  const [removeTarget, setRemoveTarget] = useState<string | null>(null);

  const [removeError, setRemoveError] = useState<string | null>(null);
  const [detailSymbol, setDetailSymbol] = useState<string | null>(null);
  const [expandedSymbols, setExpandedSymbols] = useState<Set<string>>(() => new Set());
  const [qualifiedPickerOpen, setQualifiedPickerOpen] = useState(false);
  const [qualifiedPickerMode, setQualifiedPickerMode] = useState<CandidatePickerMode>("stocks");
  const [loadingQualified, setLoadingQualified] = useState(false);
  const [qualifiedError, setQualifiedError] = useState<string | null>(null);
  const [qualifiedCandidates, setQualifiedCandidates] = useState<QualifiedStockCandidate[]>([]);
  const [addingQualifiedSymbols, setAddingQualifiedSymbols] = useState<Record<string, boolean>>({});
  const watchlistStocks = useMemo(
    () => stocks.filter((s) => s.symbol !== "$CASH" && s.symbol !== "$SETTINGS"),
    [stocks]
  );
  const yearChangeBySymbol = useOneYearChangePercents(watchlistStocks);
  const shortlistedSymbols = useMemo(
    () =>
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
      }),
    [diversifyShortlistBySector, enableRiskFilter, etfShareMaxPctHigh, etfShareMaxPctLow, etfShareMaxPctMedium, etfShareMinPctHigh, etfShareMinPctLow, etfShareMinPctMedium, guideEtfShareByRisk, limitWatchlistSize, portfolioSize, riskAppetite, stocks]
  );
  const autoShortlistedSymbols = useMemo(
    () =>
      preferredSymbolsForShortlistIndicator(
        stocks.map((stock) => ({ ...stock, includeInShortlist: false, excludeFromShortlist: false })),
        {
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
        }
      ),
    [diversifyShortlistBySector, enableRiskFilter, etfShareMaxPctHigh, etfShareMaxPctLow, etfShareMaxPctMedium, etfShareMinPctHigh, etfShareMinPctLow, etfShareMinPctMedium, guideEtfShareByRisk, limitWatchlistSize, portfolioSize, riskAppetite, stocks]
  );
  const shortlistCapacity = useMemo(
    () =>
      shortlistCapacityDiagnostics(stocks, {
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
      }),
    [diversifyShortlistBySector, enableRiskFilter, etfShareMaxPctHigh, etfShareMaxPctLow, etfShareMaxPctMedium, etfShareMinPctHigh, etfShareMinPctLow, etfShareMinPctMedium, guideEtfShareByRisk, limitWatchlistSize, portfolioSize, riskAppetite, stocks]
  );
  const shouldShowShortlistCapacityAlert = limitWatchlistSize && (
    shortlistCapacity.alertLevel !== "none" ||
    shortlistCapacity.isUnderfilled ||
    shortlistCapacity.isBelowETFMinimumRange ||
    shortlistCapacity.isAboveETFMaximumRange
  );

  async function loadQualifiedCandidates(mode: CandidatePickerMode) {
    setLoadingQualified(true);
    setQualifiedError(null);
    try {
      const supabase = createClient();
      const existing = new Set(
        watchlistStocks.map((stock) => stock.symbol.trim().toUpperCase())
      );
      if (mode === "stocks") {
        const { data, error } = await supabase.rpc("get_top_recommended_stocks");
        if (error) throw new Error(error.message);
        const raw = (data ?? []) as QualifiedStockCandidate[];
        const deduped = new Map<string, QualifiedStockCandidate>();
        for (const row of raw) {
          const symbol = String(row.symbol ?? "").trim().toUpperCase();
          if (!symbol || existing.has(symbol)) continue;
          const candidate: QualifiedStockCandidate = {
            symbol,
            upside: Number(row.upside) || 0,
            analyst_average: Number(row.analyst_average) || 0,
            market_cap: Number(row.market_cap) || 0,
          };
          if (enableRiskFilter && !candidatePassesRisk(candidate, riskAppetite)) continue;
          const prior = deduped.get(symbol);
          if (!prior || candidate.upside > prior.upside) deduped.set(symbol, candidate);
        }
        const filtered = [...deduped.values()]
          .sort((a, b) => (b.upside - a.upside) || (b.market_cap - a.market_cap) || a.symbol.localeCompare(b.symbol));
        const symbols = filtered.map((row) => row.symbol);
        const metaBySymbol: Record<string, { sector: string | null; isEtf: boolean }> = {};
        if (symbols.length > 0) {
          const { data: tickerRows } = await supabase
            .from("ticker_data")
            .select("symbol, sector, is_etf")
            .in("symbol", symbols);
          for (const row of (tickerRows ?? []) as Array<{ symbol?: string; sector?: string | null; is_etf?: boolean | null }>) {
            const symbol = String(row.symbol ?? "").trim().toUpperCase();
            if (!symbol) continue;
            metaBySymbol[symbol] = {
              sector: typeof row.sector === "string" && row.sector.trim() ? row.sector.trim() : null,
              isEtf: row.is_etf === true,
            };
          }
        }
        const withSectors = filtered
          .filter((row) => metaBySymbol[row.symbol]?.isEtf !== true)
          .map((row) => ({
            ...row,
            sector: metaBySymbol[row.symbol]?.sector ?? null,
          }));
        const prioritized = prioritizeStockPickerByOpenSectors(
          withSectors,
          (row) => row.sector,
          shortlistNonETFSectorCounts(stocks, shortlistedSymbols),
          rankedStockSlotsForTopN(stocks, portfolioSize, {
            riskAppetite,
            guideEtfShareByRisk,
            etfShareMinPctLow,
            etfShareMaxPctLow,
            etfShareMinPctMedium,
            etfShareMaxPctMedium,
            etfShareMinPctHigh,
            etfShareMaxPctHigh,
          }),
          diversifyShortlistBySector
        );
        setQualifiedCandidates(prioritized.slice(0, 30));
      } else {
        const { data, error } = await supabase
          .from("ticker_data")
          .select("symbol, company_name, market_cap, analyst_average, analyst_target")
          .eq("is_etf", true)
          .or("sync_skip.eq.false,sync_skip.is.null")
          .order("market_cap", { ascending: false })
          .limit(400);
        if (error) throw new Error(error.message);
        const raw = (data ?? []) as Array<{
          symbol: string;
          company_name: string | null;
          market_cap: number | null;
          analyst_average: number | null;
          analyst_target: number | null;
        }>;
        const unique = new Map<string, (typeof raw)[number]>();
        for (const row of raw) {
          const symbol = String(row.symbol ?? "").trim().toUpperCase();
          if (!symbol || existing.has(symbol) || unique.has(symbol)) continue;
          unique.set(symbol, row);
        }
        const etfSymbols = [...unique.keys()];
        const lastPriceBySymbol: Record<string, number> = {};
        for (let i = 0; i < etfSymbols.length; i += 80) {
          const chunk = etfSymbols.slice(i, i + 80);
          const { data: priceRows } = await supabase
            .from("ticker_prices")
            .select("symbol, last_price")
            .in("symbol", chunk);
          for (const row of (priceRows ?? []) as Array<{ symbol?: string; last_price?: number | null }>) {
            const symbol = String(row.symbol ?? "").trim().toUpperCase();
            const last = Number(row.last_price) || 0;
            if (symbol && last > 0) lastPriceBySymbol[symbol] = last;
          }
        }
        const filtered = [...unique.values()]
          .map((row) => {
            const symbol = String(row.symbol ?? "").trim().toUpperCase();
            const marketCap = Number(row.market_cap) || 0;
            const lastPrice = lastPriceBySymbol[symbol] || 0;
            const target = Number(row.analyst_target) || 0;
            const upside = lastPrice > 0 && target > 0 ? ((target - lastPrice) / lastPrice) * 100 : 0;
            return {
              symbol,
              company_name: row.company_name,
              market_cap: marketCap,
              upside,
              analyst_average: Number(row.analyst_average) || 0,
            };
          })
          .filter((row) => {
            if (!row.symbol || row.market_cap <= 0) return false;
            if (enableRiskFilter && !candidatePassesRisk(row, riskAppetite, { allowMissingAnalyst: true })) {
              return false;
            }
            return true;
          })
          .sort((a, b) => (b.upside - a.upside) || (b.market_cap - a.market_cap) || a.symbol.localeCompare(b.symbol))
          .slice(0, 30);
        setQualifiedCandidates(filtered);
      }
    } catch (error) {
      setQualifiedError(
        error instanceof Error
          ? error.message
          : mode === "stocks"
            ? "Unable to load qualified stocks."
            : "Unable to load ETFs."
      );
      setQualifiedCandidates([]);
    } finally {
      setLoadingQualified(false);
    }
  }

  async function addQualifiedCandidate(symbol: string) {
    if (addingQualifiedSymbols[symbol]) return;
    setAddingQualifiedSymbols((prev) => ({ ...prev, [symbol]: true }));
    try {
      addStock({
        symbol,
        quantity: 0,
        averageCost: 0,
        lastPrice: 0,
        pendingOptimization: true,
        isETF: qualifiedPickerMode === "etfs" ? true : qualifiedPickerMode === "stocks" ? false : undefined,
      });
      recalc();
      await flushCurrentPortfolioSnapshotNow(true);
      setQualifiedCandidates((prev) => prev.filter((item) => item.symbol !== symbol));
    } catch (error) {
      setQualifiedError(error instanceof Error ? error.message : "Unable to add symbol.");
    } finally {
      setAddingQualifiedSymbols((prev) => ({ ...prev, [symbol]: false }));
    }
  }

  function isActionable(action: string | undefined): boolean {
    if (!action) return false;
    const normalized = action.toUpperCase();
    return normalized === "BUY" || normalized === "ADD" || normalized === "SELL" || normalized === "REDUCE";
  }

  function toggleSort(next: SortKey) {
    if (sort === next) {
      setSortDirection((dir) => (dir === "asc" ? "desc" : "asc"));
      return;
    }
    setSort(next);
    setSortDirection(DEFAULT_SORT_DIRECTION[next]);
  }

  const totalTrackedCount = watchlistStocks.length;

  const rows = useMemo(() => {
    const q = query.trim().toUpperCase();
    const filtered = watchlistStocks
      .filter((s) => {
        if (assetFilter === "etfs" && s.isETF !== true) return false;
        if (assetFilter === "companies" && s.isETF === true) return false;
        const pinned = s.includeInShortlist === true;
        const held = s.quantity > 0;
        const shortlisted = s.excludeFromShortlist !== true && (pinned || shortlistedSymbols.has(s.symbol));
        if (shortlistFilter === "in" && !shortlisted) return false;
        if (shortlistFilter === "out" && shortlisted) return false;
        if (holdingsFilter === "held" && !held) return false;
        if (holdingsFilter === "unheld" && held) return false;
        if (showActionable && !isActionable(s.recommendation?.action)) return false;
        if (!q) return true;
        return (
          s.symbol.includes(q) ||
          (s.name ?? "").toUpperCase().includes(q)
        );
      });

    filtered.sort((a, b) => {
      const analystA = Number.parseFloat(a.analystAvg ?? "");
      const analystB = Number.parseFloat(b.analystAvg ?? "");
      const upsideA = analystTargetUpsidePct(a.lastPrice, selectedAnalystTarget(a).value);
      const upsideB = analystTargetUpsidePct(b.lastPrice, selectedAnalystTarget(b).value);

      let cmp = 0;
      switch (sort) {
        case "symbol":
          cmp = a.symbol.localeCompare(b.symbol);
          break;
        case "lastPrice":
          cmp = (a.lastPrice ?? 0) - (b.lastPrice ?? 0);
          break;
        case "change":
          cmp = (a.dailyChangePercent ?? Number.NEGATIVE_INFINITY) - (b.dailyChangePercent ?? Number.NEGATIVE_INFINITY);
          break;
        case "year":
          cmp = (yearChangeBySymbol[a.symbol] ?? Number.NEGATIVE_INFINITY) - (yearChangeBySymbol[b.symbol] ?? Number.NEGATIVE_INFINITY);
          break;
        case "analyst":
          cmp = (Number.isFinite(analystA) ? analystA : Number.NEGATIVE_INFINITY) - (Number.isFinite(analystB) ? analystB : Number.NEGATIVE_INFINITY);
          break;
        case "peg":
          cmp = (a.peg != null && a.peg > 0 ? a.peg : Number.POSITIVE_INFINITY) - (b.peg != null && b.peg > 0 ? b.peg : Number.POSITIVE_INFINITY);
          break;
        case "debt":
          cmp = (a.debtToEquity != null && a.debtToEquity >= 0 ? a.debtToEquity : Number.POSITIVE_INFINITY) - (b.debtToEquity != null && b.debtToEquity >= 0 ? b.debtToEquity : Number.POSITIVE_INFINITY);
          break;
        case "upside":
          cmp = (upsideA ?? Number.NEGATIVE_INFINITY) - (upsideB ?? Number.NEGATIVE_INFINITY);
          break;
        case "yield": {
          const yieldA = a.dividendYield != null && a.dividendYield > 0 ? dividendYieldPercent(a.dividendYield) : Number.NEGATIVE_INFINITY;
          const yieldB = b.dividendYield != null && b.dividendYield > 0 ? dividendYieldPercent(b.dividendYield) : Number.NEGATIVE_INFINITY;
          cmp = yieldA - yieldB;
          break;
        }
        case "score":
          cmp = (a.score ?? Number.NEGATIVE_INFINITY) - (b.score ?? Number.NEGATIVE_INFINITY);
          break;
        case "signal":
          cmp = (a.recommendation?.action ?? "").localeCompare(b.recommendation?.action ?? "");
          break;
      }

      if (cmp === 0) return a.symbol.localeCompare(b.symbol);
      return sortDirection === "asc" ? cmp : -cmp;
    });

    return filtered;
  }, [assetFilter, holdingsFilter, query, shortlistFilter, shortlistedSymbols, showActionable, sort, sortDirection, watchlistStocks, yearChangeBySymbol]);

  /** Percentages from actively filtered rows (heart / ETFs / actionable / search). */
  const sectorMixLine = useMemo(() => {
    return shortlistSectorMixLine(stocks, new Set(rows.map((row) => row.symbol)));
  }, [rows, stocks]);

  async function persistWatchlistRemoval(symbol: string) {
    setRemoveError(null);
    const saved = await flushCurrentPortfolioSnapshotNow(true, { allowEmptyHoldings: true });
    if (!saved.error && !saved.skipped) return;
    const patched = await patchCurrentPortfolioSnapshotHoldings([symbol]);
    if (!patched.error && patched.patched) return;
    setRemoveError(
      saved.error?.message ??
        patched.error?.message ??
        `${symbol} was removed on this device, but the snapshot was not updated.`
    );
  }

  const hasActiveFilters = assetFilter !== "all" || showActionable || shortlistFilter !== "" || holdingsFilter !== "" || query.trim().length > 0;
  const watchlistCountText = hasActiveFilters ? `Showing ${rows.length} of ${totalTrackedCount}` : `Total: ${totalTrackedCount}`;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden">
      {removeError ? <p className="text-sm text-error">{removeError}</p> : null}
      <div className="flex shrink-0 flex-wrap justify-end gap-3">
        <CsvImportExportBar exportFilename="stocks-pm-watchlist.csv" importMode="watchlist" />
        <Link
          href="/csv-help"
          className="ui-hover-text self-center text-sm text-primary underline-offset-2 hover:underline"
        >
          CSV help
        </Link>
      </div>

      <div className="ui-hover-lift relative z-20 shrink-0 overflow-visible rounded-2xl border border-border bg-elevated px-3 py-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() =>
              setAssetFilter((value) =>
                value === "all" ? "etfs" : value === "etfs" ? "companies" : "all"
              )
            }
            className={filterChipClass(assetFilter !== "all", "green")}
            aria-pressed={assetFilter !== "all"}
            title={
              assetFilter === "all"
                ? "Showing ETFs and stocks. Tap to show ETFs only."
                : assetFilter === "etfs"
                  ? "Showing ETFs only. Tap to show stocks only."
                  : "Showing stocks only. Tap to show ETFs and stocks."
            }
          >
            {assetFilter === "all" ? "ETFs+Stocks" : assetFilter === "etfs" ? "ETFs" : "Stocks"}
          </button>
          <button
            type="button"
            onClick={() => setShowActionable((value) => !value)}
            className={filterChipClass(showActionable, "green")}
            aria-pressed={showActionable}
          >
            <ActionableFilterIcon active={showActionable} />
            Actionable
          </button>
          <div className="relative">
            {pinNotice && pinNoticeSource.current === "shortlist" ? (
              <p className="pointer-events-none absolute left-1/2 top-full z-20 mt-2 -translate-x-1/2 whitespace-nowrap rounded-full border border-border bg-elevated px-3 py-1 text-xs font-semibold text-foreground shadow-sm">
                {pinNotice}
              </p>
            ) : null}
            <button
              type="button"
              onClick={() => {
                pinNoticeSource.current = "shortlist";
                setShortlistFilter((value) => {
                  if (value === "") return "in";
                  if (value === "in") return limitWatchlistSize ? "out" : "";
                  return "";
                });
              }}
              className={filterChipClass(shortlistFilter !== "", "green")}
              aria-pressed={shortlistFilter !== ""}
              aria-label="Filter watchlist by shortlist"
              title={
                shortlistFilter === "in"
                  ? limitWatchlistSize
                    ? "Showing shortlisted names, including pins. Tap to show names that are not shortlisted."
                    : "Showing shortlisted names, including pins. Tap to show all stocks."
                  : shortlistFilter === "out"
                    ? "Showing names that are not shortlisted. Tap to show all names."
                    : "Showing all stocks. Tap to show shortlisted names, including pins."
              }
            >
              <ShortlistFilterHeartIcon
                active={shortlistFilter !== ""}
                notShortlisted={shortlistFilter === "out"}
              />
              {shortlistFilter === "in" ? "Shortlisted" : shortlistFilter === "out" ? "Not shortlisted" : "All stocks"}
            </button>
          </div>
          <div className="relative">
            {pinNotice && pinNoticeSource.current === "holdings" ? (
              <p className="pointer-events-none absolute left-1/2 top-full z-20 mt-2 -translate-x-1/2 whitespace-nowrap rounded-full border border-border bg-elevated px-3 py-1 text-xs font-semibold text-foreground shadow-sm">
                {pinNotice}
              </p>
            ) : null}
            <button
              type="button"
              onClick={() => {
                pinNoticeSource.current = "holdings";
                setHoldingsFilter((value) => {
                  if (value === "") return "held";
                  if (value === "held") return "unheld";
                  return "";
                });
              }}
              className={filterChipClass(holdingsFilter !== "", "green")}
              aria-pressed={holdingsFilter !== ""}
              aria-label="Filter watchlist by holdings"
              title={
                holdingsFilter === "held"
                  ? "Showing holdings. Tap to show names you do not hold."
                  : holdingsFilter === "unheld"
                    ? "Showing names you do not hold. Tap to show all names."
                    : "Showing all names. Tap to show holdings only."
              }
            >
              <HoldingsFilterBriefcaseIcon filter={holdingsFilter} />
              {holdingsFilter === "held" ? "Holdings" : holdingsFilter === "unheld" ? "Not holdings" : "All names"}
            </button>
          </div>
          <AddAssetButton
            idPrefix="watchlist-add"
            className={filterChipClass(false, "gold")}
            mode="stockOnly"
            onAdded={(symbol) => {
              setShortlistFilter("");
              setHoldingsFilter("");
              setAssetFilter("all");
              setShowActionable(false);
              setQuery(symbol);
              setSearchOpen(true);
            }}
          />
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            className={`${filterChipClass(false, "gold")} ${searchOpen ? "pointer-events-none invisible" : ""}`}
            aria-hidden={searchOpen}
            tabIndex={searchOpen ? -1 : 0}
          >
            Search
          </button>
          <p className="ml-auto shrink-0 text-xs text-subtle">{watchlistCountText}</p>
        </div>
        {sectorMixLine ? (
          <p className="mt-1 text-center text-[11px] leading-snug text-subtle">{sectorMixLine}</p>
        ) : null}
        {searchOpen ? (
          <div className="mt-2 flex justify-end">
            <input
              type="search"
              value={query}
              onChange={(event) => {
                const next = event.target.value;
                setQuery(next);
                if (!next) setSearchOpen(false);
              }}
              placeholder="Filter"
              className={`${fieldInputClass} w-40 rounded-lg px-3 py-1.5 text-sm`}
              aria-label="Filter watchlist symbols"
              autoFocus
            />
          </div>
        ) : null}
      </div>

      {shouldShowShortlistCapacityAlert ? (
        <div className="shrink-0 rounded-2xl border border-amber-400/35 bg-elevated px-4 py-3">
          {(() => {
            const copy = shortlistCapacityAlertCopy(shortlistCapacity, {
              enableRiskFilter,
              riskAppetite,
            });
            return (
              <>
          <p className="text-sm font-semibold text-foreground">{copy.title}</p>
          <p className="mt-1 text-xs text-subtle">{copy.body}</p>
          {copy.recommendation ? (
            <p className="mt-1 text-xs text-subtle">{copy.recommendation}</p>
          ) : null}
          {copy.showPickEtfs ? (
            <button
              type="button"
              onClick={() => {
                setQualifiedPickerMode("etfs");
                setQualifiedPickerOpen(true);
                void loadQualifiedCandidates("etfs");
              }}
              className="ui-hover-text mt-1 inline-flex text-xs font-semibold text-primary underline underline-offset-2"
            >
              Pick ETFs from list
            </button>
          ) : null}
          {copy.showPickStocks ? (
            <button
              type="button"
              onClick={() => {
                setQualifiedPickerMode("stocks");
                setQualifiedPickerOpen(true);
                void loadQualifiedCandidates("stocks");
              }}
              className="ui-hover-text mt-1 inline-flex text-xs font-semibold text-primary underline underline-offset-2"
            >
              Pick stocks from list
            </button>
          ) : null}
              </>
            );
          })()}
        </div>
      ) : null}

      <div className="table-scroll-frame w-full overflow-x-hidden rounded-2xl border border-border bg-elevated">
        <table className="w-full table-fixed text-xs sm:text-sm">
          <colgroup>
            <col className="w-8" />
            <col />
            <col className="md:hidden" />
            <col className="hidden md:table-column" />
            <col className="hidden md:table-column" />
            <col className="hidden md:table-column" />
            <col className="hidden md:table-column" />
            <col className="hidden md:table-column" />
            <col className="hidden md:table-column" />
            <col />
            <col className="hidden sm:table-column" />
            <col />
            <col className="hidden sm:table-column" />
            <col />
            <col className="hidden md:table-column" />
          </colgroup>
          <thead className="border-b border-zinc-400/70 bg-zinc-300 text-xs font-semibold uppercase tracking-wide text-subtle dark:border-zinc-600 dark:bg-zinc-700 [&_th]:bg-zinc-300 dark:[&_th]:bg-zinc-700">
            <tr>
              <th scope="col" className="px-1 py-2.5 sm:py-3">
                <span className="sr-only">Expand</span>
              </th>
              <SortableHeaderCell label="Symbol" column="symbol" activeColumn={sort} direction={sortDirection} onSort={toggleSort} align="center" className="px-1.5 py-2.5 sm:px-3 sm:py-3" title="Green ticker is shortlisted by risk and score. Blue ticker is a name you pinned, or a name you removed from the auto shortlist. Other tickers use the normal text color. The heart is filled when you hold the name and an outline when you do not. A blue heart with no slash is pinned. A green heart with no slash is shortlisted by risk and score. A heart in the normal text color with a slash is not shortlisted. A blue heart with a slash is a name you removed from the auto shortlist." />
              <SortableHeaderCell
                label="Last / Chg"
                column="lastPrice"
                activeColumn={sort}
                direction={sortDirection}
                onSort={toggleSort}
                align="center"
                className="px-1.5 py-2.5 md:hidden"
              />
              <SortableHeaderCell label="Last" column="lastPrice" activeColumn={sort} direction={sortDirection} onSort={toggleSort} align="center" className="hidden px-2 py-3 md:table-cell md:px-3" />
              <SortableHeaderCell label="Today %" column="change" activeColumn={sort} direction={sortDirection} onSort={toggleSort} align="center" className="hidden px-1 py-3 md:table-cell md:px-2" />
              <SortableHeaderCell label="1Y %" column="year" activeColumn={sort} direction={sortDirection} onSort={toggleSort} align="center" className="hidden px-1 py-3 text-foreground md:table-cell md:px-2" />
              <SortableHeaderCell label="Analyst Rating" column="analyst" activeColumn={sort} direction={sortDirection} onSort={toggleSort} align="center" className="hidden px-1 py-3 md:table-cell md:px-2" />
              <SortableHeaderCell label="PEG" column="peg" activeColumn={sort} direction={sortDirection} onSort={toggleSort} align="center" className="hidden px-2 py-3 md:table-cell md:px-3" />
              <SortableHeaderCell label="Debt ratio" column="debt" activeColumn={sort} direction={sortDirection} onSort={toggleSort} align="center" className="hidden px-2 py-3 md:table-cell md:px-3" />
              <SortableHeaderCell label="Potential Upside" column="upside" activeColumn={sort} direction={sortDirection} onSort={toggleSort} align="center" className="px-1.5 py-2.5 sm:px-3 sm:py-3" />
              <SortableHeaderCell label="Score" column="score" activeColumn={sort} direction={sortDirection} onSort={toggleSort} align="center" className="hidden px-2 py-3 sm:table-cell sm:px-3" />
              <SortableHeaderCell label="Div%" column="yield" activeColumn={sort} direction={sortDirection} onSort={toggleSort} align="center" className="px-1 py-2.5 sm:px-2 sm:py-3" />
              <th scope="col" className="hidden px-2 py-3 text-center text-xs font-semibold uppercase tracking-wide sm:table-cell sm:px-3">
                Shortlisted
              </th>
              <SortableHeaderCell label="Rec" column="signal" activeColumn={sort} direction={sortDirection} onSort={toggleSort} align="center" className="min-w-0 px-1.5 py-2.5 sm:hidden" />
              <SortableHeaderCell label="Recommendation" column="signal" activeColumn={sort} direction={sortDirection} onSort={toggleSort} align="center" className="hidden min-w-0 px-3 py-3 sm:table-cell" />
              <th scope="col" className="hidden px-2 py-3 text-center md:table-cell md:px-3">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-subtle md:hidden">
                  {(shortlistFilter !== "" || holdingsFilter !== "") && assetFilter === "all" && !showActionable && query.trim().length === 0
                    ? "Nothing matches these filters."
                    : assetFilter !== "all" && !showActionable && shortlistFilter === "" && holdingsFilter === "" && query.trim().length === 0
                      ? assetFilter === "etfs"
                        ? "No ETFs on your watchlist."
                        : "No companies on your watchlist."
                    : hasActiveFilters
                    ? "No symbols match the current filters. Reset the asset, Actionable, shortlist, or holdings filter to see every tracked name."
                    : "No watchlist symbols yet. Add a symbol in the toolbar above or import a watchlist CSV."}
                </td>
                <td colSpan={15} className="hidden px-4 py-8 text-center text-subtle md:table-cell sm:px-5">
                  {(shortlistFilter !== "" || holdingsFilter !== "") && assetFilter === "all" && !showActionable && query.trim().length === 0
                    ? "Nothing matches these filters."
                    : assetFilter !== "all" && !showActionable && shortlistFilter === "" && holdingsFilter === "" && query.trim().length === 0
                      ? assetFilter === "etfs"
                        ? "No ETFs on your watchlist."
                        : "No companies on your watchlist."
                    : hasActiveFilters
                    ? "No symbols match the current filters. Reset the asset, Actionable, shortlist, or holdings filter to see every tracked name."
                    : "No watchlist symbols yet. Add a symbol in the toolbar above or import a watchlist CSV."}
                </td>
              </tr>
            ) : (
              rows.map((s, index) => {
                const upside = analystTargetUpsidePct(s.lastPrice, selectedAnalystTarget(s).value);
                const rating = s.analystAvg?.trim();
                const yearPct = yearChangeBySymbol[s.symbol] ?? null;
                const expanded = expandedSymbols.has(s.symbol);
                const stripe = index % 2 === 0
                  ? "bg-white/90 dark:bg-[#171c26]"
                  : "bg-zinc-50/90 dark:bg-[#111827]";
                return (
                  <Fragment key={s.symbol}>
                  <tr
                    className={`cursor-pointer transition-colors duration-150 hover:bg-muted/50 dark:hover:bg-white/[0.04] ${stripe}`}
                    onClick={() => setDetailSymbol(s.symbol)}
                  >
                    <td className="px-1 py-2.5 align-middle sm:py-3">
                      <button
                        type="button"
                        aria-expanded={expanded}
                        aria-label={expanded ? `Fold ${s.symbol}` : `Expand ${s.symbol}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          setExpandedSymbols((current) => {
                            const next = new Set(current);
                            if (next.has(s.symbol)) next.delete(s.symbol);
                            else next.add(s.symbol);
                            return next;
                          });
                        }}
                        className="inline-flex h-6 w-6 items-center justify-center rounded-md text-subtle hover:text-foreground"
                      >
                        <ChevronRight className={`h-3.5 w-3.5 transition-transform ${expanded ? "rotate-90" : ""}`} />
                      </button>
                    </td>
                    <td className="min-w-0 px-1.5 py-2.5 align-middle font-medium text-foreground sm:px-2 sm:py-3">
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          setDetailSymbol(s.symbol);
                        }}
                        className={`ui-hover-text inline-flex max-w-full min-w-0 items-center justify-center gap-1 text-center hover:underline ${symbolShortlistTextClass(s, shortlistedSymbols, { limitWatchlistSize, mode: "watchlist", autoShortlisted: autoShortlistedSymbols })}`}
                      >
                        <span className="min-w-0 truncate">{s.symbol}</span>
                        <ShortlistHeart
                          held={s.quantity > 0}
                          appearance={shortlistHeartAppearance({
                            pinned: s.includeInShortlist === true,
                            excluded: s.excludeFromShortlist === true,
                            autoShortlisted: autoShortlistedSymbols.has(s.symbol),
                            shortlisted:
                              s.excludeFromShortlist !== true &&
                              (s.includeInShortlist === true || shortlistedSymbols.has(s.symbol)),
                          })}
                          className="h-2 w-2"
                        />
                      </button>
                    </td>
                    <td className="min-w-0 px-1.5 py-2.5 text-center tabular-nums md:hidden">
                      <div className="flex min-w-0 flex-col items-center leading-tight">
                        <span className="text-foreground">{formatDecimal(s.lastPrice ?? 0)}</span>
                        <span
                          className={
                            s.dailyChangePercent == null
                              ? "text-[11px] text-subtle"
                              : s.dailyChangePercent > 0
                                ? "text-[11px] font-bold text-emerald-700 dark:text-emerald-400"
                                : s.dailyChangePercent < 0
                                  ? "text-[11px] font-bold text-red-700 dark:text-[#ff6157]"
                                  : "text-[11px] text-subtle"
                          }
                        >
                          {s.dailyChangePercent != null ? formatPercent(s.dailyChangePercent, true) : "—"}
                        </span>
                        <span className="text-[11px] text-foreground">
                          {yearPct != null ? formatPercent(yearPct, true) : "—"} 1Y
                        </span>
                      </div>
                    </td>
                    <td className="hidden min-w-0 px-2 py-3 text-center tabular-nums text-subtle md:table-cell">{formatDecimal(s.lastPrice ?? 0)}</td>
                    <td
                      className={`hidden min-w-0 px-2 py-3 text-center tabular-nums font-bold md:table-cell ${
                        s.dailyChangePercent == null
                          ? "text-subtle"
                          : s.dailyChangePercent > 0
                            ? "text-emerald-700 dark:text-emerald-400"
                            : s.dailyChangePercent < 0
                              ? "text-red-700 dark:text-[#ff6157]"
                              : "text-subtle"
                      }`}
                    >
                      {s.dailyChangePercent != null ? formatPercent(s.dailyChangePercent, true) : "—"}
                    </td>
                    <td
                      className="hidden min-w-0 px-2 py-3 text-center tabular-nums text-foreground md:table-cell"
                      title="Percent change vs adjusted close about 1 year ago"
                    >
                      {yearPct != null ? formatPercent(yearPct, true) : "—"}
                    </td>
                    <td
                      className={`hidden min-w-0 px-2 py-3 text-center tabular-nums font-bold md:table-cell md:px-3 ${analystRatingTextClass(rating)}`}
                      title="Consensus / average rating when available from data refresh"
                    >
                      <span className="block truncate">{rating && !Number.isNaN(Number.parseFloat(rating)) ? formatDecimal(Number.parseFloat(rating)) : "—"}</span>
                    </td>
                    <td className={`hidden px-2 py-3 text-center tabular-nums font-bold md:table-cell md:px-3 ${pegTextClass(s.peg)}`}>
                      {s.peg != null && s.peg > 0 ? formatDecimal(s.peg) : "—"}
                    </td>
                    <td className={`hidden px-2 py-3 text-center tabular-nums font-bold md:table-cell md:px-3 ${debtRatioTextClass(s.debtToEquity)}`}>
                      {s.debtToEquity != null && s.debtToEquity >= 0 ? String(Math.round(s.debtToEquity)) : "—"}
                    </td>
                    <td
                      className={`min-w-0 px-1.5 py-2.5 text-center tabular-nums font-bold sm:px-3 sm:py-3 ${upsideTextClass(upside)}`}
                      title={
                        selectedAnalystTarget(s).value != null && s.lastPrice
                          ? `Target ${formatCurrency(selectedAnalystTarget(s).value ?? 0)} vs last ${formatCurrency(s.lastPrice)}`
                          : undefined
                      }
                    >
                      <span className="block truncate">{formatUpsidePct(upside)}</span>
                    </td>
                    <td className={`hidden min-w-0 px-2 py-3 text-center tabular-nums font-bold sm:table-cell sm:px-3 ${scoreTextClass(s.score)}`}>
                      <span className="block truncate text-center">{s.score != null ? formatScore(s.score) : "—"}</span>
                    </td>
                    <td className="min-w-0 px-1 py-2.5 text-center tabular-nums font-medium text-foreground sm:px-2 sm:py-3">
                      <span className="block truncate">
                        {s.dividendYield != null && s.dividendYield > 0
                          ? `${dividendYieldPercent(s.dividendYield).toFixed(1)}%`
                          : "—"}
                      </span>
                    </td>
                    <td className="hidden px-2 py-3 text-center font-medium text-subtle sm:table-cell sm:px-3">
                      {s.isShortlisted ? "Yes" : "No"}
                    </td>
                    <td className="min-w-0 px-1.5 py-2.5 text-center text-xs text-subtle sm:px-3 sm:py-3">
                      {s.recommendation ? (
                        <span
                          className={`inline-flex max-w-full items-center justify-center truncate rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide sm:px-2 sm:text-[11px] ${recBadgeClass(s.recommendation.action)}`}
                          title={s.recommendation.comments || s.recommendation.action}
                        >
                          {recommendationActionDisplay(s.recommendation.action)}
                        </span>
                      ) : (
                        <span className="block truncate">—</span>
                      )}
                    </td>
                    <td className="hidden px-2 py-3 text-center md:table-cell md:px-3">
                      {s.quantity <= 0 ? (
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            setRemoveTarget(s.symbol);
                          }}
                          className="ui-hover-text text-xs text-error hover:underline"
                        >
                          Remove
                        </button>
                      ) : null}
                    </td>
                  </tr>
                  {expanded ? (
                    <tr className={stockRowSummarySurfaceClass}>
                      <td colSpan={15} className={`border-t border-sky-200/70 p-0 dark:border-sky-300/15 ${stockRowSummarySurfaceClass}`}>
                        <StockRowSummary
                          stock={s}
                          holdingMode="watchlist"
                          onOpenDetails={() => setDetailSymbol(s.symbol)}
                        />
                      </td>
                    </tr>
                  ) : null}
                  </Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <ConfirmModal
        open={removeTarget != null}
        onClose={() => setRemoveTarget(null)}
        onConfirm={() => {
          if (!removeTarget) return;
          const sym = removeTarget.toUpperCase();
          removeStock(sym);
          void persistWatchlistRemoval(sym);
        }}
        title="Remove symbol?"
        description={
          removeTarget ? (
            <>
              Stop tracking <span className="font-medium text-foreground">{removeTarget}</span>? Holdings and history for this symbol disappear from the web view until you add it
              again.
            </>
          ) : null
        }
        confirmLabel="Remove"
        cancelLabel="Keep"
        variant="danger"
      />

      <AppModal open={qualifiedPickerOpen} onClose={() => setQualifiedPickerOpen(false)} size="md" stagger={false}>
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <h2 className="text-base font-semibold text-foreground">
            {qualifiedPickerMode === "stocks" ? "Qualified stocks from Supabase" : "Suggested ETFs from Supabase"}
          </h2>
          <button
            type="button"
            onClick={() => setQualifiedPickerOpen(false)}
            className="rounded-lg px-2 py-1 text-sm text-subtle hover:bg-muted/60 hover:text-foreground"
          >
            Close
          </button>
        </div>
        <div className="overflow-y-auto px-4 py-3">
          {loadingQualified ? (
            <p className="text-sm text-subtle">
              {qualifiedPickerMode === "stocks" ? "Loading qualified stocks…" : "Loading ETFs…"}
            </p>
          ) : null}
          {!loadingQualified && qualifiedError ? (
            <div className="space-y-2">
              <p className="text-sm text-error">{qualifiedError}</p>
              <button
                type="button"
                onClick={() => void loadQualifiedCandidates(qualifiedPickerMode)}
                className="ui-hover-pop rounded-lg border border-border px-3 py-1.5 text-sm text-foreground"
              >
                Retry
              </button>
            </div>
          ) : null}
          {!loadingQualified && !qualifiedError && qualifiedCandidates.length === 0 ? (
            <p className="text-sm text-subtle">
              {qualifiedPickerMode === "stocks"
                ? "No additional qualified stocks found right now."
                : "No additional ETFs found right now."}
            </p>
          ) : null}
          {!loadingQualified && !qualifiedError && qualifiedCandidates.length > 0 ? (
            <div className="divide-y divide-border">
              {qualifiedCandidates.map((candidate) => (
                <div key={candidate.symbol} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-foreground">{candidate.symbol}</p>
                    <p className="text-xs text-subtle">
                      {qualifiedPickerMode === "stocks"
                        ? `${candidate.sector ? `${candidate.sector} · ` : ""}Upside ${formatPercent(candidate.upside, true)} · Analyst ${formatDecimal(candidate.analyst_average)} · Cap ${formatMarketCapCompact(candidate.market_cap)}`
                        : `${candidate.company_name ?? "ETF"} · Upside ${formatPercent(candidate.upside, true)} · Cap ${formatMarketCapCompact(candidate.market_cap)}`}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void addQualifiedCandidate(candidate.symbol)}
                    disabled={addingQualifiedSymbols[candidate.symbol] === true}
                    className="ui-hover-pop rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-foreground disabled:opacity-60"
                  >
                    {addingQualifiedSymbols[candidate.symbol]
                      ? "Adding…"
                      : qualifiedPickerMode === "stocks"
                        ? "Add Stock"
                        : "Add ETF"}
                  </button>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </AppModal>

      <StockDetailModal symbol={detailSymbol} onClose={() => setDetailSymbol(null)} />
    </div>
  );
}
