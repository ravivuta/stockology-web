"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Search, SlidersHorizontal } from "lucide-react";
import { PortfolioSimulateLink } from "@/components/nav/PortfolioSimulateLink";
import { AddAssetButton } from "@/components/portfolio/AddAssetForm";
import { CsvImportExportBar } from "@/components/portfolio/CsvImportExportBar";
import { HoldingsHeatMap, PaidAndGainedBars, type HoldingBar } from "@/components/portfolio/HoldingsCharts";
import { PerformanceChart } from "@/components/dashboard/PerformanceChart";
import { positionMetrics } from "@/components/portfolio/holdingsMath";
import { HoldingsTable, type HoldingRow, type HoldingsView, type SortKey } from "@/components/portfolio/HoldingsTable";
import { AccountTabs, ALL_ACCOUNTS, AssetSplit } from "@/components/portfolio/PortfolioSummary";
import { ActionableFilterIcon, ShortlistFilterHeartIcon } from "@/components/stock/FilterBarIcons";
import { StockDetailModal } from "@/components/stock/StockDetailModal";
import { Button, Change, EmptyState, IconButton, PageHeader, SectionTitle, Segmented } from "@/components/ui/kit";
import type { SortDirection } from "@/components/ui/SortableHeaderCell";
import { useOneYearChangePercents } from "@/hooks/useOneYearChangePercents";
import { buyRange } from "@/app/(app)/watchlist/watchlistRows";
import { accountBalances } from "@/lib/account-balances";
import { glassFilterToggle } from "@/lib/appCtaClasses";
import { accountKey, cashByAccount, displayAccount, preferredAccountLabel } from "@/lib/cash-accounts";
import { dividendYieldPercent, preferredSymbolsForShortlistIndicator, recommendedWatchlistSize, selectedAnalystTarget, symbolShortlistTextClass } from "@/lib/ios-recommendation";
import { analystTargetUpsidePct } from "@/lib/marketFormat";
import { formatWholeCurrency } from "@/lib/numberFormat";
import { usePortfolioStore } from "@/store/portfolioStore";

/** Matches iOS `PortfolioAssetFilter`: ETFs+Stocks / Stocks / ETFs via `isETF`. */
type AssetFilter = "all" | "stocks" | "etfs";
type ShortlistFilter = "" | "shortlisted" | "outside";

/** A filter that is narrowing the list reads green. */
const FILTER_ON = "text-emerald-700 dark:text-emerald-400";

const DEFAULT_SORT_DIRECTION: Record<SortKey, SortDirection> = {
  symbol: "asc",
  shares: "desc",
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

function isActionable(action: string | undefined): boolean {
  if (!action) return false;
  const normalized = action.toUpperCase();
  return normalized === "BUY" || normalized === "ADD" || normalized === "SELL" || normalized === "REDUCE";
}

export default function PortfolioPage() {
  const searchParams = useSearchParams();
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
  const etfProfitTarget = usePortfolioStore((s) => s.etfProfitTarget);
  const stockProfitTarget = usePortfolioStore((s) => s.stockProfitTarget);
  const lotsBySymbol = usePortfolioStore((s) => s.lotsBySymbol);
  const [sort, setSort] = useState<SortKey>("value");
  const [sortDirection, setSortDirection] = useState<SortDirection>(DEFAULT_SORT_DIRECTION.value);
  const [query, setQuery] = useState("");
  const [showActionable, setShowActionable] = useState(false);
  const [assetFilter, setAssetFilter] = useState<AssetFilter>("all");
  const [heartFilter, setHeartFilter] = useState<ShortlistFilter>("");
  const [selectedAccount, setSelectedAccount] = useState<string>(ALL_ACCOUNTS);
  const [chart, setChart] = useState<"bars" | "heatmap">("bars");
  const [chartView, setChartView] = useState<"positions" | "performance">("positions");
  const [performanceOptionsHost, setPerformanceOptionsHost] = useState<HTMLDivElement | null>(null);
  const [view, setView] = useState<HoldingsView>("position");
  const [detailSymbol, setDetailSymbol] = useState<string | null>(null);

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
    if (selectedAccount === ALL_ACCOUNTS) return true;
    const target = displayAccount(selectedAccount).toLowerCase();
    const lots = lotsBySymbol[symbol];
    if (!lots || lots.open.length === 0) return displayAccount("").toLowerCase() === target;
    return lots.open.some((lot) => (Number(lot.quantity) || 0) > 0.005 && displayAccount(lot.account).toLowerCase() === target);
  }, [selectedAccount, lotsBySymbol]);

  // An account can disappear when its last holding is sold or deleted.
  useEffect(() => {
    if (selectedAccount !== ALL_ACCOUNTS && !accountOptions.includes(selectedAccount)) setSelectedAccount(ALL_ACCOUNTS);
  }, [accountOptions, selectedAccount]);

  useEffect(() => {
    const requestedAccount = searchParams.get("account");
    if (!requestedAccount || selectedAccount !== ALL_ACCOUNTS) return;
    if (requestedAccount === ALL_ACCOUNTS) return;
    const match = accountOptions.find((name) => accountKey(name) === accountKey(requestedAccount));
    if (match) setSelectedAccount(match);
  }, [accountOptions, searchParams, selectedAccount]);

  /** What the chosen account is made of. */
  const split = useMemo(() => {
    let stocksValue = 0;
    let etfValue = 0;
    for (const stock of holdings) {
      const { value } = positionMetrics(stock, lotsBySymbol[stock.symbol]?.open, selectedAccount);
      if (stock.isETF === true) etfValue += value;
      else stocksValue += value;
    }
    const inAccount = (amounts: Record<string, number>) =>
      Object.entries(amounts).reduce(
        (sum, [account, amount]) =>
          selectedAccount === ALL_ACCOUNTS || accountKey(account) === accountKey(selectedAccount) ? sum + (Number(amount) || 0) : sum,
        0
      );
    const cash = inAccount(cashByAccount(lotsBySymbol["$CASH"]));
    const bonds = inAccount(fixedIncomeByAccount);
    return { stocks: stocksValue, etfs: etfValue, cash, bonds, total: stocksValue + etfValue + cash + bonds };
  }, [holdings, lotsBySymbol, fixedIncomeByAccount, selectedAccount]);

  const accountTabs = useMemo(() => {
    const balances = accountBalances(stocks, lotsBySymbol, fixedIncomeByAccount);
    const balanceOf = (name: string) => balances.find((row) => accountKey(row.name) === accountKey(name))?.value ?? 0;
    return [
      { id: ALL_ACCOUNTS, name: "All accounts", value: balances.reduce((sum, row) => sum + row.value, 0) },
      ...accountOptions.map((name) => ({ id: name, name, value: balanceOf(name) })).sort((a, b) => b.value - a.value),
    ];
  }, [stocks, lotsBySymbol, fixedIncomeByAccount, accountOptions]);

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
      if (sort === "score" && (a.isETF === true) !== (b.isETF === true)) {
        return sortDirection === "asc"
          ? (a.isETF === true ? 1 : -1)
          : (a.isETF === true ? -1 : 1);
      }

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
        case "shares":
          cmp = metricsA.quantity - metricsB.quantity;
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
      .filter((row): row is { symbol: string; costBasis: number; pnl: number } => row !== null);
  }, [holdings, lotsBySymbol, selectedAccount]);

  const holdingBars: HoldingBar[] = useMemo(() => {
    return rows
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
      .filter((row): row is HoldingBar => row !== null);
  }, [rows, lotsBySymbol, selectedAccount]);

  const barScale = useMemo(
    () => holdingBarsUniverse.reduce((max, row) => Math.max(max, row.costBasis, row.costBasis + row.pnl), 1),
    [holdingBarsUniverse]
  );

  const tableRows: HoldingRow[] = useMemo(() => {
    const metrics = rows.map((stock) => positionMetrics(stock, lotsBySymbol[stock.symbol]?.open, selectedAccount));
    const largest = metrics.reduce((max, m) => Math.max(max, m.value), 0) || 1;
    return rows.map((stock, i) => ({
      stock,
      metrics: metrics[i],
      share: split.total > 0 ? (metrics[i].value / split.total) * 100 : 0,
      shareBar: (metrics[i].value / largest) * 100,
      year: yearChangeBySymbol[stock.symbol] ?? null,
      upside: analystTargetUpsidePct(stock.lastPrice, selectedAnalystTarget(stock).value),
      tickerClass: symbolShortlistTextClass(stock, shortlistedSymbols, {
        limitWatchlistSize,
        mode: "portfolio",
        autoShortlisted: autoShortlistedSymbols,
      }),
      shortlistNote:
        stock.includeInShortlist === true
          ? "pinned to your shortlist"
          : stock.excludeFromShortlist === true && autoShortlistedSymbols.has(stock.symbol)
            ? "removed from the shortlist by you"
            : shortlistedSymbols.has(stock.symbol)
              ? "shortlisted by risk and score"
              : null,
      range: buyRange(stock, { etfProfitTarget, stockProfitTarget }),
    }));
  }, [rows, lotsBySymbol, selectedAccount, split.total, yearChangeBySymbol, autoShortlistedSymbols, shortlistedSymbols, limitWatchlistSize, etfProfitTarget, stockProfitTarget]);

  useEffect(() => {
    if (!limitWatchlistSize && heartFilter === "outside") setHeartFilter("");
  }, [heartFilter, limitWatchlistSize]);

  const paid = holdingBars.reduce((sum, row) => sum + row.costBasis, 0);
  const gained = holdingBars.reduce((sum, row) => sum + row.pnl, 0);
  const filtered = assetFilter !== "all" || heartFilter !== "" || showActionable || query.trim() !== "";
  const etfCount = holdings.filter((stock) => stock.isETF === true).length;
  const countNote =
    filtered || selectedAccount !== ALL_ACCOUNTS
      ? `${rows.length} shown, ${formatWholeCurrency(paid)} paid, worth ${formatWholeCurrency(paid + gained)}`
      : `${holdings.length - etfCount} stocks of ${recommendedWatchlistSize(portfolioSize)} recommended, ${etfCount} ${etfCount === 1 ? "ETF" : "ETFs"}`;

  function clearFilters() {
    setAssetFilter("all");
    setHeartFilter("");
    setShowActionable(false);
    setQuery("");
  }

  return (
    <>
      <PageHeader title="Portfolio">
        <PortfolioSimulateLink />
        <AddAssetButton idPrefix="portfolio-add" />
        <CsvImportExportBar exportFilename="stocks-pm-portfolio.csv" importMode="portfolio" />
      </PageHeader>

      {accountTabs.length > 1 ? (
        <section aria-label="Balance">
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <AccountTabs accounts={accountTabs} value={selectedAccount} onChange={setSelectedAccount} />
            </div>
            <IconButton
              label={view === "buyTarget" ? "Switch to position columns" : "Switch to Buy/Target columns"}
              className="mt-1 h-9 w-9 shrink-0"
              onClick={() => setView((current) => (current === "buyTarget" ? "position" : "buyTarget"))}
            >
              <SlidersHorizontal className="h-4 w-4" strokeWidth={1.75} />
            </IconButton>
          </div>
          <AssetSplit
            parts={[
              { label: "Stocks", value: split.stocks, color: "var(--home-chart-cost-line)" },
              { label: "ETFs", value: split.etfs, color: "var(--home-chart-cost-line)", hatch: true },
              { label: "Cash", value: split.cash, color: "var(--home-chart-cash-line)" },
              { label: "Bonds", value: split.bonds, color: "var(--home-chart-fixed-line)" },
            ]}
          />
        </section>
      ) : null}

      {holdings.length === 0 ? (
        <div className={accountTabs.length > 1 ? "mt-12" : undefined}>
          <EmptyState title="No holdings yet" action={<Button href="/portfolio?import=1">Import a CSV</Button>}>
            Import the positions file from your broker, or add holdings one at a time with Add asset.
          </EmptyState>
        </div>
      ) : (
        <>
          <section className="mt-12">
            <SectionTitle
              note={
                holdingBars.length > 0 ? (
                  <>
                    <Change value={gained} className="font-medium">{`${gained >= 0 ? "+" : ""}${formatWholeCurrency(gained)}`}</Change> on{" "}
                    {formatWholeCurrency(paid)} paid
                  </>
                ) : null
              }
              action={
                <div className="flex min-w-0 max-w-full flex-col items-end gap-1.5">
                  <div className="flex max-w-full flex-col items-start gap-1.5">
                    <Segmented<"positions" | "performance">
                      label="Chart view"
                      options={[
                        { value: "positions", label: "Positions" },
                        { value: "performance", label: "Performance" },
                      ]}
                      value={chartView}
                      onChange={(next) => {
                        if (next === "positions" && chartView !== "positions") setChart("bars");
                        setChartView(next);
                      }}
                    />
                    {chartView === "positions" ? (
                      <Segmented
                        label="Positions chart"
                        options={[
                          { value: "bars", label: "Bars" },
                          { value: "heatmap", label: "Heat map" },
                        ]}
                        value={chart}
                        onChange={setChart}
                      />
                    ) : null}
                  </div>
                  {chartView === "performance" ? (
                    <div ref={setPerformanceOptionsHost} className="flex max-w-full justify-end empty:hidden" />
                  ) : null}
                </div>
              }
            >
              {chartView === "performance" ? "Performance" : chart === "bars" ? "Paid and gained" : "Size and gain"}
            </SectionTitle>
            <div className="mt-5">
              {chartView === "performance" ? (
                <PerformanceChart
                  optionsHost={performanceOptionsHost}
                  todayNote="Today’s change compares live prices with each holding’s previous close when available."
                />
              ) : holdingBars.length === 0 ? (
                <p className="border-y border-border py-12 text-[15px] text-subtle">
                  {filtered ? "Nothing to chart with these filters." : "This account has no holdings."}
                </p>
              ) : chart === "bars" ? (
                <PaidAndGainedBars rows={holdingBars} scale={barScale} onOpen={setDetailSymbol} />
              ) : (
                <HoldingsHeatMap rows={holdingBars} onOpen={setDetailSymbol} />
              )}
            </div>
          </section>

          <section className="mt-14">
            <SectionTitle
              note={countNote}
              action={
                <div className="flex items-center gap-1">
                  <Segmented
                    className="max-md:hidden"
                    label="Table columns"
                    options={[
                      { value: "position", label: "Position" },
                      { value: "research", label: "Research" },
                      { value: "buyTarget", label: "Buy/Target" },
                    ]}
                    value={view}
                    onChange={setView}
                  />
                  <IconButton
                    label={view === "buyTarget" ? "Switch to position columns" : "Switch to Buy/Target columns"}
                    className="h-9 w-9"
                    onClick={() => setView((current) => (current === "buyTarget" ? "position" : "buyTarget"))}
                  >
                    <SlidersHorizontal className="h-4 w-4" strokeWidth={1.75} />
                  </IconButton>
                </div>
              }
            >
              Holdings
            </SectionTitle>

            <div className="mb-2 flex flex-wrap items-center gap-x-1 gap-y-2">
              <Segmented
                className="-ml-1"
                label="Kind of holding"
                options={[
                  { value: "all", label: "All" },
                  { value: "stocks", label: <span className={assetFilter === "stocks" ? FILTER_ON : undefined}>Stocks</span> },
                  { value: "etfs", label: <span className={assetFilter === "etfs" ? FILTER_ON : undefined}>ETFs</span> },
                ]}
                value={assetFilter}
                onChange={setAssetFilter}
              />
              <span className="mx-2 h-5 w-px bg-border max-sm:hidden" aria-hidden="true" />
              <button
                type="button"
                aria-pressed={showActionable}
                title="Only holdings with a buy, add, reduce or sell signal"
                onClick={() => setShowActionable((value) => !value)}
                className={glassFilterToggle(showActionable, showActionable && FILTER_ON)}
              >
                <ActionableFilterIcon active={showActionable} />
                Actionable
              </button>
              <span className="relative inline-flex">
                <select
                  aria-label="Shortlist"
                  value={heartFilter}
                  onChange={(e) => setHeartFilter(e.target.value as ShortlistFilter)}
                  className={glassFilterToggle(heartFilter !== "", "pl-8", heartFilter === "" ? "bg-background" : FILTER_ON)}
                >
                  <option value="">Shortlist: any</option>
                  <option value="shortlisted">Shortlisted</option>
                  {limitWatchlistSize ? <option value="outside">Not shortlisted</option> : null}
                </select>
                <span className={`pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 ${heartFilter ? FILTER_ON : ""}`}>
                  <ShortlistFilterHeartIcon active={heartFilter !== ""} notShortlisted={heartFilter === "outside"} />
                </span>
              </span>
              <label className="relative min-w-40 flex-1 sm:ml-auto sm:max-w-48">
                <span className="sr-only">Filter by symbol</span>
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle" strokeWidth={1.75} aria-hidden="true" />
                <input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Filter by symbol"
                  autoComplete="off"
                  spellCheck={false}
                  className="field-input w-full !min-h-11 !pl-10 text-sm sm:!min-h-10"
                />
              </label>
            </div>

            {rows.length > 0 ? (
              <HoldingsTable
                rows={tableRows}
                view={view}
                sort={sort}
                direction={sortDirection}
                onSort={toggleSort}
                onFlip={() => setSortDirection((dir) => (dir === "asc" ? "desc" : "asc"))}
                onOpen={setDetailSymbol}
              />
            ) : (
              <div className="flex flex-wrap items-center gap-4 border-y border-border py-10">
                <p className="text-[15px] text-subtle">
                  {!filtered
                    ? "This account has no holdings."
                    : query.trim()
                      ? "No holdings match your search."
                      : heartFilter !== ""
                        ? "No holdings match this shortlist filter."
                        : assetFilter === "etfs"
                          ? "No ETFs match this filter."
                          : assetFilter === "stocks"
                            ? "No stocks match this filter."
                            : "Nothing to act on right now."}
                </p>
                {filtered ? (
                  <Button small onClick={clearFilters}>
                    Clear filters
                  </Button>
                ) : null}
              </div>
            )}
          </section>
        </>
      )}

      <StockDetailModal symbol={detailSymbol} onClose={() => setDetailSymbol(null)} />
    </>
  );
}
