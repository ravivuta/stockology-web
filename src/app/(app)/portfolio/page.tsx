"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { usePortfolioStore } from "@/store/portfolioStore";
import { analystTargetUpsidePct, formatScore, formatUpsidePct } from "@/lib/marketFormat";
import { CsvImportExportBar } from "@/components/portfolio/CsvImportExportBar";
import { AddAssetButton } from "@/components/portfolio/AddAssetForm";
import { PortfolioSimulateLink } from "@/components/nav/PortfolioSimulateLink";
import { StockDetailModal } from "@/components/stock/StockDetailModal";
import { ActionableFilterIcon, ShortlistFilterHeartIcon } from "@/components/stock/FilterBarIcons";
import { StockRowSummary, stockRowSummarySurfaceClass } from "@/components/stock/StockRowSummary";
import { SortableHeaderCell, type SortDirection } from "@/components/ui/SortableHeaderCell";
import { formatCurrency, formatDecimal, formatPercent, formatWholeCurrency } from "@/lib/numberFormat";
import { useOneYearChangePercents } from "@/hooks/useOneYearChangePercents";
import { dividendYieldPercent, preferredSymbolsForShortlistIndicator, recommendedWatchlistSize, selectedAnalystTarget, symbolShortlistTextClass } from "@/lib/ios-recommendation";
import { recommendationActionDisplay, recommendationBadgeClass } from "@/lib/recommendation";
import { fieldInputClass } from "@/lib/field-input";
import { cashByAccount, displayAccount, isCashSymbol, preferredAccountLabel } from "@/lib/cash-accounts";

type SortKey = "symbol" | "analyst" | "averageCost" | "costBasis" | "lastPrice" | "value" | "gainLoss" | "yield" | "peg" | "debt" | "upside" | "score" | "today" | "year" | "signal";

/** Matches iOS `PortfolioAssetFilter`: ETFs+Stocks / Stocks / ETFs via `isETF`. */
type AssetFilter = "all" | "stocks" | "etfs";

type OpenLotLike = { quantity: number; costBasis: number; account?: string };
type HoldingsVizMode = "bars" | "heatmap";
type HoldingsHeatmapItem = { symbol: string; weight: number; pnl: number; pnlPercent: number };
type HoldingsHeatmapTile = HoldingsHeatmapItem & { x: number; y: number; width: number; height: number };

function layoutHoldingsHeatmapTiles(items: HoldingsHeatmapItem[], width: number, height: number, gap = 2): HoldingsHeatmapTile[] {
  const filtered = items.filter((item) => item.weight > 0).sort((a, b) => b.weight - a.weight);
  if (filtered.length === 0 || width <= 1 || height <= 1) return [];

  const split = (list: HoldingsHeatmapItem[], x: number, y: number, w: number, h: number): HoldingsHeatmapTile[] => {
    if (list.length === 0) return [];
    if (list.length === 1) {
      return [{
        ...list[0],
        x: x + gap / 2,
        y: y + gap / 2,
        width: Math.max(0, w - gap),
        height: Math.max(0, h - gap),
      }];
    }

    const total = list.reduce((sum, item) => sum + item.weight, 0);
    let running = 0;
    let splitIndex = 0;
    for (let i = 0; i < list.length; i += 1) {
      running += list[i].weight;
      splitIndex = i;
      if (running >= total * 0.5) break;
    }
    splitIndex = Math.min(Math.max(splitIndex, 0), list.length - 2);
    const left = list.slice(0, splitIndex + 1);
    const right = list.slice(splitIndex + 1);
    const leftWeight = left.reduce((sum, item) => sum + item.weight, 0);
    const frac = leftWeight / Math.max(total, 0.0001);

    if (w >= h) {
      const w1 = w * frac;
      return [...split(left, x, y, w1, h), ...split(right, x + w1, y, w - w1, h)];
    }
    const h1 = h * frac;
    return [...split(left, x, y, w, h1), ...split(right, x, y + h1, w, h - h1)];
  };

  return split(filtered, 0, 0, width, height);
}

/** Account filter uses that account's open lots, matching iOS `displayMetrics`. */
function positionMetrics(
  stock: { quantity: number; averageCost: number; lastPrice?: number },
  openLots: OpenLotLike[] | undefined,
  accountFilter: string
): { quantity: number; averageCost: number; costBasis: number; value: number } {
  const price = stock.lastPrice ?? 0;
  if (accountFilter === "__all__") {
    const costBasis = stock.quantity * stock.averageCost;
    return { quantity: stock.quantity, averageCost: stock.averageCost, costBasis, value: stock.quantity * price };
  }
  const target = displayAccount(accountFilter).toLowerCase();
  const scoped = (openLots ?? []).filter(
    (lot) => (Number(lot.quantity) || 0) > 0.000001 && displayAccount(lot.account).toLowerCase() === target
  );
  const quantity = scoped.reduce((sum, lot) => sum + Math.max(0, lot.quantity), 0);
  const costBasis = scoped.reduce((sum, lot) => sum + Math.max(0, lot.quantity) * Math.max(0, lot.costBasis), 0);
  const averageCost = quantity > 0 ? costBasis / quantity : 0;
  return { quantity, averageCost, costBasis, value: quantity * price };
}

const DEFAULT_SORT_DIRECTION: Record<SortKey, SortDirection> = {
  symbol: "asc",
  analyst: "desc",
  averageCost: "desc",
  costBasis: "desc",
  lastPrice: "desc",
  value: "desc",
  gainLoss: "desc",
  yield: "desc",
  peg: "asc",
  debt: "asc",
  upside: "desc",
  score: "desc",
  today: "desc",
  year: "desc",
  signal: "asc",
};

function scoreTextClass(score: number | null | undefined): string {
  if (score == null || !Number.isFinite(score)) return "text-subtle";
  if (score >= 90) return "text-emerald-600 dark:text-emerald-400";
  if (score >= 80) return "text-emerald-600/90 dark:text-emerald-300";
  if (score >= 70) return "text-primary dark:text-primary";
  if (score >= 60) return "text-amber-600 dark:text-amber-300";
  if (score >= 50) return "text-[color:var(--status-loss)]";
  return "text-[color:var(--status-loss)]";
}

function analystRatingTextClass(value: string | null | undefined): string {
  const rating = typeof value === "string" ? Number.parseFloat(value) : Number.NaN;
  if (!Number.isFinite(rating)) return "text-subtle";
  if (rating >= 4.5) return "text-emerald-600 dark:text-emerald-400";
  if (rating >= 4.0) return "text-emerald-600/90 dark:text-emerald-300";
  if (rating >= 3.5) return "text-primary dark:text-primary";
  if (rating >= 3.0) return "text-amber-600 dark:text-amber-300";
  if (rating >= 2.5) return "text-[color:var(--status-loss)]";
  return "text-[color:var(--status-loss)]";
}

function pegTextClass(peg: number | null | undefined): string {
  if (peg == null || !Number.isFinite(peg) || peg <= 0) return "text-subtle";
  if (peg <= 1) return "text-emerald-700 dark:text-emerald-400";
  if (peg > 2) return "text-[color:var(--status-loss)]";
  return "text-foreground";
}

function debtRatioTextClass(raw: number | null | undefined): string {
  if (raw == null || !Number.isFinite(raw) || raw < 0) return "text-subtle";
  const ratio = raw > 1 ? raw / 100 : raw;
  if (ratio < 0.5) return "text-emerald-700 dark:text-emerald-400";
  if (ratio > 1) return "text-[color:var(--status-loss)]";
  return "text-foreground";
}

function upsideTextClass(upside: number | null | undefined): string {
  if (upside == null || !Number.isFinite(upside)) return "text-subtle";
  if (upside > 50) return "text-emerald-600 dark:text-emerald-400";
  if (upside >= 25) return "text-orange-600 dark:text-orange-400";
  return "text-[color:var(--status-loss)]";
  return "text-subtle";
}

function filterChipClass(active: boolean, tone: "green" | "gold") {
  const base = "no-ui-hover inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold leading-tight";
  if (!active) return `${base} border-border bg-background text-foreground`;
  if (tone === "green") return `${base} border-transparent bg-emerald-500/90 text-white`;
  return `${base} border-transparent bg-[#f3c74a] text-black`;
}

function filterIconButtonClass(active: boolean, tone: "green" | "gold") {
  const base = "no-ui-hover inline-flex h-6 w-6 items-center justify-center rounded-full border";
  if (!active) return `${base} border-border bg-background text-foreground`;
  if (tone === "green") return `${base} border-transparent bg-emerald-500/90 text-white`;
  return `${base} border-transparent bg-[#f3c74a] text-black`;
}

export default function PortfolioPage() {
  const stocks = usePortfolioStore((s) => s.stocks);
  const portfolioSize = usePortfolioStore((s) => s.portfolioSize);
  const limitWatchlistSize = usePortfolioStore((s) => s.limitWatchlistSize);
  const diversifyShortlistBySector = usePortfolioStore((s) => s.diversifyShortlistBySector);
  const enableRiskFilter = usePortfolioStore((s) => s.enableRiskFilter);
  const riskAppetite = usePortfolioStore((s) => s.riskAppetite);
  const guideEtfShareByRisk = usePortfolioStore((s) => s.guideEtfShareByRisk);
  const etfShareMinPctLow = usePortfolioStore((s) => s.etfShareMinPctLow);
  const etfShareMaxPctLow = usePortfolioStore((s) => s.etfShareMaxPctLow);
  const etfShareMinPctMedium = usePortfolioStore((s) => s.etfShareMinPctMedium);
  const etfShareMaxPctMedium = usePortfolioStore((s) => s.etfShareMaxPctMedium);
  const etfShareMinPctHigh = usePortfolioStore((s) => s.etfShareMinPctHigh);
  const etfShareMaxPctHigh = usePortfolioStore((s) => s.etfShareMaxPctHigh);
  const fixedIncomeByAccount = usePortfolioStore((s) => s.fixedIncomeByAccount);
  const lotsBySymbol = usePortfolioStore((s) => s.lotsBySymbol);
  const [sort, setSort] = useState<SortKey>("symbol");
  const [sortDirection, setSortDirection] = useState<SortDirection>(DEFAULT_SORT_DIRECTION.symbol);
  const [query, setQuery] = useState("");
  const [showActionable, setShowActionable] = useState(false);
  const [assetFilter, setAssetFilter] = useState<AssetFilter>("all");
  const [heartFilter, setHeartFilter] = useState<"" | "shortlisted" | "outside">("");
  const [heartNotice, setHeartNotice] = useState<string | null>(null);
  const heartNoticeReady = useRef(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [selectedAccount, setSelectedAccount] = useState<string>("__all__");
  const [holdingsVizMode, setHoldingsVizMode] = useState<HoldingsVizMode>("bars");
  const [detailSymbol, setDetailSymbol] = useState<string | null>(null);
  const [expandedSymbols, setExpandedSymbols] = useState<Set<string>>(() => new Set());
  const heatmapContainerRef = useRef<HTMLDivElement | null>(null);
  const [heatmapSize, setHeatmapSize] = useState({ width: 0, height: 0 });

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

  /** Portfolio page lists positions only; watchlist-only symbols (0 qty) stay in store for trading elsewhere. */
  const accountOptions = useMemo(() => {
    const names = new Map<string, string>();
    const remember = (account: string | null | undefined) => {
      const label = displayAccount(account);
      const key = label.toLowerCase();
      names.set(key, preferredAccountLabel(names.get(key), label));
    };
    for (const stock of stocks) {
      const lots = lotsBySymbol[stock.symbol];
      for (const lot of lots?.open ?? []) {
        if ((Number(lot.quantity) || 0) <= 0.005) continue;
        remember(lot.account);
      }
    }
    for (const account of Object.keys(cashByAccount(lotsBySymbol["$CASH"]))) {
      remember(account);
    }
    for (const [account, amount] of Object.entries(fixedIncomeByAccount)) {
      if (Number(amount) > 0.005) remember(account);
    }
    return [...names.values()].sort((a, b) => a.localeCompare(b));
  }, [stocks, lotsBySymbol, fixedIncomeByAccount]);

  const holdings = useMemo(() => stocks.filter((s) => s.quantity > 0 && s.symbol !== "$CASH"), [stocks]);
  const yearChangeBySymbol = useOneYearChangePercents(holdings);

  const stockMatchesAccount = useCallback((symbol: string): boolean => {
    if (selectedAccount === "__all__") return true;
    const target = displayAccount(selectedAccount).toLowerCase();
    const lots = lotsBySymbol[symbol];
    if (!lots || lots.open.length === 0) return displayAccount("").toLowerCase() === target;
    return lots.open.some((lot) => (Number(lot.quantity) || 0) > 0.005 && displayAccount(lot.account).toLowerCase() === target);
  }, [selectedAccount, lotsBySymbol]);
  const portfolioCountText = useMemo(() => {
    if (heartFilter !== "" || selectedAccount !== "__all__" || assetFilter !== "all") {
      let invested = 0;
      let currentValue = 0;
      for (const stock of holdings) {
        if (!stockMatchesAccount(stock.symbol)) continue;
        if (assetFilter === "stocks" && stock.isETF === true) continue;
        if (assetFilter === "etfs" && stock.isETF !== true) continue;
        const pinned = stock.includeInShortlist === true;
        const shortlisted = stock.excludeFromShortlist !== true && (pinned || shortlistedSymbols.has(stock.symbol));
        if (heartFilter === "shortlisted" && !shortlisted) continue;
        if (heartFilter === "outside" && shortlisted) continue;
        if (showActionable && !isActionable(stock.recommendation?.action)) continue;
        const q = query.trim().toUpperCase();
        if (q && !stock.symbol.includes(q)) continue;
        const metrics = positionMetrics(stock, lotsBySymbol[stock.symbol]?.open, selectedAccount);
        if (metrics.quantity <= 0) continue;
        const price = (stock.lastPrice ?? 0) > 0 ? (stock.lastPrice as number) : metrics.averageCost;
        invested += metrics.costBasis;
        currentValue += metrics.quantity * price;
      }
      const money = (value: number) => `$${formatWholeCurrency(value)}`;
      return `Invested ${money(invested)} · Value ${money(currentValue)}`;
    }

    if (selectedAccount === "__all__") {
      const stockHoldingsCount = stocks.filter((stock) => stock.quantity > 0 && stock.isETF !== true && !isCashSymbol(stock.symbol)).length;
      const etfHoldingsCount = stocks.filter((stock) => stock.quantity > 0 && stock.isETF === true).length;
      const recSize = recommendedWatchlistSize(portfolioSize);
      return `${stockHoldingsCount} Stocks/${recSize} recommended+${etfHoldingsCount} ETFs`;
    }

    return "";
  }, [assetFilter, heartFilter, holdings, lotsBySymbol, portfolioSize, query, selectedAccount, shortlistedSymbols, showActionable, stockMatchesAccount, stocks]);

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

  const rows = useMemo(() => {
    let r = [...holdings].filter((s) => stockMatchesAccount(s.symbol));
    const q = query.trim().toUpperCase();
    if (assetFilter === "stocks") r = r.filter((s) => s.isETF !== true);
    if (assetFilter === "etfs") r = r.filter((s) => s.isETF === true);
    if (heartFilter === "shortlisted") {
      r = r.filter((s) => s.excludeFromShortlist !== true && (s.includeInShortlist === true || shortlistedSymbols.has(s.symbol)));
    }
    if (heartFilter === "outside") {
      r = r.filter((s) => s.excludeFromShortlist === true || (s.includeInShortlist !== true && !shortlistedSymbols.has(s.symbol)));
    }
    if (showActionable) r = r.filter((s) => isActionable(s.recommendation?.action));
    if (q) r = r.filter((s) => s.symbol.includes(q));
    r.sort((a, b) => {
      const metricsA = positionMetrics(a, lotsBySymbol[a.symbol]?.open, selectedAccount);
      const metricsB = positionMetrics(b, lotsBySymbol[b.symbol]?.open, selectedAccount);
      const valueA = metricsA.value;
      const valueB = metricsB.value;
      const costBasisA = metricsA.costBasis;
      const costBasisB = metricsB.costBasis;
      const gainLossA = valueA - costBasisA;
      const gainLossB = valueB - costBasisB;
      const upsideA = analystTargetUpsidePct(a.lastPrice, selectedAnalystTarget(a).value);
      const upsideB = analystTargetUpsidePct(b.lastPrice, selectedAnalystTarget(b).value);
      const analystA = Number.parseFloat(a.analystAvg ?? "");
      const analystB = Number.parseFloat(b.analystAvg ?? "");
      const todayA = a.dailyChangePercent ?? Number.NEGATIVE_INFINITY;
      const todayB = b.dailyChangePercent ?? Number.NEGATIVE_INFINITY;
      const yearA = yearChangeBySymbol[a.symbol] ?? Number.NEGATIVE_INFINITY;
      const yearB = yearChangeBySymbol[b.symbol] ?? Number.NEGATIVE_INFINITY;

      let cmp = 0;
      switch (sort) {
        case "symbol":
          cmp = a.symbol.localeCompare(b.symbol);
          break;
        case "analyst":
          cmp = (Number.isFinite(analystA) ? analystA : Number.NEGATIVE_INFINITY) - (Number.isFinite(analystB) ? analystB : Number.NEGATIVE_INFINITY);
          break;
        case "averageCost":
          cmp = metricsA.averageCost - metricsB.averageCost;
          break;
        case "costBasis":
          cmp = costBasisA - costBasisB;
          break;
        case "lastPrice":
          cmp = (a.lastPrice ?? 0) - (b.lastPrice ?? 0);
          break;
        case "value":
          cmp = valueA - valueB;
          break;
        case "gainLoss": {
          const pctA = costBasisA > 0 ? Math.round((gainLossA / costBasisA) * 100) : Number.NEGATIVE_INFINITY;
          const pctB = costBasisB > 0 ? Math.round((gainLossB / costBasisB) * 100) : Number.NEGATIVE_INFINITY;
          cmp = pctA - pctB;
          break;
        }
        case "yield": {
          const yieldA = a.dividendYield != null && a.dividendYield > 0 ? dividendYieldPercent(a.dividendYield) : Number.NEGATIVE_INFINITY;
          const yieldB = b.dividendYield != null && b.dividendYield > 0 ? dividendYieldPercent(b.dividendYield) : Number.NEGATIVE_INFINITY;
          cmp = yieldA - yieldB;
          break;
        }
        case "peg":
          cmp = (a.peg != null && a.peg > 0 ? a.peg : Number.POSITIVE_INFINITY) - (b.peg != null && b.peg > 0 ? b.peg : Number.POSITIVE_INFINITY);
          break;
        case "debt":
          cmp = (a.debtToEquity != null && a.debtToEquity >= 0 ? a.debtToEquity : Number.POSITIVE_INFINITY) - (b.debtToEquity != null && b.debtToEquity >= 0 ? b.debtToEquity : Number.POSITIVE_INFINITY);
          break;
        case "upside":
          cmp = (upsideA ?? Number.NEGATIVE_INFINITY) - (upsideB ?? Number.NEGATIVE_INFINITY);
          break;
        case "score":
          cmp = (a.score ?? Number.NEGATIVE_INFINITY) - (b.score ?? Number.NEGATIVE_INFINITY);
          break;
        case "today":
          cmp = todayA - todayB;
          break;
        case "year":
          cmp = yearA - yearB;
          break;
        case "signal":
          cmp = (a.recommendation?.action ?? "").localeCompare(b.recommendation?.action ?? "");
          break;
      }

      if (cmp === 0) return a.symbol.localeCompare(b.symbol);
      return sortDirection === "asc" ? cmp : -cmp;
    });
    return r;
  }, [assetFilter, heartFilter, holdings, lotsBySymbol, query, selectedAccount, shortlistedSymbols, showActionable, sort, sortDirection, stockMatchesAccount, yearChangeBySymbol]);

  const holdingBarsUniverse = useMemo(() => {
    return holdings
      .map((stock) => {
        const metrics = positionMetrics(stock, lotsBySymbol[stock.symbol]?.open, selectedAccount);
        if (metrics.quantity <= 0.000001 || metrics.costBasis <= 0.0001) return null;
        const price = (stock.lastPrice ?? 0) > 0 ? (stock.lastPrice as number) : metrics.averageCost;
        const value = metrics.quantity * price;
        return {
          symbol: stock.symbol,
          costBasis: metrics.costBasis,
          pnl: value - metrics.costBasis,
        };
      })
      .filter((row): row is { symbol: string; costBasis: number; pnl: number } => row !== null)
      .sort((a, b) => b.costBasis - a.costBasis);
  }, [holdings, lotsBySymbol, selectedAccount]);

  const holdingBars = useMemo(() => {
    const universeBySymbol = new Map(holdingBarsUniverse.map((row) => [row.symbol, row]));
    return rows
      .map((stock) => universeBySymbol.get(stock.symbol) ?? null)
      .filter((row): row is { symbol: string; costBasis: number; pnl: number } => row !== null)
      .sort((a, b) => b.costBasis - a.costBasis);
  }, [rows, holdingBarsUniverse]);

  const holdingBarsScaleBase = useMemo(() => {
    const baseline = holdingBarsUniverse
      .map((row) => row.costBasis)
      .reduce((maxValue, value) => (value > maxValue ? value : maxValue), 1);
    return Math.max(baseline, 1);
  }, [holdingBarsUniverse]);

  const holdingsHeatmapTiles = useMemo(() => {
    const items: HoldingsHeatmapItem[] = holdingBars.map((row) => ({
      symbol: row.symbol,
      weight: Math.max(row.costBasis + row.pnl, 0.0001),
      pnl: row.pnl,
      pnlPercent: row.costBasis > 0 ? (row.pnl / row.costBasis) * 100 : 0,
    }));
    return layoutHoldingsHeatmapTiles(items, heatmapSize.width, heatmapSize.height, 0);
  }, [holdingBars, heatmapSize.height, heatmapSize.width]);

  useEffect(() => {
    if (holdingsVizMode !== "heatmap") return;
    const node = heatmapContainerRef.current;
    if (!node) return;
    const updateSize = () => {
      const rect = node.getBoundingClientRect();
      setHeatmapSize({
        width: Math.max(0, rect.width),
        height: Math.max(0, rect.height),
      });
    };
    const rafId = window.requestAnimationFrame(updateSize);
    const observer = new ResizeObserver(() => updateSize());
    observer.observe(node);
    return () => {
      window.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [holdingsVizMode, holdingBars.length]);

  useEffect(() => {
    if (!heartNoticeReady.current) {
      heartNoticeReady.current = true;
      return;
    }
    const message =
      heartFilter === "shortlisted"
        ? "Shortlisted"
        : heartFilter === "outside"
          ? "Not in Shortlisted"
          : "All";
    setHeartNotice(message);
    const timer = window.setTimeout(() => setHeartNotice(null), 2000);
    return () => window.clearTimeout(timer);
  }, [heartFilter]);

  useEffect(() => {
    if (!limitWatchlistSize && heartFilter === "outside") setHeartFilter("");
  }, [heartFilter, limitWatchlistSize]);

  useEffect(() => {
    setHoldingsVizMode("bars");
  }, []);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <PortfolioSimulateLink />
        <div className="flex flex-wrap gap-2">
          <CsvImportExportBar exportFilename="stocks-pm-portfolio.csv" compact importMode="portfolio" />
          <Link href="/csv-help" className="ui-hover-pop rounded-lg border border-primary/30 px-3 py-2 text-sm text-foreground dark:border-primary/25">
            CSV help
          </Link>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-visible">
        <section className="ui-hover-lift shrink-0 rounded-2xl border border-border bg-elevated px-3 py-2">
          <div className="mb-1.5 flex items-center gap-2">
            <h2 className="text-sm font-semibold tracking-tight">Holdings</h2>
            <select
              value={selectedAccount}
              onChange={(event) => setSelectedAccount(event.target.value)}
              aria-label="Account"
              className="rounded-md border border-border bg-background px-2 py-1 text-xs font-semibold text-foreground"
            >
              <option value="__all__">All Accounts</option>
              {accountOptions.map((account) => (
                <option key={account} value={account}>{account}</option>
              ))}
            </select>
            <div className="ml-auto inline-flex items-center gap-1 rounded-full bg-background/70 p-1">
              <button
                type="button"
                onClick={() => {
                  setHoldingsVizMode("bars");
                }}
                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${holdingsVizMode === "bars" ? "bg-elevated text-foreground" : "text-subtle"}`}
              >
                Bars
              </button>
              <button
                type="button"
                onClick={() => setHoldingsVizMode("heatmap")}
                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${holdingsVizMode === "heatmap" ? "bg-elevated text-foreground" : "text-subtle"}`}
              >
                Heat map
              </button>
            </div>
          </div>
          {holdingBars.length === 0 ? (
            <p className="py-6 text-center text-xs text-subtle">No holdings for the selected account.</p>
          ) : holdingsVizMode === "bars" ? (
            <div className="overflow-x-auto">
              <div className="flex h-24 min-w-max items-end gap-2 px-1 pb-1">
                {holdingBars.map((row) => {
                  const barHeight = Math.max(24, Math.min(72, 72 * (row.costBasis / holdingBarsScaleBase)));
                  const isGain = row.pnl >= 0;
                  const pnlAbs = Math.abs(row.pnl);
                  const total = Math.max(row.costBasis + Math.max(row.pnl, 0), row.costBasis, 0.0001);
                  const pnlHeight = Math.min(barHeight * 0.85, barHeight * (pnlAbs / total));
                  const baseHeight = Math.max(2, barHeight - pnlHeight);
                  return (
                    <button
                      key={row.symbol}
                      type="button"
                      onClick={() => setDetailSymbol(row.symbol)}
                      className="ui-hover-text flex w-10 shrink-0 flex-col items-center gap-0.5"
                    >
                      <span className="w-full truncate text-center text-[8px] font-semibold tabular-nums text-[color:var(--dashboard-chart-cost-basis)]">
                        {formatWholeCurrency(row.costBasis)}
                      </span>
                      <div className="w-5 overflow-hidden rounded-[4px]" style={{ height: `${barHeight}px` }}>
                        <div
                          style={{
                            height: `${pnlHeight}px`,
                            backgroundColor: isGain ? "var(--dashboard-chart-gain)" : "var(--dashboard-chart-loss)",
                          }}
                        />
                        <div
                          style={{
                            height: `${baseHeight}px`,
                            backgroundColor: "var(--dashboard-chart-cost-basis-stock)",
                          }}
                        />
                      </div>
                      <span className="w-full truncate text-center text-[8px]">{row.symbol}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="max-h-[50vh] overflow-y-auto">
              <div ref={heatmapContainerRef} className="relative h-[min(50vh,420px)] w-full overflow-hidden rounded-[10px]">
                {holdingsHeatmapTiles.map((tile) => {
                  const intensity = Math.min(1, Math.abs(tile.pnlPercent) / 25);
                  const colorVar = tile.pnl >= 0 ? "var(--dashboard-chart-gain)" : "var(--dashboard-chart-loss)";
                  const mix = 45 + 55 * intensity;
                  const showPercent = tile.height >= 36 && tile.width >= 44;
                  return (
                    <button
                      key={tile.symbol}
                      type="button"
                      onClick={() => setDetailSymbol(tile.symbol)}
                      className="ui-hover-pop absolute m-0 overflow-hidden border-0 p-1.5 text-left text-white"
                      style={{
                        left: heatmapSize.width > 0 ? `${(tile.x / heatmapSize.width) * 100}%` : "0%",
                        top: heatmapSize.height > 0 ? `${(tile.y / heatmapSize.height) * 100}%` : "0%",
                        width: heatmapSize.width > 0 ? `${(tile.width / heatmapSize.width) * 100}%` : "0%",
                        height: heatmapSize.height > 0 ? `${(tile.height / heatmapSize.height) * 100}%` : "0%",
                        backgroundColor: `color-mix(in srgb, ${colorVar} ${mix}%, #111827)`,
                      }}
                    >
                      <div className="truncate text-[10px] font-bold">{tile.symbol}</div>
                      {showPercent ? (
                        <div className="truncate text-[9px] font-semibold tabular-nums">{`${tile.pnlPercent >= 0 ? "+" : ""}${Math.round(tile.pnlPercent)}%`}</div>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        <div className="ui-hover-lift relative z-20 shrink-0 overflow-visible rounded-2xl border border-border bg-elevated px-3 py-1">
          <div className="grid grid-cols-5 gap-1.5">
            <button
              type="button"
              onClick={() =>
                setAssetFilter((value) =>
                  value === "all" ? "etfs" : value === "etfs" ? "stocks" : "all"
                )
              }
              className={`${filterChipClass(assetFilter !== "all", "green")} w-full justify-center`}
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
              className={`${filterChipClass(showActionable, "green")} w-full justify-center`}
              aria-pressed={showActionable}
            >
              <ActionableFilterIcon active={showActionable} />
              Actionable
            </button>
            <div className="relative w-full">
            {heartNotice ? (
              <p className="pointer-events-none absolute left-1/2 top-full z-20 mt-2 -translate-x-1/2 whitespace-nowrap rounded-full border border-border bg-elevated px-3 py-1 text-xs font-semibold text-foreground shadow-sm">
                {heartNotice}
              </p>
            ) : null}
            <button
              type="button"
              onClick={() =>
                setHeartFilter((value) => {
                  if (value === "") return "shortlisted";
                  if (value === "shortlisted") return limitWatchlistSize ? "outside" : "";
                  return "";
                })
              }
              className={`${filterChipClass(heartFilter !== "", "green")} w-full justify-center`}
              aria-pressed={heartFilter !== ""}
              aria-label="Filter holdings by shortlist"
              title={
                heartFilter === "shortlisted"
                  ? limitWatchlistSize
                    ? "Showing shortlisted holdings, including pins. Tap to show holdings outside the shortlist."
                    : "Showing shortlisted holdings, including pins. Tap to show all holdings."
                  : heartFilter === "outside"
                    ? "Showing holdings outside the shortlist. Tap to show all holdings."
                    : "Showing all holdings. Tap to show shortlisted holdings, including pins."
              }
            >
              <ShortlistFilterHeartIcon
                active={heartFilter !== ""}
                notShortlisted={heartFilter === "outside"}
              />
              {heartFilter === "shortlisted" ? "Shortlisted" : heartFilter === "outside" ? "Not shortlisted" : "All holdings"}
            </button>
            </div>
            <AddAssetButton idPrefix="portfolio-add" className={`${filterChipClass(false, "green")} w-full justify-center`} />
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className={`${filterChipClass(false, "green")} w-full justify-center ${searchOpen ? "pointer-events-none invisible" : ""}`}
              aria-hidden={searchOpen}
              tabIndex={searchOpen ? -1 : 0}
            >
              Search
            </button>
          </div>
          <p className="mt-1 text-right text-xs text-subtle">{portfolioCountText}</p>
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
                aria-label="Filter portfolio symbols"
                autoFocus
              />
            </div>
          ) : null}
        </div>

        <div className="table-scroll-frame ui-hover-lift overflow-x-hidden rounded-2xl border border-border bg-elevated">
            <table className="w-full table-fixed text-xs sm:text-sm">
              <colgroup>
                <col className="w-8" />
                <col />
                <col className="md:hidden" />
                <col className="hidden md:table-column" />
                <col className="hidden md:table-column" />
                <col className="hidden md:table-column" />
                <col className="hidden sm:table-column" />
                <col className="hidden md:table-column" />
                <col />
                <col className="hidden md:table-column" />
                <col />
                <col className="hidden md:table-column" />
                <col className="hidden md:table-column" />
                <col className="hidden md:table-column" />
                <col className="hidden md:table-column" />
                <col />
              </colgroup>
              <thead className="table-head-surface border-b text-subtle">
                <tr>
                  <th scope="col" className="px-1 pb-2 pt-2.5 md:pt-3">
                    <span className="sr-only">Expand</span>
                  </th>
                  <SortableHeaderCell label="Symbol" column="symbol" activeColumn={sort} direction={sortDirection} onSort={toggleSort} align="center" className="px-1 pb-2 pt-2.5 md:px-2 md:pt-3" title="Green ticker is a holding shortlisted by risk and score. Blue ticker is a holding you pinned, or a holding you removed from the auto shortlist. Other holdings use the normal text color. Open a holding to see the heart. The heart is filled when you hold the name and an outline when you do not. A blue heart with no slash is pinned. A green heart with no slash is shortlisted by risk and score. A heart in the normal text color with a slash is not shortlisted. A blue heart with a slash is a holding you removed from the auto shortlist." />
                  <SortableHeaderCell label="Last / Chg" column="lastPrice" activeColumn={sort} direction={sortDirection} onSort={toggleSort} align="center" className="px-1 pb-2 pt-2.5 md:hidden" />
                  <SortableHeaderCell label="Last" column="lastPrice" activeColumn={sort} direction={sortDirection} onSort={toggleSort} align="center" className="hidden px-2 pb-2 pt-3 md:table-cell" />
                  <SortableHeaderCell label="Chg" column="today" activeColumn={sort} direction={sortDirection} onSort={toggleSort} align="center" className="hidden px-1 pb-2 pt-3 md:table-cell md:px-2" />
                  <SortableHeaderCell label="1Y %" column="year" activeColumn={sort} direction={sortDirection} onSort={toggleSort} align="center" className="hidden px-1 pb-2 pt-3 text-foreground md:table-cell md:px-2" />
                  <SortableHeaderCell label="Avg" column="averageCost" activeColumn={sort} direction={sortDirection} onSort={toggleSort} align="center" className="hidden px-2 pb-2 pt-2.5 sm:table-cell md:px-2 md:pt-3" />
                  <SortableHeaderCell label="Costbasis" column="costBasis" activeColumn={sort} direction={sortDirection} onSort={toggleSort} align="center" className="hidden px-2 pb-2 pt-3 md:table-cell" />
                  <SortableHeaderCell label="Gain" column="gainLoss" activeColumn={sort} direction={sortDirection} onSort={toggleSort} align="center" className="px-1 pb-2 pt-2.5 md:px-2 md:pt-3" />
                  <SortableHeaderCell label="Div%" column="yield" activeColumn={sort} direction={sortDirection} onSort={toggleSort} align="center" className="hidden px-1 pb-2 pt-2.5 md:table-cell md:px-2 md:pt-3" />
                  <SortableHeaderCell label="Analyst Rating" column="analyst" activeColumn={sort} direction={sortDirection} onSort={toggleSort} align="center" className="px-1 pb-2 pt-2.5 md:px-2 md:pt-3" />
                  <SortableHeaderCell label="PEG" column="peg" activeColumn={sort} direction={sortDirection} onSort={toggleSort} align="center" className="hidden px-1 pb-2 pt-2.5 md:table-cell md:px-2 md:pt-3" />
                  <SortableHeaderCell label="Debt ratio" column="debt" activeColumn={sort} direction={sortDirection} onSort={toggleSort} align="center" className="hidden px-1 pb-2 pt-2.5 md:table-cell md:px-2 md:pt-3" />
                  <SortableHeaderCell label="Potential Upside" column="upside" activeColumn={sort} direction={sortDirection} onSort={toggleSort} align="center" className="hidden px-1 pb-2 pt-3 md:table-cell md:px-2" />
                  <SortableHeaderCell label="Score" column="score" activeColumn={sort} direction={sortDirection} onSort={toggleSort} align="center" className="hidden px-1 pb-2 pt-3 md:table-cell md:px-2" />
                  <SortableHeaderCell label="Rec" column="signal" activeColumn={sort} direction={sortDirection} onSort={toggleSort} align="center" className="px-1 pb-2 pt-2.5 sm:hidden" />
                  <SortableHeaderCell label="Recommendation" column="signal" activeColumn={sort} direction={sortDirection} onSort={toggleSort} align="center" className="hidden px-2 pb-2 pt-3 sm:table-cell" />
                </tr>
              </thead>
              <tbody>
                {rows.flatMap((s, index) => {
                  const metrics = positionMetrics(s, lotsBySymbol[s.symbol]?.open, selectedAccount);
                  const value = metrics.value;
                  const costBasis = metrics.costBasis;
                  const gainLoss = value - costBasis;
                  const gainLossPct = costBasis > 0 ? (gainLoss / costBasis) * 100 : null;
                  const upside = analystTargetUpsidePct(s.lastPrice, selectedAnalystTarget(s).value);
                  const d = s.dailyChangePercent;
                  const yearPct = yearChangeBySymbol[s.symbol] ?? null;
                  const expanded = expandedSymbols.has(s.symbol);
                  const stripe = index % 2 === 0
                    ? "table-row"
                    : "table-row-alt";
                  return (
                    <Fragment key={s.symbol}>
                    <tr
                      className={`cursor-pointer transition-colors duration-150 ${stripe}`}
                      onClick={() => setDetailSymbol(s.symbol)}
                    >
                      <td className="px-1 py-2.5 align-middle md:py-3">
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
                      <td className="min-w-0 px-1 py-2.5 align-middle text-center md:px-2 md:py-3">
                        <div className="min-w-0">
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              setDetailSymbol(s.symbol);
                            }}
                            className={`ui-hover-text inline-flex max-w-full items-center justify-center gap-1 hover:underline ${symbolShortlistTextClass(s, shortlistedSymbols, { limitWatchlistSize, mode: "portfolio", autoShortlisted: autoShortlistedSymbols })}`}
                          >
                            <span className={`truncate ${s.isETF === true ? "rounded-sm border border-current px-0.5" : ""}`}>{s.symbol}</span>
                          </button>
                        </div>
                      </td>
                      <td className="min-w-0 px-1 py-2.5 text-center tabular-nums md:hidden md:px-2">
                        <div className="flex min-w-0 flex-col items-center leading-tight">
                          <span className="text-foreground">{formatCurrency(s.lastPrice ?? 0)}</span>
                          <span
                            className={
                              d == null
                                ? "text-[11px] text-subtle"
                                : d > 0
                                  ? "text-[11px] font-bold text-emerald-700 dark:text-primary"
                                  : d < 0
                                    ? "text-[11px] font-bold text-[color:var(--status-loss)]"
                                    : "text-[11px] text-subtle"
                            }
                          >
                            {d != null && Number.isFinite(d) ? formatPercent(d, true) : "—"}
                          </span>
                          <span className="text-[11px] text-foreground">
                            {yearPct != null ? formatPercent(yearPct, true) : "—"} 1Y
                          </span>
                        </div>
                      </td>
                      <td className="hidden min-w-0 px-2 py-3 text-center tabular-nums text-foreground md:table-cell">{formatCurrency(s.lastPrice ?? 0)}</td>
                      <td
                        className={`hidden min-w-0 px-2 py-3 text-center tabular-nums font-bold md:table-cell ${
                          d == null ? "text-subtle" : d > 0 ? "text-emerald-700 dark:text-primary" : d < 0 ? "text-[color:var(--status-loss)]" : "text-subtle"
                        }`}
                      >
                        {d != null && Number.isFinite(d) ? formatPercent(d, true) : "—"}
                      </td>
                      <td
                        className="hidden min-w-0 px-2 py-3 text-center tabular-nums text-foreground md:table-cell"
                        title="Percent change vs adjusted close about 1 year ago"
                      >
                        {yearPct != null ? formatPercent(yearPct, true) : "—"}
                      </td>
                      <td className="hidden min-w-0 px-2 py-2.5 text-center tabular-nums text-foreground sm:table-cell md:px-2 md:py-3">{formatCurrency(metrics.averageCost)}</td>
                      <td className="hidden min-w-0 px-2 py-3 text-center tabular-nums text-foreground md:table-cell">{formatWholeCurrency(costBasis)}</td>
                      <td className="min-w-0 px-1 py-2.5 text-center tabular-nums md:px-2 md:py-3">
                        <span
                          className={`font-bold ${
                            gainLoss > 0
                              ? "text-emerald-700 dark:text-primary"
                              : gainLoss < 0
                                ? "text-[color:var(--status-loss)]"
                                : "text-subtle"
                          }`}
                        >
                          {gainLossPct == null
                            ? "—"
                            : `${Math.round(gainLossPct) >= 0 ? "+" : ""}${Math.round(gainLossPct)}%`}
                        </span>
                      </td>
                      <td className="hidden px-2 py-3 text-center tabular-nums font-medium text-foreground md:table-cell md:px-3">
                        {s.dividendYield != null && s.dividendYield > 0
                          ? `${dividendYieldPercent(s.dividendYield).toFixed(1)}%`
                          : "—"}
                      </td>
                      <td
                        className={`px-2 py-2.5 text-center tabular-nums font-bold md:px-3 md:py-3 ${analystRatingTextClass(s.analystAvg)}`}
                        title="Consensus / average rating when available from data refresh"
                      >
                        {s.analystAvg != null && Number.isFinite(Number.parseFloat(s.analystAvg))
                          ? formatDecimal(Number.parseFloat(s.analystAvg))
                          : "—"}
                      </td>
                      <td className={`hidden px-2 py-3 text-center tabular-nums font-bold md:table-cell md:px-3 ${pegTextClass(s.peg)}`}>
                        {s.peg != null && s.peg > 0 ? formatDecimal(s.peg) : "—"}
                      </td>
                      <td className={`hidden px-2 py-3 text-center tabular-nums font-bold md:table-cell md:px-3 ${debtRatioTextClass(s.debtToEquity)}`}>
                        {s.debtToEquity != null && s.debtToEquity >= 0 ? String(Math.round(s.debtToEquity)) : "—"}
                      </td>
                      <td className={`hidden min-w-0 px-2 py-3 text-center tabular-nums font-bold md:table-cell ${upsideTextClass(upside)}`}>
                        {formatUpsidePct(upside)}
                      </td>
                      <td className={`hidden min-w-0 px-2 py-3 text-center tabular-nums font-medium md:table-cell ${scoreTextClass(s.score)}`}>{s.score != null ? formatScore(s.score) : "—"}</td>
                      <td className="min-w-0 px-1 py-2.5 align-middle text-center md:px-2 md:py-3">
                        {s.recommendation ? (
                          <span
                            className={`inline-flex max-w-full items-center justify-center truncate rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide sm:px-2 sm:text-[11px] ${recommendationBadgeClass(s.recommendation.action)}`}
                            title={s.recommendation.comments || s.recommendation.action}
                          >
                            {recommendationActionDisplay(s.recommendation.action)}
                          </span>
                        ) : (
                          <span className="text-subtle">—</span>
                        )}
                      </td>
                    </tr>
                    {expanded ? (
                      <tr className={stockRowSummarySurfaceClass}>
                        <td colSpan={16} className={`border-t border-[#e2e8e0] p-0 dark:border-sky-300/15 ${stockRowSummarySurfaceClass}`}>
                          <StockRowSummary
                            stock={s}
                            holdingMode="portfolio"
                            holding={{
                              quantity: metrics.quantity,
                              averageCost: metrics.averageCost,
                              costBasis,
                              value,
                            }}
                            onOpenDetails={() => setDetailSymbol(s.symbol)}
                          />
                        </td>
                      </tr>
                    ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
            {rows.length === 0 && (
              <p className="p-6 text-center text-subtle">
                {holdings.length === 0
                  ? "You don’t have any holdings yet. Add a holding above or import positions from CSV."
                  : assetFilter !== "all" && query.trim().length === 0 && heartFilter === ""
                    ? assetFilter === "etfs"
                      ? "No ETF holdings match this filter."
                      : "No company holdings match this filter."
                    : heartFilter !== "" && query.trim().length === 0
                      ? "No holdings match this shortlist filter."
                      : "No holdings match your search."}
              </p>
            )}
        </div>

      </div>

      <StockDetailModal symbol={detailSymbol} onClose={() => setDetailSymbol(null)} />
    </div>
  );
}
