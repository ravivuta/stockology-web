"use client";

import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { scoreTextClass } from "@/app/(app)/watchlist/tiers";
import { useShortlist } from "@/hooks/useShortlist";
import { Change, SectionTitle } from "@/components/ui/kit";
import { loadHistoricalPayloadForSymbol } from "@/lib/historical-price-client";
import { recommendedWatchlistSize, symbolsForSimulation } from "@/lib/ios-recommendation";
import { formatCurrency, formatSignedCurrency, formatWholeCurrency } from "@/lib/numberFormat";
import { formatScore } from "@/lib/marketFormat";
import type { PricePoint } from "@/lib/stock-chart";
import { usePortfolioStore, type StockHolding } from "@/store/portfolioStore";
import {
  Fact,
  FactSection,
  LAB_GRID,
  LAB_RAIL,
  PeriodPicker,
  ReplayHero,
  ResultReveal,
  RuleNotes,
  RunError,
  RunProgress,
  SetupForm,
  ShowAll,
  TickerKey,
  yearsLabel,
} from "./LabParts";
import { buildReplay, formatPct, usedCapital } from "./replay";

type Contribution = {
  symbol: string;
  profit: number;
  contributionPct: number;
  trades: number;
  winRate: number;
  tradeLog?: { date: string; price: number; totalQty?: number }[];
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
    skippedSymbols?: { insufficientHistory?: string[]; unavailableHistory?: string[] };
    gating?: { considered?: string[]; bypassed?: string[] };
  };
  result?: {
    finalPortfolioValue: number;
    totalReturn: number;
    totalTrades: number;
    avgWinRate: number;
    realizedGainPct: number;
    unrealizedGainPct: number;
    stockContributions: Contribution[];
  };
};

/** What a finished run used, so later edits to the form or the watchlist never relabel it. */
type Finished = {
  data: WatchlistSimulationResponse;
  years: string;
  capital: number;
  histories: Record<string, PricePoint[]>;
  stocks: StockHolding[];
};

const STOCKS_SHOWN = 8;

export function WatchlistLab({ premium }: { premium: boolean }) {
  const [years, setYears] = useState("1");
  const [finished, setFinished] = useState<Finished | null>(null);
  const [loading, setLoading] = useState(false);
  const [pricesLoaded, setPricesLoaded] = useState(0);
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
  const trackedCount = stocks.filter((stock) => stock.symbol !== "$CASH").length;
  const simulationSymbols = useMemo(
    () =>
      symbolsForSimulation(stocks, {
        limitWatchlistSize,
        enableRiskFilter,
        riskAppetite,
        portfolioSize,
        diversifyShortlistBySector,
      }),
    [diversifyShortlistBySector, enableRiskFilter, limitWatchlistSize, portfolioSize, riskAppetite, stocks],
  );
  const simulationStocks = useMemo(() => stocks.filter((stock) => simulationSymbols.has(stock.symbol)), [simulationSymbols, stocks]);
  const idealWatchlistSize = recommendedWatchlistSize(portfolioSize);
  const etfCount = simulationStocks.filter((stock) => stock.isETF === true).length;
  const rankedCount = simulationStocks.length - etfCount;

  async function run() {
    if (!premium) return;
    setLoading(true);
    setPricesLoaded(0);
    setFinished(null);
    const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
    const scoped = simulationStocks;
    const histories: Record<string, PricePoint[]> = {};
    const finish = (data: WatchlistSimulationResponse) =>
      setFinished({ data, years, capital: usedCapital(portfolioSize), histories, stocks: scoped });
    try {
      const requestedYears = parseInt(years, 10) || 1;
      if (scoped.length === 0) {
        finish({ ok: false, error: "No stocks remain after risk, rank, and ETF shortlist filters" });
        return;
      }
      const maxSMA = Math.max(...scoped.map((stock) => Math.max(2, Math.trunc(stock.shortSMA || 50))), 50);
      const days = requestedYears * 252 + maxSMA + 80;
      await Promise.all(
        scoped.map(async ({ symbol }) => {
          const points = await loadHistoricalPayloadForSymbol(symbol, days);
          if (points.length > 0) histories[symbol] = points;
          setPricesLoaded((n) => n + 1);
        }),
      );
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
          trackedCount,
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
      finish(await res.json());
    } catch (e) {
      finish({ ok: false, error: String(e) });
    } finally {
      setLoading(false);
    }
  }

  const total = simulationStocks.length;
  const ready = pricesLoaded >= total;

  return (
    <>
      <SetupForm onRun={run} running={loading} disabled={!premium || total === 0} action="Run replay">
        <dl className="grid flex-1 basis-96 grid-cols-3 gap-y-3 max-sm:basis-full sm:flex sm:flex-wrap sm:gap-x-10">
          <Setting label="Stocks">
            {total} of {trackedCount}
          </Setting>
          <Setting label="Start with">{formatWholeCurrency(portfolioSize)}</Setting>
          <Setting label="Risk filter">{enableRiskFilter ? riskAppetite : `Off, ${riskAppetite} risk`}</Setting>
          <Setting label="Size limit">{limitWatchlistSize ? `${idealWatchlistSize} stocks` : "Off"}</Setting>
          <Setting label="RSI gate">{useRSIGatingForRecommendations ? "On" : "Off"}</Setting>
        </dl>
        <PeriodPicker value={years} onChange={setYears} />
      </SetupForm>
      <p className="mt-4 text-sm text-subtle">
        {limitWatchlistSize
          ? `${rankedCount} top-ranked for a ${idealWatchlistSize}-name shortlist${enableRiskFilter ? ` at ${riskAppetite} risk` : ""}, plus ${etfCount} ETFs.`
          : enableRiskFilter
            ? `Every stock within ${riskAppetite} risk, plus ETFs.`
            : "Every tracked stock, because the size limit and risk filter are off."}{" "}
        Change this in{" "}
        <Link href="/settings" className="text-primary underline-offset-2 hover:underline">
          Settings
        </Link>
        .
      </p>

      <div className="mt-8 min-h-[34rem] border-t border-border pt-8">
        {loading ? (
          <RunProgress
            step={ready ? `Replaying ${yearsLabel(years)} across ${total} stocks` : `Loading prices, ${pricesLoaded} of ${total} stocks`}
            // The replay itself is the last step.
            done={pricesLoaded / (total + 1)}
          />
        ) : finished ? (
          finished.data.ok && finished.data.result && finished.data.universe ? (
            <WatchlistResult finished={finished} result={finished.data.result} universe={finished.data.universe} />
          ) : (
            <RunError>{finished.data.error ?? "Watchlist simulation failed"}</RunError>
          )
        ) : total > 0 ? (
          <Roster stocks={simulationStocks} />
        ) : (
          <p className="text-[15px] text-subtle">No stocks remain after risk, rank, and ETF shortlist filters.</p>
        )}
      </div>
    </>
  );
}

/** A saved setting, lined up with the inputs beside it. */
function Setting({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-sm text-subtle sm:mb-1.5">{label}</dt>
      <dd className="flex items-center text-[15px] sm:min-h-11">{children}</dd>
    </div>
  );
}

/** Before a run: who takes part. */
function Roster({ stocks }: { stocks: StockHolding[] }) {
  const { tickerClass } = useShortlist();
  return (
    <section aria-labelledby="roster">
      <h2 id="roster" className="mb-3 text-base font-semibold">
        In this replay
      </h2>
      <ul className="grid grid-cols-2 gap-x-6 border-t border-border sm:gap-x-12 lg:grid-cols-3">
        {stocks.map((stock) => (
          <li key={stock.symbol} className="flex min-h-12 min-w-0 items-center gap-4 border-b border-border text-[15px]">
            <Link href={`/stock/${encodeURIComponent(stock.symbol)}`} className="flex min-h-11 min-w-0 flex-1 items-center gap-4 hover:text-primary">
              <span className="w-14 shrink-0">
                <span className={tickerClass(stock)}>{stock.symbol}</span>
              </span>
              <span className="truncate text-subtle max-sm:hidden">{stock.name}</span>
            </Link>
            <span className={stock.isETF ? "text-subtle" : scoreTextClass(stock.score)} title={stock.isETF ? undefined : "Score"}>
              {stock.isETF ? "ETF" : stock.score != null ? formatScore(stock.score) : "—"}
            </span>
          </li>
        ))}
      </ul>
      <TickerKey />
    </section>
  );
}

function WatchlistResult({
  finished,
  result,
  universe,
}: {
  finished: Finished;
  result: NonNullable<WatchlistSimulationResponse["result"]>;
  universe: NonNullable<WatchlistSimulationResponse["universe"]>;
}) {
  const [showAll, setShowAll] = useState(false);
  const { tickerClass } = useShortlist();
  const { capital, histories, stocks } = finished;
  const years = finished.data.years ?? (Number.parseInt(finished.years, 10) || 1);

  const lines = useMemo(() => {
    const runs = result.stockContributions.map((c) => {
      const history = histories[c.symbol] ?? [];
      const sma = Math.max(2, Math.trunc(stocks.find((s) => s.symbol === c.symbol)?.shortSMA || 50));
      return {
        history,
        startIndex: Math.max(sma, history.length - years * 252),
        fills: (c.tradeLog ?? []).map((t) => ({ date: t.date, price: t.price, sharesAfter: t.totalQty ?? 0 })),
      };
    });
    return buildReplay(capital, runs, result.finalPortfolioValue);
  }, [capital, histories, result, stocks, years]);

  const rows = showAll ? result.stockContributions : result.stockContributions.slice(0, STOCKS_SHOWN);
  const largest = Math.max(...result.stockContributions.map((c) => Math.abs(c.profit)), 1);
  const { insufficientHistory = [], unavailableHistory = [] } = universe.skippedSymbols ?? {};
  const bySymbol = new Map(stocks.map((s) => [s.symbol, s]));
  const ticker = (symbol: string) => {
    const stock = bySymbol.get(symbol);
    return <span className={stock && tickerClass(stock)}>{symbol}</span>;
  };

  return (
    <ResultReveal>
      <div className={LAB_GRID}>
        <ReplayHero
          from={capital}
          to={result.finalPortfolioValue}
          returnPct={result.totalReturn}
          what={`across ${universe.totalSimulated} stocks`}
          holdNote="Buy and hold"
          lines={lines}
        />
        <div className={LAB_RAIL}>
          <FactSection title="Results">
            <Fact label="Period">{yearsLabel(years)}</Fact>
            <Fact label="Return">
              <Change value={result.totalReturn}>{formatPct(result.totalReturn)}</Change>
            </Fact>
            <Fact label="From finished sales">
              <Change value={result.realizedGainPct}>{formatPct(result.realizedGainPct)}</Change>
            </Fact>
            <Fact label="From shares still held">
              <Change value={result.unrealizedGainPct}>{formatPct(result.unrealizedGainPct)}</Change>
            </Fact>
            <Fact label="Final value">{formatCurrency(result.finalPortfolioValue)}</Fact>
            <Fact label="Trades">{result.totalTrades}</Fact>
            <Fact label="Average win rate">{formatPct(result.avgWinRate, false)}</Fact>
          </FactSection>
          <FactSection
            title="What was replayed"
            foot={
              <>
                <ul className="mt-3 flex flex-wrap gap-x-3 gap-y-1.5 text-sm">
                  {universe.simulatedSymbols.map((symbol) => (
                    <li key={symbol}>{ticker(symbol)}</li>
                  ))}
                </ul>
                <TickerKey />
                {insufficientHistory.length > 0 ? (
                  <p className="mt-3 text-sm text-gold">Skipped for insufficient history: {insufficientHistory.join(", ")}</p>
                ) : null}
                {unavailableHistory.length > 0 ? (
                  <p className="mt-2 text-sm text-error">Prices could not be loaded: {unavailableHistory.join(", ")}</p>
                ) : null}
              </>
            }
          >
            <Fact label="Stocks">
              {universe.totalSimulated}
              {universe.totalTracked > universe.totalSimulated ? ` of ${universe.totalTracked} tracked` : ""}
            </Fact>
            <Fact label="Ideal watchlist size">{universe.idealWatchlistSize}</Fact>
          </FactSection>
        </div>

        <section aria-labelledby="contributions" className="min-w-0">
          <SectionTitle>
            <span id="contributions">Where it came from</span>
          </SectionTitle>
          <table className="w-full table-fixed text-[15px]">
            <thead className="max-sm:sr-only">
              <tr className="border-b border-border text-left text-xs text-subtle [&>th]:h-10 [&>th]:px-0 [&>th]:font-normal">
                <th scope="col" className="w-[31%]">
                  Company
                </th>
                <th scope="col" className="w-[24%]">
                  <span className="sr-only">Size of profit</span>
                </th>
                <th scope="col" className="text-right">
                  Profit
                </th>
                <th scope="col" className="text-right">
                  Added
                </th>
                <th scope="col" className="w-[10%] text-right">
                  Trades
                </th>
                <th scope="col" className="w-[11%] text-right">
                  Won
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c, i) => (
                <tr
                  key={c.symbol}
                  className="rise border-b border-border hover:bg-row-hover max-sm:grid max-sm:grid-cols-[1fr_auto] max-sm:gap-x-4 max-sm:py-3 [&>td]:px-0 sm:[&>td]:h-12"
                  style={{ "--i": i } as React.CSSProperties}
                >
                  <td className="truncate">
                    <Link href={`/stock/${encodeURIComponent(c.symbol)}`} className="hover:text-primary">
                      <span className="inline-block w-16">{ticker(c.symbol)}</span>
                      <span className="text-subtle">{bySymbol.get(c.symbol)?.name}</span>
                    </Link>
                  </td>
                  <td className="max-sm:hidden sm:!pl-5" aria-hidden="true">
                    <span
                      className="grow-x block h-1.5 rounded-full"
                      style={
                        {
                          "--i": i,
                          width: `${Math.max(1, (Math.abs(c.profit) / largest) * 100)}%`,
                          background: c.profit >= 0 ? "var(--chart-you)" : "var(--chart-loss)",
                        } as React.CSSProperties
                      }
                    />
                  </td>
                  <td className="text-right">
                    <Change value={c.profit}>{formatSignedCurrency(c.profit)}</Change>
                  </td>
                  <td className="text-right text-subtle max-sm:order-last max-sm:text-sm">{formatPct(c.contributionPct)}</td>
                  <td className="text-right text-subtle max-sm:hidden">{c.trades}</td>
                  <td className="text-right text-subtle max-sm:hidden">{formatPct(c.winRate, false)}</td>
                  <td className="text-sm text-subtle sm:hidden">
                    {c.trades} {c.trades === 1 ? "trade" : "trades"}, {formatPct(c.winRate, false)} won
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <ShowAll total={result.stockContributions.length} shown={STOCKS_SHOWN} open={showAll} onToggle={() => setShowAll(!showAll)} noun="stocks" />
        </section>
      </div>
      <RuleNotes considered={universe.gating?.considered} left={universe.gating?.bypassed} />
    </ResultReveal>
  );
}
