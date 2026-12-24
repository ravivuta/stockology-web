"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { appCtaButton } from "@/lib/appCtaClasses";
import { loadHistoricalPayloadBySymbol, loadHistoricalPayloadForSymbol } from "@/lib/historical-price-client";
import { formatCurrency } from "@/lib/numberFormat";
import { usePortfolioStore } from "@/store/portfolioStore";
import { createClient } from "@/lib/supabase/client";
import { syncStocksPmAuthUser } from "@/lib/stocks-pm-account";
import { useSubscriptionGate } from "@/hooks/useSubscriptionGate";
import { hasPremiumFeatureAccess } from "@/lib/subscription-limits";
import { withAppBasePath } from "@/lib/base-path";
import { recommendedWatchlistSize, symbolsForSimulation } from "@/lib/ios-recommendation";
import { ManualProfitTargetMark } from "@/components/stock/ManualProfitTargetMark";

type SingleSimulationResponse = {
  ok?: boolean;
  error?: string;
  criteriaUsed?: {
    shortSMA: number;
    dynamicFactor: number;
    stockLimit: number;
    transactionLimit: number;
    sellTargetReference?:
      | {
          source: "Analyst Target" | "Manual Target";
          value: number;
          summary: string;
        }
      | {
          source: "Profit Target";
          percent: number;
          summary: string;
        };
    considered?: string[];
    notConsidered?: string[];
  };
  result?: {
    periodDescription: string;
    totalTrades: number;
    buySignals: number;
    sellSignals: number;
    startPrice: number;
    endPrice: number;
    totalReturn: number;
    winRate: number;
    avgProfitPerTrade: number;
    maxDrawdown: number;
    sharpeRatio: number;
    trades: Array<{
      date: string;
      action: string;
      price: number;
      profit: number | null;
    }>;
  };
};

type WatchlistSimulationResponse = {
  ok?: boolean;
  error?: string;
  years?: number;
  universe?: {
    totalTracked: number;
    totalSimulated: number;
    idealWatchlistSize: number;
    riskAppetite: string;
    enableRiskFilter: boolean;
    limitWatchlistSize: boolean;
    simulatedSymbols: string[];
    skippedSymbols?: {
      insufficientHistory?: string[];
      unavailableHistory?: string[];
    };
    gating?: {
      considered?: string[];
      bypassed?: string[];
    };
  };
  result?: {
    finalPortfolioValue: number;
    totalReturn: number;
    totalTrades: number;
    avgWinRate: number;
    realizedGainPct: number;
    unrealizedGainPct: number;
    stockContributions: Array<{
      symbol: string;
      profit: number;
      contributionPct: number;
      trades: number;
      winRate: number;
    }>;
  };
};

function metricTone(value: number) {
  if (value > 0) return "text-emerald-400";
  if (value < 0) return "text-[color:var(--status-loss)]";
  return "text-foreground";
}

function formatPct(value: number) {
  return `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
}

const prominentSimulationButtonClass =
  "ui-hover-spotlight w-full rounded-xl border border-primary/35 bg-primary text-primary-foreground py-3 font-semibold shadow-[0_14px_30px_-16px_color-mix(in_srgb,var(--theme-primary)_60%,transparent)] hover:border-primary/40 hover:bg-primary/92 disabled:opacity-50 dark:bg-primary dark:text-[color-mix(in_srgb,var(--palette-alice)_92%,white)]";

const prominentWatchlistButtonClass =
  "ui-hover-spotlight rounded-xl border border-primary/35 bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground shadow-[0_14px_30px_-16px_color-mix(in_srgb,var(--theme-primary)_60%,transparent)] hover:border-primary/40 hover:bg-primary/92 disabled:opacity-50 dark:bg-primary dark:text-[color-mix(in_srgb,var(--palette-alice)_92%,white)]";

export default function SimulationPage() {
  const [userId, setUserId] = useState<string | undefined>();
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const { row, loading: subscriptionLoading } = useSubscriptionGate(userId);
  const premiumSimulation = !subscriptionLoading && hasPremiumFeatureAccess(row ?? null, accountEmail);
  const [symbol, setSymbol] = useState("AAPL");
  const [capital, setCapital] = useState("10000");
  const [symbolYears, setSymbolYears] = useState("1");
  const [watchlistYears, setWatchlistYears] = useState("1");
  const [result, setResult] = useState<SingleSimulationResponse | null>(null);
  const [watchlistResult, setWatchlistResult] = useState<WatchlistSimulationResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [watchlistLoading, setWatchlistLoading] = useState(false);
  const stocks = usePortfolioStore((s) => s.stocks);
  const portfolioSize = usePortfolioStore((s) => s.portfolioSize);
  const riskAppetite = usePortfolioStore((s) => s.riskAppetite);
  const enableRiskFilter = usePortfolioStore((s) => s.enableRiskFilter);
  const limitWatchlistSize = usePortfolioStore((s) => s.limitWatchlistSize);
  const diversifyShortlistBySector = usePortfolioStore((s) => s.diversifyShortlistBySector);
  const etfProfitTarget = usePortfolioStore((s) => s.etfProfitTarget);
  const stockProfitTarget = usePortfolioStore((s) => s.stockProfitTarget);
  const useRSIGatingForRecommendations = usePortfolioStore((s) => s.useRSIGatingForRecommendations);
  const rsiPeriodForRecommendations = usePortfolioStore((s) => s.rsiPeriodForRecommendations);
  const rsiOversoldThresholdForRecommendations = usePortfolioStore((s) => s.rsiOversoldThresholdForRecommendations);
  const rsiOverboughtThresholdForRecommendations = usePortfolioStore((s) => s.rsiOverboughtThresholdForRecommendations);
  const rsiHysteresisPointsForRecommendations = usePortfolioStore((s) => s.rsiHysteresisPointsForRecommendations);
  const rsiMinRisingDaysForRecommendations = usePortfolioStore((s) => s.rsiMinRisingDaysForRecommendations);
  const watchlistTrackedCount = stocks.filter((stock) => stock.symbol !== "$CASH").length;
  const simulationSymbols = useMemo(
    () =>
      symbolsForSimulation(stocks, {
        limitWatchlistSize,
        enableRiskFilter,
        riskAppetite,
        portfolioSize,
        diversifyShortlistBySector,
      }),
    [diversifyShortlistBySector, enableRiskFilter, limitWatchlistSize, portfolioSize, riskAppetite, stocks]
  );
  const simulationStocks = useMemo(
    () => stocks.filter((stock) => simulationSymbols.has(stock.symbol)),
    [simulationSymbols, stocks]
  );
  const idealWatchlistSize = recommendedWatchlistSize(portfolioSize);
  const etfSimulationCount = simulationStocks.filter((stock) => stock.isETF === true).length;
  const rankedSimulationCount = simulationStocks.length - etfSimulationCount;
  const selectedWatchlistYears = watchlistResult?.years ?? Number.parseInt(watchlistYears, 10) ?? 1;
  const trackedStock = useMemo(
    () => stocks.find((stock) => stock.symbol === symbol.trim().toUpperCase()),
    [stocks, symbol]
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const supabase = createClient();
      const { data } = await supabase.auth.getUser();
      const uid = data.user?.id;
      if (!uid || cancelled) return;
      if (!cancelled) setAccountEmail(data.user?.email ?? null);
      const resolved = await syncStocksPmAuthUser(supabase, uid);
      if (!cancelled) setUserId(resolved);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function run() {
    if (!premiumSimulation) return;
    setLoading(true);
    setResult(null);
    const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
    try {
      const requestedYears = parseInt(symbolYears, 10) || 1;
      const requestedSMA = trackedStock?.shortSMA ?? 50;
      const history = await loadHistoricalPayloadForSymbol(
        symbol.trim().toUpperCase(),
        requestedYears * 252 + requestedSMA + 80
      );
      const res = await fetch(`${basePath}/api/python/simulation`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol: symbol.trim().toUpperCase(),
          history,
          capital: parseFloat(capital) || 0,
          years: requestedYears,
          shortSMA: trackedStock?.shortSMA,
          dynamicFactor: trackedStock?.dynamicFactor,
          stockLimit: trackedStock?.stockLimit,
          transactionLimit: trackedStock?.transactionLimit,
          analystTarget: trackedStock?.analystTarget,
          analystAvg: trackedStock?.analystAvg,
          marketCap: trackedStock?.marketCap,
          peg: trackedStock?.peg,
          isETF: trackedStock?.isETF,
          etfProfitTargetPercent: etfProfitTarget,
          stockProfitTargetPercent: stockProfitTarget,
          targetPrice: trackedStock?.targetPrice,
          useRSIGating: useRSIGatingForRecommendations,
          rsiPeriod: rsiPeriodForRecommendations,
          rsiOversoldThreshold: rsiOversoldThresholdForRecommendations,
          rsiOverboughtThreshold: rsiOverboughtThresholdForRecommendations,
          rsiHysteresisPoints: rsiHysteresisPointsForRecommendations,
          rsiMinRisingDays: rsiMinRisingDaysForRecommendations,
        }),
      });
      const data = await res.json();
      setResult(data);
    } catch (e) {
      setResult({ ok: false, error: String(e) });
    } finally {
      setLoading(false);
    }
  }

  async function runWatchlist() {
    if (!premiumSimulation) return;
    setWatchlistLoading(true);
    setWatchlistResult(null);
    const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
    try {
      const requestedYears = parseInt(watchlistYears, 10) || 1;
      const scoped = simulationStocks;
      if (scoped.length === 0) {
        setWatchlistResult({ ok: false, error: "No stocks remain after risk, rank, and ETF shortlist filters" });
        setWatchlistLoading(false);
        return;
      }
      const maxSMA = Math.max(...scoped.map((stock) => Math.max(2, Math.trunc(stock.shortSMA || 50))), 50);
      const histories = await loadHistoricalPayloadBySymbol(scoped.map((stock) => stock.symbol), requestedYears * 252 + maxSMA + 80);
      const res = await fetch(`${basePath}/api/python/watchlist-simulation`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          years: requestedYears,
          histories,
          portfolioSize,
          riskAppetite,
          enableRiskFilter,
          limitWatchlistSize,
          shortlistSymbols: [...simulationSymbols],
          trackedCount: watchlistTrackedCount,
          etfProfitTargetPercent: etfProfitTarget,
          stockProfitTargetPercent: stockProfitTarget,
          useRSIGating: useRSIGatingForRecommendations,
          rsiPeriod: rsiPeriodForRecommendations,
          rsiOversoldThreshold: rsiOversoldThresholdForRecommendations,
          rsiOverboughtThreshold: rsiOverboughtThresholdForRecommendations,
          rsiHysteresisPoints: rsiHysteresisPointsForRecommendations,
          rsiMinRisingDays: rsiMinRisingDaysForRecommendations,
          stocks: scoped,
        }),
      });
      const data = await res.json();
      setWatchlistResult(data);
    } catch (e) {
      setWatchlistResult({ ok: false, error: String(e) });
    } finally {
      setWatchlistLoading(false);
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <h1 className="text-2xl font-bold text-foreground">Simulation</h1>
      {!premiumSimulation ? (
        <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-200">
          Portfolio simulation is a premium feature.{" "}
          <Link href={withAppBasePath("/billing/start?next=/simulation")} className="font-semibold underline-offset-2 hover:underline">
            Subscribe
          </Link>{" "}
          to backtest with the same recommendation rules as the app.
        </p>
      ) : null}
      <p className="text-sm text-subtle">The single-symbol backtest already matched iOS simulation rules. This page now also includes the missing iOS-style watchlist simulation path with risk and shortlist filtering.</p>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <div className="ui-hover-lift space-y-4 rounded-2xl border border-border bg-elevated p-6">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold text-foreground">Single Symbol</h2>
            <p className="text-sm text-subtle">Uses the tracked stock&apos;s saved SMA, limits, and RSI settings. Score, AI, wash-sale, and long-term sell-only gates are intentionally relaxed to match iOS simulation.</p>
          </div>
          <label className="block text-sm font-medium text-foreground">
            Symbol
            <input value={symbol} onChange={(e) => setSymbol(e.target.value)} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-foreground" />
          </label>
          <label className="block text-sm font-medium text-foreground">
            Starting capital
            <input value={capital} onChange={(e) => setCapital(e.target.value)} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-foreground" />
          </label>
          <label className="block text-sm font-medium text-foreground">
            Years
            <select value={symbolYears} onChange={(e) => setSymbolYears(e.target.value)} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-foreground">
              <option value="1">1 year</option>
              <option value="2">2 years</option>
              <option value="3">3 years</option>
              <option value="4">4 years</option>
              <option value="5">5 years</option>
            </select>
          </label>
          {trackedStock ? (
            <p className="rounded-lg border border-border/70 bg-background/50 px-3 py-2 text-xs text-subtle">
              Using saved strategy for {trackedStock.symbol}: SMA {trackedStock.shortSMA}, dynamic {trackedStock.dynamicFactor}%, stock limit {formatCurrency(trackedStock.stockLimit)}, transaction limit {formatCurrency(trackedStock.transactionLimit)}.
            </p>
          ) : null}
          <button
            type="button"
            disabled={loading || !premiumSimulation}
            onClick={run}
            className={appCtaButton(prominentSimulationButtonClass)}
          >
            {loading ? "Running…" : "Run symbol simulation"}
          </button>
          {result ? (
            result.ok && result.result ? (
              <div className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  <div className="rounded-xl border border-border/70 bg-background/50 p-3">
                    <div className="text-xs uppercase tracking-[0.18em] text-subtle">Period</div>
                    <div className="mt-1 text-xl font-semibold text-foreground">{result.result.periodDescription}</div>
                  </div>
                  <div className="rounded-xl border border-border/70 bg-background/50 p-3">
                    <div className="text-xs uppercase tracking-[0.18em] text-subtle">Return</div>
                    <div className={`mt-1 text-xl font-semibold ${metricTone(result.result.totalReturn)}`}>{formatPct(result.result.totalReturn)}</div>
                  </div>
                  <div className="rounded-xl border border-border/70 bg-background/50 p-3">
                    <div className="text-xs uppercase tracking-[0.18em] text-subtle">Trades</div>
                    <div className="mt-1 text-xl font-semibold text-foreground">{result.result.totalTrades}</div>
                  </div>
                  <div className="rounded-xl border border-border/70 bg-background/50 p-3">
                    <div className="text-xs uppercase tracking-[0.18em] text-subtle">Win Rate</div>
                    <div className="mt-1 text-xl font-semibold text-foreground">{formatPct(result.result.winRate)}</div>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-xl border border-border/70 bg-background/50 p-3 text-sm text-subtle">
                    Buys {result.result.buySignals} • Sells {result.result.sellSignals} • Avg profit/trade {formatCurrency(result.result.avgProfitPerTrade)}
                  </div>
                  <div className="rounded-xl border border-border/70 bg-background/50 p-3 text-sm text-subtle">
                    Start {formatCurrency(result.result.startPrice)} • End {formatCurrency(result.result.endPrice)} • Max drawdown {formatPct(result.result.maxDrawdown)}
                  </div>
                </div>

                {result.criteriaUsed ? (
                  <div className="space-y-3 rounded-xl border border-border/70 bg-background/50 p-4">
                    <div className="text-xs uppercase tracking-[0.18em] text-subtle">Criteria Used</div>
                    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
                      <div className="rounded-lg border border-border/60 bg-background/60 p-3">
                        <div className="text-xs uppercase tracking-[0.16em] text-subtle">Buy@Moving Avg</div>
                        <div className="mt-1 text-base font-semibold text-foreground">{result.criteriaUsed.shortSMA} days</div>
                      </div>
                      <div className="rounded-lg border border-border/60 bg-background/60 p-3">
                        <div className="text-xs uppercase tracking-[0.16em] text-subtle">Rebuy Factor</div>
                        <div className="mt-1 text-base font-semibold text-foreground">{result.criteriaUsed.dynamicFactor.toFixed(2)}%</div>
                      </div>
                      <div className="rounded-lg border border-border/60 bg-background/60 p-3">
                        <div className="text-xs uppercase tracking-[0.16em] text-subtle">Stock Limit</div>
                        <div className="mt-1 text-base font-semibold text-foreground">{formatCurrency(result.criteriaUsed.stockLimit)}</div>
                      </div>
                      <div className="rounded-lg border border-border/60 bg-background/60 p-3">
                        <div className="text-xs uppercase tracking-[0.16em] text-subtle">Transaction Limit</div>
                        <div className="mt-1 text-base font-semibold text-foreground">{formatCurrency(result.criteriaUsed.transactionLimit)}</div>
                      </div>
                      <div className="rounded-lg border border-border/60 bg-background/60 p-3 sm:col-span-2 xl:col-span-1">
                        <div className="text-xs uppercase tracking-[0.16em] text-subtle">
                          {result.criteriaUsed.sellTargetReference?.source ?? "Sell Target"}
                        </div>
                        <div className="mt-1 flex items-center gap-1 text-base font-semibold text-foreground">
                          {result.criteriaUsed.sellTargetReference?.source === "Profit Target" ? <ManualProfitTargetMark /> : null}
                          {result.criteriaUsed.sellTargetReference?.summary ?? "Unavailable"}
                        </div>
                      </div>
                    </div>

                    <div className="space-y-2 text-sm">
                      <div className="text-foreground">
                        Considered: <span className="text-subtle">{result.criteriaUsed.considered?.join(", ")}</span>
                      </div>
                      <div className="text-foreground">
                        Not considered: <span className="text-subtle">{result.criteriaUsed.notConsidered?.join(", ")}</span>
                      </div>
                    </div>
                  </div>
                ) : null}

                <div className="space-y-3 rounded-xl border border-border/70 bg-background/50 p-4">
                  <div className="text-xs uppercase tracking-[0.18em] text-subtle">Trade History</div>
                  <div className="space-y-2">
                    {result.result.trades.slice(0, 20).map((trade, index) => (
                      <div key={`${trade.date}-${trade.action}-${index}`} className="rounded-lg border border-border/60 bg-background/60 px-3 py-2">
                        <div className="flex items-start justify-between gap-3">
                          <div className={`text-sm font-semibold ${trade.action === "BUY" || trade.action === "ADD" ? "text-emerald-400" : "text-[color:var(--status-loss)]"}`}>
                            {trade.action}
                          </div>
                          <div className="text-xs text-subtle">{trade.date}</div>
                        </div>
                        <div className="mt-1 flex items-center justify-between gap-3 text-xs text-subtle">
                          <div>Price: {formatCurrency(trade.price)}</div>
                          {trade.profit != null ? (
                            <div className={metricTone(trade.profit)}>P/L: {formatCurrency(trade.profit)}</div>
                          ) : (
                            <div />
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                  {result.result.trades.length > 20 ? (
                    <div className="text-xs text-subtle">... and {result.result.trades.length - 20} more trades</div>
                  ) : null}
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-[color:color-mix(in_srgb,var(--status-loss)_30%,transparent)] bg-[color:color-mix(in_srgb,var(--status-loss)_10%,transparent)] p-3 text-sm text-[color:var(--status-loss)]">{result.error ?? "Simulation failed"}</div>
            )
          ) : null}
        </div>

        <div id="watchlist-simulation" className="ui-hover-lift space-y-4 rounded-2xl border border-border bg-elevated p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <h2 className="text-lg font-semibold text-foreground">Watchlist Simulation</h2>
              <p className="text-sm text-subtle">Uses the same shortlist and risk gates as iOS. When the watchlist-size limit is on, only that top list plus ETFs are simulated. RSI uses your saved period and thresholds.</p>
            </div>
            <button
              type="button"
              disabled={watchlistLoading || simulationStocks.length === 0 || !premiumSimulation}
              onClick={runWatchlist}
              className={appCtaButton(prominentWatchlistButtonClass)}
            >
              {watchlistLoading ? "Running…" : "Run watchlist simulation"}
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="rounded-xl border border-border/70 bg-background/50 p-3 text-sm font-medium text-foreground">
              Historical Period
              <select
                value={watchlistYears}
                onChange={(e) => setWatchlistYears(e.target.value)}
                className="mt-2 w-full rounded-lg border border-border bg-background px-3 py-2 text-foreground"
              >
                <option value="1">1 year</option>
                <option value="2">2 years</option>
                <option value="3">3 years</option>
                <option value="4">4 years</option>
                <option value="5">5 years</option>
              </select>
            </label>
            <div className="rounded-xl border border-border/70 bg-background/50 p-3 text-sm">
              <div className="text-xs uppercase tracking-[0.18em] text-subtle">Stocks to simulate</div>
              <div className="mt-1 text-xl font-semibold text-foreground">{simulationStocks.length}</div>
              <div className="mt-1 text-subtle">
                {limitWatchlistSize
                  ? `${rankedSimulationCount} top-ranked for a ${idealWatchlistSize}-name shortlist${enableRiskFilter ? ` at ${riskAppetite} risk` : ""}, plus ${etfSimulationCount} ETFs`
                  : enableRiskFilter
                    ? `Risk appetite gate (${riskAppetite}), plus ETFs`
                    : "Size limit and risk filter are off"}
              </div>
              <div className="mt-1 text-subtle">{watchlistTrackedCount} tracked · portfolio {formatCurrency(portfolioSize)}</div>
            </div>
            <div className="rounded-xl border border-border/70 bg-background/50 p-3 text-sm">
              <div className="text-xs uppercase tracking-[0.18em] text-subtle">Filters</div>
              <div className="mt-1 font-medium text-foreground">{riskAppetite} risk from your saved settings</div>
              <div className="mt-1 text-subtle">
                Risk filter {enableRiskFilter ? "on" : "off"} • Watchlist limit {limitWatchlistSize ? "on" : "off"} • RSI gate {useRSIGatingForRecommendations ? "on" : "off"}
              </div>
            </div>
          </div>

          {watchlistResult ? (
            watchlistResult.ok && watchlistResult.result && watchlistResult.universe ? (
              <div className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  <div className="rounded-xl border border-border/70 bg-background/50 p-3">
                    <div className="text-xs uppercase tracking-[0.18em] text-subtle">Period</div>
                    <div className="mt-1 text-xl font-semibold text-foreground">
                      {selectedWatchlistYears} year{selectedWatchlistYears > 1 ? "s" : ""}
                    </div>
                  </div>
                  <div className="rounded-xl border border-border/70 bg-background/50 p-3">
                    <div className="text-xs uppercase tracking-[0.18em] text-subtle">Return</div>
                    <div className={`mt-1 text-xl font-semibold ${metricTone(watchlistResult.result.totalReturn)}`}>{formatPct(watchlistResult.result.totalReturn)}</div>
                  </div>
                  <div className="rounded-xl border border-border/70 bg-background/50 p-3">
                    <div className="text-xs uppercase tracking-[0.18em] text-subtle">Final Value</div>
                    <div className="mt-1 text-xl font-semibold text-foreground">{formatCurrency(watchlistResult.result.finalPortfolioValue)}</div>
                  </div>
                  <div className="rounded-xl border border-border/70 bg-background/50 p-3">
                    <div className="text-xs uppercase tracking-[0.18em] text-subtle">Trades</div>
                    <div className="mt-1 text-xl font-semibold text-foreground">{watchlistResult.result.totalTrades}</div>
                  </div>
                  <div className="rounded-xl border border-border/70 bg-background/50 p-3 sm:col-span-2 xl:col-span-1">
                    <div className="text-xs uppercase tracking-[0.18em] text-subtle">Avg Win Rate</div>
                    <div className="mt-1 text-xl font-semibold text-foreground">{formatPct(watchlistResult.result.avgWinRate)}</div>
                  </div>
                </div>

                <div className="grid gap-3 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
                  <div className="rounded-xl border border-border/70 bg-background/50 p-4">
                    <div className="text-xs uppercase tracking-[0.18em] text-subtle">Simulation Universe</div>
                    <div className="mt-2 text-sm text-foreground">
                      {watchlistResult.universe.totalSimulated} stocks simulated
                      {watchlistResult.universe.totalTracked > watchlistResult.universe.totalSimulated
                        ? ` of ${watchlistResult.universe.totalTracked} tracked`
                        : ""}
                      . Ideal watchlist size {watchlistResult.universe.idealWatchlistSize}.
                    </div>
                    <div className="mt-3 text-sm text-subtle">{watchlistResult.universe.simulatedSymbols.join(", ")}</div>
                    {(watchlistResult.universe.skippedSymbols?.insufficientHistory?.length ?? 0) > 0 ? (
                      <div className="mt-3 text-sm text-amber-300">
                        Skipped for insufficient history: {watchlistResult.universe.skippedSymbols?.insufficientHistory?.join(", ")}
                      </div>
                    ) : null}
                    {(watchlistResult.universe.skippedSymbols?.unavailableHistory?.length ?? 0) > 0 ? (
                      <div className="mt-2 text-sm text-[color:var(--status-loss)]">
                        Missing history fetch: {watchlistResult.universe.skippedSymbols?.unavailableHistory?.join(", ")}
                      </div>
                    ) : null}
                  </div>
                  <div className="rounded-xl border border-border/70 bg-background/50 p-4">
                    <div className="text-xs uppercase tracking-[0.18em] text-subtle">Settings Applied</div>
                    <div className="mt-2 text-sm text-foreground">{watchlistResult.universe.gating?.considered?.[0]}</div>
                    <div className="mt-3 text-sm text-foreground">Considered</div>
                    <div className="mt-1 text-sm text-subtle">{watchlistResult.universe.gating?.considered?.slice(1).join(" • ")}</div>
                    <div className="mt-3 text-sm text-foreground">Not considered</div>
                    <div className="mt-1 text-sm text-subtle">{watchlistResult.universe.gating?.bypassed?.join(" • ")}</div>
                  </div>
                </div>

                <div className="rounded-xl border border-border/70 bg-background/50 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs uppercase tracking-[0.18em] text-subtle">Top Contributions</div>
                    <div className="text-sm text-subtle">
                      Realized {formatPct(watchlistResult.result.realizedGainPct)} • Unrealized {formatPct(watchlistResult.result.unrealizedGainPct)}
                    </div>
                  </div>
                  <div className="mt-3 space-y-2">
                    {watchlistResult.result.stockContributions.slice(0, 8).map((stock) => (
                      <div key={stock.symbol} className="flex items-center justify-between gap-4 rounded-lg border border-border/60 px-3 py-2 text-sm">
                        <div className="font-medium text-foreground">{stock.symbol}</div>
                        <div className={`min-w-20 text-right font-medium ${metricTone(stock.profit)}`}>{formatCurrency(stock.profit)}</div>
                        <div className="min-w-20 text-right text-subtle">{formatPct(stock.contributionPct)}</div>
                        <div className="min-w-20 text-right text-subtle">{stock.trades} trades</div>
                        <div className="min-w-20 text-right text-subtle">{formatPct(stock.winRate)}</div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-[color:color-mix(in_srgb,var(--status-loss)_30%,transparent)] bg-[color:color-mix(in_srgb,var(--status-loss)_10%,transparent)] p-3 text-sm text-[color:var(--status-loss)]">{watchlistResult.error ?? "Watchlist simulation failed"}</div>
            )
          ) : null}
        </div>
      </div>
    </div>
  );
}
