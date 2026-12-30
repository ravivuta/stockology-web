"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { scoreTextClass } from "@/app/(app)/watchlist/tiers";
import { useShortlist } from "@/hooks/useShortlist";
import { Change, SectionTitle } from "@/components/ui/kit";
import { applyLabFundamentals, loadLabFundamentals, loadLabPrices, loadLabPricesBySymbol } from "@/lib/lab-session-cache";
import { INDEX_WARMUP_DAYS, strategyIndexes, type LabIndex, type LabStrategyId } from "@/lib/lab-strategies";
import { labHistoryDays, labReplayStartIndex } from "@/lib/lab-replay-window";
import { formatCurrency, formatSignedCurrency } from "@/lib/numberFormat";
import { formatScore } from "@/lib/marketFormat";
import type { PricePoint } from "@/lib/stock-chart";
import { usePortfolioStore, type StockHolding } from "@/store/portfolioStore";
import {
  Fact,
  FactSection,
  LAB_GRID,
  LAB_RAIL,
  ReplayHero,
  ResultReveal,
  RuleNotes,
  RunError,
  RunProgress,
  ShowAll,
  TickerKey,
  yearsLabel,
} from "./LabParts";
import { buildReplay, dollarReplay, formatPct } from "./replay";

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
  strategyLabel?: string;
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
  spy: PricePoint[];
  groupLabel: string;
  stocks: StockHolding[];
  monthly: boolean;
};

const STOCKS_SHOWN = 8;

export type LabStrategyChoice = { labStrategy: LabStrategyId; labIndex: LabIndex };

/** The strategy fields both replay routes read, with the index history it needs. */
export async function strategyPayload(choice: LabStrategyChoice, days: number) {
  const indexes = strategyIndexes(choice.labStrategy, choice.labIndex);
  const indexHistories = indexes.length ? await loadLabPricesBySymbol(indexes, days + INDEX_WARMUP_DAYS).catch(() => ({})) : {};
  return { ...choice, indexHistories };
}

/** Replays the given stocks together on one pot of cash. */
export function useShortlistReplay() {
  const [finished, setFinished] = useState<Finished | null>(null);
  const [loading, setLoading] = useState(false);
  const [pricesLoaded, setPricesLoaded] = useState(0);
  const [total, setTotal] = useState(0);

  async function run(stocks: StockHolding[], capital: number, years: string, useRSIGating: boolean, monthlyFunding: boolean, choice: LabStrategyChoice, groupLabel: string) {
    setLoading(true);
    setPricesLoaded(0);
    setTotal(stocks.length);
    setFinished(null);
    const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
    const state = usePortfolioStore.getState();
    const histories: Record<string, PricePoint[]> = {};
    let spy: PricePoint[] = [];
    const finish = (data: WatchlistSimulationResponse) => setFinished({ data, years, capital, histories, spy, stocks, groupLabel, monthly: monthlyFunding });
    try {
      const requestedYears = parseInt(years, 10) || 1;
      const maxSMA = Math.max(...stocks.map((stock) => Math.max(2, Math.trunc(stock.shortSMA || 50))), 50);
      const days = labHistoryDays(requestedYears, maxSMA);
      const symbols = stocks.map((stock) => stock.symbol);
      const spyLoad = loadLabPrices("SPY", days + 60).catch(() => [] as PricePoint[]);
      const fundLoad = loadLabFundamentals(symbols);
      await Promise.all([
        spyLoad,
        fundLoad,
        ...stocks.map(async ({ symbol }) => {
          const points = await loadLabPrices(symbol, days);
          if (points.length > 0) histories[symbol] = points;
          setPricesLoaded((n) => n + 1);
        }),
      ]);
      spy = await spyLoad;
      const funds = await fundLoad;
      const labSession = symbols.every((symbol) => funds[symbol]?.complete === true);
      const res = await fetch(`${basePath}/api/python/watchlist-simulation`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          years: requestedYears,
          labSession,
          histories,
          portfolioSize: capital,
          shortlistOnly: true,
          groupLabel,
          ...(await strategyPayload(choice, days)),
          riskAppetite: state.riskAppetite,
          enableRiskFilter: state.enableRiskFilter,
          limitWatchlistSize: state.limitWatchlistSize,
          trackedCount: state.stocks.filter((stock) => stock.symbol !== "$CASH").length,
          etfProfitTargetPercent: state.etfProfitTarget,
          stockProfitTargetPercent: state.stockProfitTarget,
          useRSIGating,
          monthlyFunding,
          stocks: stocks.map((stock) => ({ ...applyLabFundamentals(stock, funds[stock.symbol]), recommendation: undefined })),
        }),
      });
      finish(await res.json());
    } catch (e) {
      finish({ ok: false, error: String(e) });
    } finally {
      setLoading(false);
    }
  }

  return { run, loading, finished, pricesLoaded, total };
}

export function ShortlistReplayView({
  replay,
  stocks,
  years,
  groupLabel,
}: {
  replay: ReturnType<typeof useShortlistReplay>;
  stocks: StockHolding[];
  years: string;
  groupLabel: string;
}) {
  const { finished, loading, pricesLoaded, total } = replay;
  if (loading) {
    return (
      <RunProgress
        step={pricesLoaded >= total ? `Replaying ${yearsLabel(years)} across ${total} stocks` : `Loading prices, ${pricesLoaded} of ${total} stocks`}
        // The replay itself is the last step.
        done={pricesLoaded / (total + 1)}
      />
    );
  }
  if (finished?.groupLabel === groupLabel) {
    return finished.data.ok && finished.data.result && finished.data.universe ? (
      <WatchlistResult finished={finished} result={finished.data.result} universe={finished.data.universe} />
    ) : (
      <RunError>{finished.data.error ?? "Shortlist simulation failed"}</RunError>
    );
  }
  return stocks.length > 0 ? <Roster stocks={stocks} /> : <p className="text-[15px] text-subtle">There are no stocks in this selection.</p>;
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
  const { capital, histories, spy, stocks, monthly } = finished;
  const years = finished.data.years ?? (Number.parseInt(finished.years, 10) || 1);

  const lines = useMemo(() => {
    const runs = result.stockContributions.flatMap((c) => {
      const history = histories[c.symbol] ?? [];
      const sma = Math.min(500, Math.max(2, Math.trunc(stocks.find((s) => s.symbol === c.symbol)?.shortSMA || 50)));
      const startIndex = labReplayStartIndex(
        history.map((point) => point.date),
        years,
        sma,
      );
      if (history.length <= startIndex) return [];
      return [{
        history,
        startIndex,
        fills: (c.tradeLog ?? []).map((t) => ({ date: t.date, price: t.price, sharesAfter: t.totalQty ?? 0 })),
      }];
    });
    const replay = buildReplay(capital, runs, result.finalPortfolioValue, { monthly, years });
    return replay ? dollarReplay(replay, capital, spy, { monthly, years }) : null;
  }, [capital, histories, monthly, result, spy, stocks, years]);
  const spyEnd = lines?.hold.length ? lines.hold[lines.hold.length - 1] : null;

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
          holdNote="SPY"
          lines={lines}
          dollars
        />
        <div className={LAB_RAIL}>
          <FactSection title="Results">
            {finished.data.strategyLabel ? <Fact label="Strategy">{finished.data.strategyLabel}</Fact> : null}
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
            <Fact label="Same money in SPY">{spyEnd != null ? formatCurrency(spyEnd) : "Unavailable"}</Fact>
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
