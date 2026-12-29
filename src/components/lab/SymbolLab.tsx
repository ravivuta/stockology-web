"use client";

import { useEffect, useId, useMemo, useState, type CSSProperties } from "react";
import { useShortlist } from "@/hooks/useShortlist";
import { ManualProfitTargetMark } from "@/components/stock/ManualProfitTargetMark";
import { Change, EmptyState, SectionTitle } from "@/components/ui/kit";
import { LineChart } from "@/components/ui/LineChart";
import { loadHistoricalPayloadForSymbol } from "@/lib/historical-price-client";
import {
  calculateTradingLimits,
  etfConcentrationFactorFromGuidance,
  etfShareRangeForRisk,
  recommendedWatchlistSize,
} from "@/lib/ios-recommendation";
import { formatCurrency, formatSignedCurrency } from "@/lib/numberFormat";
import { recommendationTextClass } from "@/lib/recommendation";
import type { PricePoint } from "@/lib/stock-chart";
import { usePortfolioStore } from "@/store/portfolioStore";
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
  yearsLabel,
  type DayNote,
} from "./LabParts";
import {
  MAX_CAPITAL,
  MIN_CAPITAL,
  buildReplay,
  dollarReplay,
  fillsFromSymbolTrades,
  formatDay,
  formatMonth,
  formatPct,
  usedCapital,
  type ReplayLines,
  type SymbolTrade,
} from "./replay";

type SingleSimulationResponse = {
  ok?: boolean;
  error?: string;
  criteriaUsed?: {
    shortSMA: number;
    dynamicFactor: number;
    stockLimit: number;
    transactionLimit: number;
    sellTargetReference?:
      { source: "Analyst Target" | "Manual Target"; value: number; summary: string } | { source: "Profit Target"; percent: number; summary: string };
    impactingSettings?: string[];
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
    trades: SymbolTrade[];
  };
};

/** The inputs a finished run used, so editing the form never relabels an old result. */
type Finished = { data: SingleSimulationResponse; symbol: string; capital: number; history: PricePoint[]; spy: PricePoint[] };

const TRADES_SHOWN = 20;
const SELL_TARGET_LABEL = { "Analyst Target": "Analyst target", "Manual Target": "Manual target", "Profit Target": "Profit target" };

function readableTrade(action: string): { label: string; detail: string; sell: boolean } {
  if (action === "BUY") return { label: "Buy", detail: "", sell: false };
  if (action === "ADD") return { label: "Add", detail: "", sell: false };
  if (action.startsWith("REDUCE")) return { label: "Trim", detail: "", sell: true };
  if (action === "SELL (Close)") return { label: "Sell", detail: "at the end", sell: true };
  return { label: "Sell", detail: "", sell: true };
}

export function SymbolLab({ premium }: { premium: boolean }) {
  const listId = useId();
  const [symbol, setSymbol] = useState("TSLA");
  const [editedCapital, setCapital] = useState<string | null>(null);
  const [years, setYears] = useState("1");
  const [finished, setFinished] = useState<Finished | null>(null);
  const [loading, setLoading] = useState(false);
  const [pricesLoaded, setPricesLoaded] = useState(false);
  const [preview, setPreview] = useState<{ symbol: string; points: PricePoint[] } | null>(null);
  const stocks = usePortfolioStore((s) => s.stocks);
  const portfolioSize = usePortfolioStore((s) => s.portfolioSize);
  const limitWatchlistSize = usePortfolioStore((s) => s.limitWatchlistSize);
  const riskAppetite = usePortfolioStore((s) => s.riskAppetite);
  const guideEtfShareByRisk = usePortfolioStore((s) => s.guideEtfShareByRisk);
  const etfShareMinPctLow = usePortfolioStore((s) => s.etfShareMinPctLow);
  const etfShareMaxPctLow = usePortfolioStore((s) => s.etfShareMaxPctLow);
  const etfShareMinPctMedium = usePortfolioStore((s) => s.etfShareMinPctMedium);
  const etfShareMaxPctMedium = usePortfolioStore((s) => s.etfShareMaxPctMedium);
  const etfShareMinPctHigh = usePortfolioStore((s) => s.etfShareMinPctHigh);
  const etfShareMaxPctHigh = usePortfolioStore((s) => s.etfShareMaxPctHigh);
  const capital = editedCapital ?? (portfolioSize > 0 ? String(Math.round(usedCapital(portfolioSize))) : "10000");
  const etfProfitTarget = usePortfolioStore((s) => s.etfProfitTarget);
  const stockProfitTarget = usePortfolioStore((s) => s.stockProfitTarget);
  const useRSIGatingForRecommendations = usePortfolioStore((s) => s.useRSIGatingForRecommendations);
  const rsiPeriodForRecommendations = usePortfolioStore((s) => s.rsiPeriodForRecommendations);
  const rsiOversoldThresholdForRecommendations = usePortfolioStore((s) => s.rsiOversoldThresholdForRecommendations);
  const rsiOverboughtThresholdForRecommendations = usePortfolioStore((s) => s.rsiOverboughtThresholdForRecommendations);
  const rsiHysteresisPointsForRecommendations = usePortfolioStore((s) => s.rsiHysteresisPointsForRecommendations);
  const rsiMinRisingDaysForRecommendations = usePortfolioStore((s) => s.rsiMinRisingDaysForRecommendations);
  const { tickerClass } = useShortlist();
  const typed = symbol.trim().toUpperCase();
  const trackedStock = useMemo(() => stocks.find((stock) => stock.symbol === typed), [stocks, typed]);
  const choices = useMemo(() => stocks.filter((stock) => stock.symbol !== "$CASH"), [stocks]);
  const typedCapital = parseFloat(capital) || 0;
  const capitalUsed = usedCapital(typedCapital);
  const days = (parseInt(years, 10) || 1) * 252 + (trackedStock?.shortSMA ?? 50) + 80;

  // The same inputs the portfolio uses to size a holding, applied to the replay's starting money.
  const limitInputs = useMemo(() => {
    const guidance = {
      riskAppetite,
      guideEtfShareByRisk,
      etfShareMinPctLow,
      etfShareMaxPctLow,
      etfShareMinPctMedium,
      etfShareMaxPctMedium,
      etfShareMinPctHigh,
      etfShareMaxPctHigh,
    };
    const active = choices.filter((stock) => stock.excludeFromShortlist !== true);
    const joins = trackedStock ? 0 : 1;
    const etfCount = active.filter((stock) => stock.isETF === true).length + joins;
    const range = etfShareRangeForRisk(riskAppetite, guidance);
    return {
      watchlistCount:
        limitWatchlistSize || active.length === 0 ? recommendedWatchlistSize(capitalUsed) : active.length + joins,
      etfCount,
      etfConcentrationFactor: etfConcentrationFactorFromGuidance(etfCount, capitalUsed, guidance),
      etfMinPortfolioRatio: guideEtfShareByRisk === false ? 0 : Math.round((range.min + range.max) / 2) / 100,
    };
  }, [
    capitalUsed,
    choices,
    etfShareMaxPctHigh,
    etfShareMaxPctLow,
    etfShareMaxPctMedium,
    etfShareMinPctHigh,
    etfShareMinPctLow,
    etfShareMinPctMedium,
    guideEtfShareByRisk,
    limitWatchlistSize,
    riskAppetite,
    trackedStock,
  ]);
  const trackedLimits = trackedStock
    ? calculateTradingLimits(
        capitalUsed,
        trackedStock.isETF,
        null,
        limitInputs.watchlistCount,
        trackedStock.marketCap,
        trackedStock.beta,
        trackedStock.isETF === true ? limitInputs.etfConcentrationFactor : 1,
        trackedStock.isETF === true ? limitInputs.etfMinPortfolioRatio : 0,
        trackedStock.isETF === true ? limitInputs.etfCount : 0,
      )
    : null;

  // Before a run, show the prices it will replay. The run then reads them from the same cache.
  const trackedSymbol = trackedStock && trackedStock.symbol !== "$CASH" ? trackedStock.symbol : null;
  useEffect(() => {
    if (!trackedSymbol) return;
    let cancelled = false;
    loadHistoricalPayloadForSymbol(trackedSymbol, days)
      .then((points) => {
        if (!cancelled) setPreview({ symbol: trackedSymbol, points });
      })
      .catch(() => {
        if (!cancelled) setPreview(null);
      });
    return () => {
      cancelled = true;
    };
  }, [trackedSymbol, days]);

  async function run() {
    if (!premium) return;
    setLoading(true);
    setPricesLoaded(false);
    setFinished(null);
    const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
    let history: PricePoint[] = [];
    let spy: PricePoint[] = [];
    try {
      const requestedYears = parseInt(years, 10) || 1;
      [history, spy] = await Promise.all([
        loadHistoricalPayloadForSymbol(typed, days),
        loadHistoricalPayloadForSymbol("SPY", days + 60).catch(() => []),
      ]);
      setPricesLoaded(true);
      const res = await fetch(`${basePath}/api/python/simulation`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol: typed,
          history,
          capital: typedCapital,
          years: requestedYears,
          shortSMA: trackedStock?.shortSMA,
          dynamicFactor: trackedStock?.dynamicFactor,
          ...limitInputs,
          beta: trackedStock?.beta,
          analystTarget: trackedStock?.analystTarget,
          analystTargetLow: trackedStock?.analystTargetLow,
          analystTargetMedian: trackedStock?.analystTargetMedian,
          analystTargetHigh: trackedStock?.analystTargetHigh,
          analystTargetMean: trackedStock?.analystTargetMean,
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
      setFinished({ data: await res.json(), symbol: typed, capital: capitalUsed, history, spy });
    } catch (e) {
      setFinished({ data: { ok: false, error: String(e) }, symbol: typed, capital: capitalUsed, history, spy });
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <SetupForm onRun={run} running={loading} disabled={!premium} action="Run replay">
        <label className="min-w-0 flex-1 basis-32 sm:max-w-44">
          <span className="mb-1.5 block text-sm text-subtle">Stock</span>
          <input
            list={listId}
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            className="field-input w-full uppercase"
          />
          <datalist id={listId}>
            {choices.map((stock) => (
              <option key={stock.symbol} value={stock.symbol}>
                {stock.name}
              </option>
            ))}
          </datalist>
        </label>
        <label className="min-w-0 flex-1 basis-32 sm:max-w-44">
          <span className="mb-1.5 block text-sm text-subtle">Start with</span>
          <span className="relative block">
            <span aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-subtle">
              $
            </span>
            <input inputMode="decimal" value={capital} onChange={(e) => setCapital(e.target.value)} className="field-input w-full !pl-7" />
          </span>
        </label>
        <PeriodPicker value={years} onChange={setYears} />
      </SetupForm>
      <p className="mt-4 text-sm text-subtle">
        {trackedStock && trackedLimits ? (
          <>
            Uses your saved rules for <span className={tickerClass(trackedStock)}>{trackedStock.symbol}</span>: {trackedStock.shortSMA}-day average,
            rebuy {trackedStock.dynamicFactor}% lower. The strategy recommends up to {formatCurrency(trackedLimits.transactionLimit)} a trade and a{" "}
            {formatCurrency(trackedLimits.stockLimit)} limit for this kind of stock in a portfolio of {formatCurrency(capitalUsed)}.
          </>
        ) : typed && choices.length > 0 ? (
          `${typed} is not in your watchlist, so the replay uses standard rules and the limits the strategy recommends for it.`
        ) : typed ? null : (
          "Enter a symbol to replay."
        )}
        {typedCapital < MIN_CAPITAL || typedCapital > MAX_CAPITAL ? ` The replay will start with ${formatCurrency(capitalUsed)}.` : null}
      </p>

      <div className="mt-8 min-h-[34rem] border-t border-border pt-8">
        {loading ? (
          <RunProgress
            step={pricesLoaded ? `Replaying ${yearsLabel(years)} of ${typed}` : `Loading ${yearsLabel(years)} of ${typed} prices`}
            done={pricesLoaded ? 0.5 : 0}
          />
        ) : finished ? (
          finished.data.ok && finished.data.result ? (
            <SymbolResult finished={finished} result={finished.data.result} />
          ) : (
            <RunError>{finished.data.error ?? "Simulation failed"}</RunError>
          )
        ) : preview && preview.symbol === trackedSymbol && trackedStock && preview.points.length > 1 ? (
          <PricePreview symbol={preview.symbol} name={trackedStock.name} ticker={tickerClass(trackedStock)} points={preview.points} />
        ) : typed && !trackedSymbol ? (
          <div className="-mt-8 [&>div]:border-t-0">
            <EmptyState title={`Ready to replay ${typed}`}>Its prices load when you run the replay.</EmptyState>
          </div>
        ) : null}
      </div>
    </>
  );
}

function PricePreview({ symbol, name, ticker, points }: { symbol: string; name?: string | null; ticker: string; points: PricePoint[] }) {
  const dates = useMemo(() => points.map((p) => p.date), [points]);
  const series = useMemo(() => [{ name: "Price", values: points.map((p) => p.close), tone: "price" as const }], [points]);
  const chartSignals = useMemo<CSSProperties>(
    () =>
      ({
        "--chart-price": "var(--stock-chart-price-line)",
      }) as CSSProperties,
    []
  );
  return (
    <div style={chartSignals}>
      <h2 className="text-base font-semibold">
        {name ? `${name} ` : null}
        <span className={ticker}>{symbol}</span> <span className="font-normal text-subtle">prices to replay</span>
      </h2>
      <LineChart
        className="mt-6"
        label={`${symbol} past prices`}
        dates={dates}
        series={series}
        height="clamp(260px, 42vh, 400px)"
        dateTicks={5}
        format={formatCurrency}
        formatTick={(n) => `$${n.toLocaleString("en-US")}`}
        formatDate={(d, use) => (use === "tip" ? formatDay(d) : formatMonth(d))}
      />
    </div>
  );
}

function SymbolResult({ finished, result }: { finished: Finished; result: NonNullable<SingleSimulationResponse["result"]> }) {
  const [showAll, setShowAll] = useState(false);
  const { symbol, capital, history, spy } = finished;
  const criteria = finished.data.criteriaUsed;
  const target = criteria?.sellTargetReference;
  const finalValue = capital * (1 + result.totalReturn / 100);

  const { lines, rows, notes } = useMemo(() => {
    const fills = criteria ? fillsFromSymbolTrades(result.trades, capital, criteria.transactionLimit) : [];
    const replay: ReplayLines | null =
      criteria && history.length > criteria.shortSMA
        ? buildReplay(capital, [{ history, startIndex: criteria.shortSMA, fills }], capital * (1 + result.totalReturn / 100))
        : null;
    const lines = replay ? dollarReplay(replay, capital, spy) : null;
    const rows = result.trades.map((trade, i) => ({
      ...trade,
      ...readableTrade(trade.action),
      // Share counts follow from the same check as the line: shown only when the total agrees.
      shares: lines ? Math.abs(fills[i].sharesAfter - (fills[i - 1]?.sharesAfter ?? 0)) : null,
    }));
    const notes = new Map<string, DayNote[]>();
    for (const row of rows) {
      const date = row.date.slice(0, 10);
      const count = row.shares == null ? "" : ` ${row.shares}`;
      notes.set(date, [
        ...(notes.get(date) ?? []),
        { label: row.label, sell: row.sell, text: `${row.label}${count} at ${formatCurrency(row.price)}` },
      ]);
    }
    return { lines, rows, notes };
  }, [capital, criteria, history, result, spy]);
  const spyEnd = lines?.hold.length ? lines.hold[lines.hold.length - 1] : null;

  const visible = showAll ? rows : rows.slice(0, TRADES_SHOWN);

  return (
    <ResultReveal>
      <div className={LAB_GRID}>
        <ReplayHero
          from={capital}
          to={finalValue}
          returnPct={result.totalReturn}
          what={`trading ${symbol}`}
          holdNote="SPY"
          lines={lines}
          notes={notes}
          dollars
        />
        <div className={LAB_RAIL}>
          <FactSection title="Results">
            <Fact label="Period">
              {lines ? `${formatMonth(lines.dates[0])} to ${formatMonth(lines.dates[lines.dates.length - 1])}` : result.periodDescription}
            </Fact>
            <Fact label="Return">
              <Change value={result.totalReturn}>{formatPct(result.totalReturn)}</Change>
            </Fact>
            <Fact label="Same money in SPY">{spyEnd != null ? formatCurrency(spyEnd) : "Unavailable"}</Fact>
            <Fact label="Finished trades">{result.totalTrades}</Fact>
            <Fact label="Buys and sells">
              {result.buySignals} and {result.sellSignals}
            </Fact>
            <Fact label="Trades that made money">{formatPct(result.winRate, false)}</Fact>
            <Fact label="Average per trade">
              <Change value={result.avgProfitPerTrade}>{formatSignedCurrency(result.avgProfitPerTrade)}</Change>
            </Fact>
            <Fact label="Largest drop">{formatPct(-result.maxDrawdown)}</Fact>
            <Fact label="First price">{formatCurrency(result.startPrice)}</Fact>
            <Fact label="Last price">{formatCurrency(result.endPrice)}</Fact>
          </FactSection>
          {criteria ? (
            <FactSection title="Rules used">
              <Fact label="Buys at average of">{criteria.shortSMA} days</Fact>
              <Fact label="Rebuys lower by">{formatPct(criteria.dynamicFactor, false)}</Fact>
              <Fact label="Recommended limit">{formatCurrency(criteria.stockLimit)}</Fact>
              <Fact label="Most per trade">{formatCurrency(criteria.transactionLimit)}</Fact>
              <Fact label={target ? SELL_TARGET_LABEL[target.source] : "Sell target"}>
                <span className="inline-flex items-center gap-1.5">
                  {target?.source === "Profit Target" ? <ManualProfitTargetMark /> : null}
                  {target?.summary ?? "Unavailable"}
                </span>
              </Fact>
              {criteria.impactingSettings?.length ? (
                <Fact label="Impacting settings">
                  <span className="inline-flex flex-col items-end gap-0.5 text-right">
                    {criteria.impactingSettings.map((item) => (
                      <span key={item}>{item}</span>
                    ))}
                  </span>
                </Fact>
              ) : null}
            </FactSection>
          ) : null}
        </div>

        <section aria-labelledby="symbol-trades" className="min-w-0">
          <SectionTitle note={rows.length || undefined}>
            <span id="symbol-trades">Trades</span>
          </SectionTitle>
          {rows.length === 0 ? (
            <p className="border-y border-border py-6 text-[15px] text-subtle">The rules never bought {symbol} in this period.</p>
          ) : (
            <table className="w-full text-[15px]">
              <thead className="max-sm:sr-only">
                <tr className="border-b border-border text-left text-xs text-subtle [&>th]:h-10 [&>th]:px-0 [&>th]:font-normal">
                  <th scope="col">Trade</th>
                  <th scope="col">Date</th>
                  <th scope="col" className="text-right">
                    Shares
                  </th>
                  <th scope="col" className="text-right">
                    Price
                  </th>
                  <th scope="col" className="text-right">
                    Profit
                  </th>
                </tr>
              </thead>
              <tbody>
                {visible.map((row, i) => (
                  <tr
                    key={`${row.date}-${row.action}-${i}`}
                    className="rise border-b border-border hover:bg-row-hover max-sm:grid max-sm:grid-cols-[1fr_auto] max-sm:gap-x-4 max-sm:py-3 [&>td]:px-0 sm:[&>td]:h-12"
                    style={{ "--i": i } as React.CSSProperties}
                  >
                    <td className={recommendationTextClass(row.sell ? "SELL" : "BUY")}>
                      {row.label}
                      {row.detail ? <span className="text-subtle"> {row.detail}</span> : null}
                    </td>
                    <td className="text-subtle max-sm:order-3 max-sm:text-sm">{formatDay(row.date)}</td>
                    <td className="text-right max-sm:hidden">{row.shares ?? "—"}</td>
                    <td className="text-right max-sm:order-4 max-sm:text-sm max-sm:text-subtle">
                      {row.shares != null ? <span className="sm:hidden">{row.shares} at </span> : null}
                      {formatCurrency(row.price)}
                    </td>
                    <td className="text-right max-sm:order-2">
                      {row.profit != null ? (
                        <Change value={row.profit}>{formatSignedCurrency(row.profit)}</Change>
                      ) : (
                        <span className="text-subtle max-sm:hidden">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <ShowAll total={rows.length} shown={TRADES_SHOWN} open={showAll} onToggle={() => setShowAll(!showAll)} noun="trades" />
        </section>
      </div>
      <RuleNotes considered={criteria?.considered} left={criteria?.notConsidered} />
    </ResultReveal>
  );
}
