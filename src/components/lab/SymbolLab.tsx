"use client";

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { useShortlist } from "@/hooks/useShortlist";
import { ManualProfitTargetMark } from "@/components/stock/ManualProfitTargetMark";
import { Change, EmptyState, SectionTitle, Switch } from "@/components/ui/kit";
import { LineChart } from "@/components/ui/LineChart";
import { loadLabFundamentals, loadLabPrices, loadLabSymbolProfile } from "@/lib/lab-session-cache";
import {
  calculateTradingLimits,
  etfConcentrationFactorFromGuidance,
  etfShareRangeForRisk,
  formatRebuyDrop,
  recommendedWatchlistSize,
} from "@/lib/ios-recommendation";
import {
  INDEX_WARMUP_DAYS,
  LAB_STRATEGIES,
  labIndex,
  labStrategy,
  usesIndexChoice,
  usesRsi,
  type LabIndex,
  type LabStrategyId,
} from "@/lib/lab-strategies";
import { labHistoryDays } from "@/lib/lab-replay-window";
import { formatCurrency, formatSignedCurrency } from "@/lib/numberFormat";
import { recommendationTextClass } from "@/lib/recommendation";
import type { PricePoint } from "@/lib/stock-chart";
import { hasSupabaseConfig } from "@/lib/supabase/client";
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
  yearsLabel,
  type DayNote,
} from "./LabParts";
import { ShortlistReplayView, strategyPayload, useShortlistReplay } from "./WatchlistLab";
import {
  MAX_CAPITAL,
  buildReplay,
  dollarReplay,
  formatDay,
  formatMonth,
  formatPct,
  usedMaxInvestment,
  type ReplayLines,
  type SymbolTrade,
} from "./replay";

type SingleSimulationResponse = {
  ok?: boolean;
  error?: string;
  criteriaUsed?: {
    labStrategy: LabStrategyId;
    strategyLabel: string;
    shortSMA: number;
    startIndex?: number;
    dynamicFactor: number;
    rebuyDrop: string;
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
type Finished = { data: SingleSimulationResponse; symbol: string; capital: number; history: PricePoint[]; spy: PricePoint[]; monthly: boolean; years: number };

const TRADES_SHOWN = 20;
/** Default portfolio size for Lab replays only. */
const LAB_PORTFOLIO = 100_000;
/** Kept apart from the recommendations' RSI setting, which this never changes. */
const LAB_RSI_KEY = "stockology-lab-rsi-gate";
/** Kept apart from the RSI switch. On releases cash month by month; off keeps all cash available on the first day. */
const LAB_MONTHLY_KEY = "stockology-lab-monthly-cash";

export const SHORTLIST_CHOICE = "__shortlist";
const ETF_CHOICE = "__etfs";
const ALL_CHOICE = "__all";
const OTHER_CHOICE = "__other";
const GROUPS: Record<string, string> = {
  [SHORTLIST_CHOICE]: "Your current shortlist, including pinned stocks and ETFs",
  [ETF_CHOICE]: "ETFs only from your watchlist",
  [ALL_CHOICE]: "All stocks and ETFs in your watchlist",
};

type LimitProfile = { symbol: string; marketCap?: number; beta?: number; isETF: boolean };
const SELL_TARGET_LABEL = { "Analyst Target": "Analyst target", "Manual Target": "Manual target", "Profit Target": "Profit target" };

function readableTrade(action: string): { label: string; detail: string; sell: boolean } {
  if (action === "BUY") return { label: "Buy", detail: "", sell: false };
  if (action === "ADD") return { label: "Add", detail: "", sell: false };
  if (action.startsWith("REDUCE")) return { label: "Trim", detail: "", sell: true };
  if (action === "SELL (Close)") return { label: "Sell", detail: "at the end", sell: true };
  return { label: "Sell", detail: "", sell: true };
}

export function SymbolLab({
  premium,
  choice,
  onChoose,
}: {
  premium: boolean;
  choice: string | null;
  onChoose: (choice: string) => void;
}) {
  const [otherSymbol, setOtherSymbol] = useState("TSLA");
  const shortlistReplay = useShortlistReplay();
  const [edited, setEdited] = useState<{ symbol: string; value: string } | null>(null);
  const [profile, setProfile] = useState<LimitProfile | null>(null);
  const [years, setYears] = useState("1");
  const [strategyId, setStrategyId] = useState<LabStrategyId>("indexHold");
  const [indexChoice, setIndexChoice] = useState<LabIndex>("SPY");
  const [hasQqq, setHasQqq] = useState(false);
  const strategy = labStrategy(strategyId);
  const needsIndex = usesIndexChoice(strategyId);
  useEffect(() => {
    if (!needsIndex) return;
    let cancelled = false;
    loadLabPrices("QQQ", INDEX_WARMUP_DAYS)
      .then((points) => {
        if (!cancelled) setHasQqq(points.length >= 200);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [needsIndex]);
  const [labRsi, setLabRsi] = useState(true);
  useEffect(() => {
    try {
      if (localStorage.getItem(LAB_RSI_KEY) === "off") setLabRsi(false);
    } catch {
      // Storage is unavailable, so the default stays.
    }
  }, []);
  function changeLabRsi(on: boolean) {
    setLabRsi(on);
    try {
      localStorage.setItem(LAB_RSI_KEY, on ? "on" : "off");
    } catch {
      // The choice still applies until the page reloads.
    }
  }
  const [labMonthly, setLabMonthly] = useState(true);
  useEffect(() => {
    try {
      if (localStorage.getItem(LAB_MONTHLY_KEY) === "off") setLabMonthly(false);
    } catch {
      // Storage is unavailable, so the default stays.
    }
  }, []);
  function changeLabMonthly(on: boolean) {
    setLabMonthly(on);
    try {
      localStorage.setItem(LAB_MONTHLY_KEY, on ? "on" : "off");
    } catch {
      // The choice still applies until the page reloads.
    }
  }
  const [finished, setFinished] = useState<Finished | null>(null);
  const [loading, setLoading] = useState(false);
  const [pricesLoaded, setPricesLoaded] = useState(false);
  const [preview, setPreview] = useState<{ symbol: string; points: PricePoint[] } | null>(null);
  const stocks = usePortfolioStore((s) => s.stocks);
  const limitWatchlistSize = usePortfolioStore((s) => s.limitWatchlistSize);
  const riskAppetite = usePortfolioStore((s) => s.riskAppetite);
  const guideEtfShareByRisk = usePortfolioStore((s) => s.guideEtfShareByRisk);
  const etfShareMinPctLow = usePortfolioStore((s) => s.etfShareMinPctLow);
  const etfShareMaxPctLow = usePortfolioStore((s) => s.etfShareMaxPctLow);
  const etfShareMinPctMedium = usePortfolioStore((s) => s.etfShareMinPctMedium);
  const etfShareMaxPctMedium = usePortfolioStore((s) => s.etfShareMaxPctMedium);
  const etfShareMinPctHigh = usePortfolioStore((s) => s.etfShareMinPctHigh);
  const etfShareMaxPctHigh = usePortfolioStore((s) => s.etfShareMaxPctHigh);
  const etfProfitTarget = usePortfolioStore((s) => s.etfProfitTarget);
  const stockProfitTarget = usePortfolioStore((s) => s.stockProfitTarget);
  const { tickerClass, isShortlisted } = useShortlist();
  const choices = useMemo(() => stocks.filter((stock) => stock.symbol !== "$CASH"), [stocks]);
  const shortlist = useMemo(() => choices.filter((stock) => isShortlisted(stock)), [choices, isShortlisted]);
  const etfs = useMemo(() => choices.filter((stock) => stock.isETF === true), [choices]);
  const fallbackChoice = choices.find((stock) => stock.symbol === "TSLA")?.symbol ?? choices[0]?.symbol ?? OTHER_CHOICE;
  const lockedChoice = strategyId === "indexHold" ? SHORTLIST_CHOICE : strategyId === "etfHold" ? ETF_CHOICE : null;
  const selected =
    lockedChoice ??
    (choice != null && (choice in GROUPS || choice === OTHER_CHOICE || choices.some((stock) => stock.symbol === choice)) ? choice : fallbackChoice);
  const wholeList = selected in GROUPS;
  const group = selected === ETF_CHOICE ? etfs : selected === ALL_CHOICE ? choices : shortlist;
  const typed = wholeList ? "" : selected === OTHER_CHOICE ? otherSymbol.trim().toUpperCase() : selected;
  const trackedStock = useMemo(() => stocks.find((stock) => stock.symbol === typed), [stocks, typed]);
  const days = labHistoryDays(parseInt(years, 10) || 1, trackedStock?.shortSMA ?? 50);

  // An untracked symbol still needs its size and risk to get a recommended limit.
  const untracked = !trackedStock && /^[A-Z0-9.^-]{1,10}$/.test(typed) ? typed : null;
  useEffect(() => {
    if (!untracked || !hasSupabaseConfig()) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const data = await loadLabSymbolProfile(untracked);
      if (cancelled) return;
      setProfile({
        symbol: untracked,
        marketCap: data?.marketCap,
        beta: data?.beta,
        isETF: data?.isETF === true,
      });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [untracked]);
  const limitProfile = trackedStock ?? (profile?.symbol === typed ? profile : null);

  // The same inputs the portfolio uses to size a holding.
  const limitsFor = useMemo(() => {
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
    const range = etfShareRangeForRisk(riskAppetite, guidance);
    return (stock: Pick<StockHolding, "isETF" | "marketCap" | "beta"> | null, base: number, joins: number) => {
      const etfCount = active.filter((item) => item.isETF === true).length + joins;
      const isETF = stock?.isETF === true;
      return calculateTradingLimits(
        base,
        isETF,
        null,
        limitWatchlistSize || active.length === 0 ? recommendedWatchlistSize(base) : active.length + joins,
        stock?.marketCap,
        stock?.beta,
        isETF ? etfConcentrationFactorFromGuidance(etfCount, base, guidance) : 1,
        isETF && guideEtfShareByRisk !== false ? Math.round((range.min + range.max) / 2) / 100 : 0,
        isETF ? etfCount : 0,
      );
    };
  }, [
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
  ]);
  const portfolioBase = LAB_PORTFOLIO;
  const recommended = limitsFor(limitProfile, portfolioBase, trackedStock ? 0 : 1);
  const capitalKey = wholeList ? selected : typed;
  const capital =
    edited?.symbol === capitalKey ? edited.value : String(Math.round(usedMaxInvestment(wholeList ? portfolioBase : recommended.stockLimit)));
  const typedCapital = parseFloat(capital) || 0;
  const capitalUsed = usedMaxInvestment(typedCapital);
  const transactionLimit = recommended.stockLimit > 0 ? capitalUsed * (recommended.transactionLimit / recommended.stockLimit) : 0;

  // Before a run, show the prices it will replay. The run then reads them from the same cache.
  const trackedSymbol = trackedStock && trackedStock.symbol !== "$CASH" ? trackedStock.symbol : null;
  useEffect(() => {
    if (!trackedSymbol) return;
    let cancelled = false;
    loadLabPrices(trackedSymbol, days)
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
    if (wholeList) {
      const sized = group.map((stock) => ({ ...stock, ...limitsFor(stock, capitalUsed, 0) }));
      await shortlistReplay.run(sized, capitalUsed, years, labRsi, labMonthly, { labStrategy: strategyId, labIndex: indexChoice }, GROUPS[selected]);
      return;
    }
    setLoading(true);
    setPricesLoaded(false);
    setFinished(null);
    const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
    let history: PricePoint[] = [];
    let spy: PricePoint[] = [];
    const requestedYears = parseInt(years, 10) || 1;
    try {
      [history, spy] = await Promise.all([
        loadLabPrices(typed, days),
        loadLabPrices("SPY", days + 60).catch(() => []),
      ]);
      const [strategyFields, funds] = await Promise.all([
        strategyPayload({ labStrategy: strategyId, labIndex: indexChoice }, days),
        loadLabFundamentals([typed]),
      ]);
      const fund = funds[typed];
      setPricesLoaded(true);
      const res = await fetch(`${basePath}/api/python/simulation`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...strategyFields,
          labSession: fund?.complete === true,
          symbol: typed,
          history,
          capital: capitalUsed,
          years: requestedYears,
          shortSMA: trackedStock?.shortSMA,
          dynamicFactor: trackedStock?.dynamicFactor,
          beta: trackedStock?.beta ?? fund?.beta ?? limitProfile?.beta,
          marketCap: trackedStock?.marketCap ?? fund?.marketCap ?? limitProfile?.marketCap,
          isETF: trackedStock?.isETF ?? fund?.isETF ?? limitProfile?.isETF,
          escalatingEntry: trackedStock ? isShortlisted(trackedStock) : false,
          useRSIGating: labRsi,
          monthlyFunding: labMonthly,
          trailingPE: trackedStock?.trailingPE ?? fund?.trailingPE,
          returnOnEquity: trackedStock?.returnOnEquity ?? fund?.returnOnEquity,
          profitMargin: trackedStock?.profitMargin ?? fund?.profitMargin,
          debtToEquity: trackedStock?.debtToEquity ?? fund?.debtToEquity,
          moatScore: trackedStock?.moatScore ?? fund?.moatScore,
          dividendYield: trackedStock?.dividendYield ?? fund?.dividendYield,
          payoutRatio: trackedStock?.payoutRatio ?? fund?.payoutRatio,
          analystTarget: trackedStock?.analystTarget ?? fund?.analystTarget,
          analystTargetLow: trackedStock?.analystTargetLow ?? fund?.analystTargetLow,
          analystTargetMedian: trackedStock?.analystTargetMedian ?? fund?.analystTargetMedian,
          analystTargetHigh: trackedStock?.analystTargetHigh ?? fund?.analystTargetHigh,
          analystTargetMean: trackedStock?.analystTargetMean ?? fund?.analystTargetMean,
          analystAvg: trackedStock?.analystAvg ?? fund?.analystAvg,
          peg: trackedStock?.peg ?? fund?.peg,
          sentimentScore: trackedStock?.aiSentimentScore ?? fund?.sentimentScore,
          etfProfitTargetPercent: etfProfitTarget,
          stockProfitTargetPercent: stockProfitTarget,
          targetPrice: trackedStock?.targetPrice,
        }),
      });
      setFinished({ data: await res.json(), symbol: typed, capital: capitalUsed, history, spy, monthly: labMonthly, years: requestedYears });
    } catch (e) {
      setFinished({ data: { ok: false, error: String(e) }, symbol: typed, capital: capitalUsed, history, spy, monthly: labMonthly, years: requestedYears });
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <SetupForm
        onRun={run}
        running={wholeList ? shortlistReplay.loading : loading}
        disabled={!premium || (wholeList ? group.length === 0 : !typed)}
        action="Run replay"
      >
        <label className="min-w-0 flex-1 basis-44 sm:max-w-60">
          <span className="mb-1.5 block text-sm text-subtle">Stock</span>
          <select value={selected} onChange={(e) => onChoose(e.target.value)} disabled={lockedChoice != null} className="field-input w-full disabled:opacity-60">
            <option value={SHORTLIST_CHOICE}>Entire shortlist ({shortlist.length})</option>
            <option value={ETF_CHOICE}>ETFs only from watchlist ({etfs.length})</option>
            <option value={ALL_CHOICE}>All stocks and ETFs in watchlist ({choices.length})</option>
            {choices.map((stock) => (
              <option key={stock.symbol} value={stock.symbol}>
                {stock.name ? `${stock.symbol} · ${stock.name}` : stock.symbol}
              </option>
            ))}
            <option value={OTHER_CHOICE}>Other ticker…</option>
          </select>
        </label>
        {selected === OTHER_CHOICE ? (
          <label className="min-w-0 flex-1 basis-28 sm:max-w-36">
            <span className="mb-1.5 block text-sm text-subtle">Ticker</span>
            <input
              value={otherSymbol}
              onChange={(e) => setOtherSymbol(e.target.value)}
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              className="field-input w-full uppercase"
            />
          </label>
        ) : null}
        <label className="min-w-0 flex-1 basis-48 sm:max-w-64">
          <span className="mb-1.5 block text-sm text-subtle">Strategy</span>
          <select value={strategyId} onChange={(e) => setStrategyId(labStrategy(e.target.value).id)} className="field-input w-full">
            {LAB_STRATEGIES.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        {needsIndex ? (
          <label className="min-w-0 flex-1 basis-24 sm:max-w-28">
            <span className="mb-1.5 block text-sm text-subtle">Index</span>
            <select value={indexChoice} onChange={(e) => setIndexChoice(labIndex(e.target.value))} className="field-input w-full">
              {(hasQqq ? ["SPY", "IWM", "QQQ"] : ["SPY", "IWM"]).map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className="min-w-0 flex-1 basis-32 sm:max-w-44">
          <span className="mb-1.5 block text-sm text-subtle">{wholeList ? "Portfolio size" : "Max investment"}</span>
          <span className="relative block">
            <span aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-subtle">
              $
            </span>
            <input inputMode="decimal" value={capital} onChange={(e) => setEdited({ symbol: capitalKey, value: e.target.value })} className="field-input w-full !pl-7" />
          </span>
        </label>
        <PeriodPicker value={years} onChange={setYears} />
        <div title="Applies only to this replay. Your recommendations keep their own RSI setting.">
          <Switch checked={usesRsi(strategyId) && labRsi} onChange={changeLabRsi} label="RSI gate" disabled={!usesRsi(strategyId)} />
        </div>
        <div title="On, cash is released month by month. Off, all cash is available on the first day.">
          <Switch checked={labMonthly} onChange={changeLabMonthly} label="Monthly cash" />
        </div>
      </SetupForm>
      <p className="mt-4 text-sm text-subtle">{strategy.summary}</p>
      <p className="mt-2 text-sm text-subtle">
        {wholeList ? (
          `Replays ${group.length} ${selected === ETF_CHOICE ? "ETFs" : "stocks"} sharing this portfolio, each with the limits the app recommends for it.`
        ) : trackedStock ? (
          <>
            Based on app strategy, the optimized parameters for <span className={tickerClass(trackedStock)}>{trackedStock.symbol}</span>: {trackedStock.shortSMA}-day average,
            rebuy {formatRebuyDrop(trackedStock, trackedStock.dynamicFactor)} lower.{" "}
          </>
        ) : typed && !trackedStock && choices.length > 0 ? (
          `${typed} is not in your watchlist, so the replay uses standard rules. `
        ) : typed ? null : (
          "Enter a symbol to replay."
        )}
        {typed
          ? `Each trade is about ${formatCurrency(transactionLimit)}. The app recommends a ${formatCurrency(recommended.stockLimit)} max investment for this kind of stock.`
          : null}
        {usesRsi(strategyId) ? " The RSI gate here applies only to this replay." : " This strategy does not use the RSI gate."}
        {labMonthly
          ? " Monthly cash releases the first share on the first replay day, then on the first trading day of each later month. SPY receives cash the same way. Unreleased cash is left out of both lines."
          : " All cash is available on the first day."}
        {typedCapital < 1 || typedCapital > MAX_CAPITAL ? ` The replay will use ${formatCurrency(capitalUsed)}.` : null}
      </p>

      <div className="mt-8 min-h-[34rem] border-t border-border pt-8">
        {wholeList ? (
          <ShortlistReplayView replay={shortlistReplay} stocks={group} years={years} groupLabel={GROUPS[selected]} />
        ) : loading ? (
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
      <p className="mt-8 max-w-3xl text-sm text-subtle">{strategy.note}</p>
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
  const { symbol, capital, history, spy, monthly, years } = finished;
  const criteria = finished.data.criteriaUsed;
  const target = criteria?.sellTargetReference;
  const finalValue = capital * (1 + result.totalReturn / 100);

  const { lines, rows, notes } = useMemo(() => {
    const fills = result.trades;
    const replay: ReplayLines | null =
      criteria && history.length > criteria.shortSMA
        ? buildReplay(capital, [{ history, startIndex: criteria.startIndex ?? criteria.shortSMA, fills }], capital * (1 + result.totalReturn / 100), { monthly, years })
        : null;
    const lines = replay ? dollarReplay(replay, capital, spy, { monthly, years }) : null;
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
  }, [capital, criteria, history, monthly, result, spy, years]);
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
          price={
            lines
              ? lines.dates.map((date) => {
                  const point = history.find((row) => row.date.slice(0, 10) === date);
                  return point && point.close > 0 ? point.close : null;
                })
              : undefined
          }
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
              <Fact label="Strategy">{criteria.strategyLabel}</Fact>
              {criteria.labStrategy !== "indexHold" ? (
                <>
                  <Fact label="Buys at average of">{criteria.shortSMA} days</Fact>
                  <Fact label="Rebuys lower by">{criteria.rebuyDrop}</Fact>
                </>
              ) : null}
              <Fact label="Max investment">{formatCurrency(criteria.stockLimit)}</Fact>
              <Fact label="Most per trade">{formatCurrency(criteria.transactionLimit)}</Fact>
              {criteria.labStrategy !== "trader" ? null : (
              <Fact label={target ? SELL_TARGET_LABEL[target.source] : "Sell target"}>
                <span className="inline-flex items-center gap-1.5">
                  {target?.source === "Profit Target" ? <ManualProfitTargetMark /> : null}
                  {target?.summary ?? "Unavailable"}
                </span>
              </Fact>
              )}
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
