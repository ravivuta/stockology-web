import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveHistoryClose, sanitizeProvidedHistoryMap } from "@/lib/historical-price-server";
import {
  computeIosRecommendation,
  computeRiskReturnScore,
  deriveMarketRegimeNowcast,
  estimateReduceQty,
  passesIndexOversoldRecovery,
  passesIndexThrustBounce,
  scaledEntryShares,
  selectedAnalystTarget,
  sma,
  type IosStockInput,
} from "@/lib/ios-recommendation";
import { INDEX_WARMUP_DAYS, labIndex, labStrategy, strategyIndexes, usesDipRules, type LabStrategyId } from "@/lib/lab-strategies";

/** The RSI settings the live recommendations use. */
export const LAB_RSI_GATE = {
  rsiPeriod: 14,
  rsiOversoldThreshold: 30,
  rsiOverboughtThreshold: 70,
  rsiHysteresisPoints: 5,
  rsiMinRisingDays: 2,
};
/** Enough history for the RSI average to settle, as it does in the live recommendations. */
export const LAB_RSI_HISTORY_DAYS = 252;

type Point = { date: string; close: number };
type IndexDay = { close: number; sma50: number; sma200: number; high3m: number; recovery: boolean; thrust: boolean };

export type LabDecision = { action: "BUY" | "ADD" | "SELL" | "REDUCE"; shares: number; comment: string };

function indexDays(points: Point[], from: string): Map<string, IndexDay> {
  const closes = points.map((p) => p.close);
  const out = new Map<string, IndexDay>();
  points.forEach((point, i) => {
    if (point.date < from) return;
    const window = closes.slice(Math.max(0, i + 1 - INDEX_WARMUP_DAYS), i + 1);
    out.set(point.date, {
      close: point.close,
      sma50: sma(window, 50),
      sma200: sma(window, 200),
      high3m: Math.max(...window.slice(-63)),
      recovery: passesIndexOversoldRecovery(window),
      thrust: passesIndexThrustBounce(window),
    });
  });
  return out;
}

/** Looks up the latest reading on or before a date. */
function lookup<T>(days: Map<string, T>): (date: string) => T | undefined {
  const dates = [...days.keys()].sort();
  return (date) => {
    const exact = days.get(date);
    if (exact) return exact;
    let lo = 0;
    let hi = dates.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (dates[mid] <= date) {
        found = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return found < 0 ? undefined : days.get(dates[found]);
  };
}

export async function createLabStrategy(
  supabase: SupabaseClient,
  payload: Record<string, unknown>,
  options: {
    startDate: string;
    historyDays: number;
    capital: number;
    useRSIGating: boolean;
    useTraderMode: boolean;
    etfProfitTargetPercent: number;
    stockProfitTargetPercent: number;
  }
) {
  const strategy = labStrategy(payload.labStrategy);
  const id: LabStrategyId = strategy.id;
  const indexSymbol = labIndex(payload.labIndex);
  const provided = sanitizeProvidedHistoryMap(payload.indexHistories);
  const indexes = new Map<string, (date: string) => IndexDay | undefined>();
  const batchDays = new Set<string>();

  for (const symbol of strategyIndexes(id, indexSymbol)) {
    let points: Point[] = (provided[symbol] ?? []).map((row) => ({ date: String(row.date).slice(0, 10), close: resolveHistoryClose(row) }));
    if (points.length < 200) {
      const { data } = await supabase.rpc("get_historical_prices", { p_symbol: symbol, p_days: options.historyDays + INDEX_WARMUP_DAYS });
      points = ((data ?? []) as { date: string; close: number | null; adjusted_close?: number | null }[])
        .map((row) => ({ date: String(row.date).slice(0, 10), close: resolveHistoryClose(row) }))
        .filter((row) => Number.isFinite(row.close) && row.close > 0)
        .sort((a, b) => a.date.localeCompare(b.date));
    }
    if (points.length < 200) throw new Error(`Not enough ${symbol} history to run ${strategy.name}.`);
    const days = indexDays(points, options.startDate);
    indexes.set(symbol, lookup(days));
    if (id === "pullback") {
      let bought = 0;
      let armed = 0;
      for (const [date, day] of days) {
        if (day.close >= day.high3m) {
          bought = 0;
          armed = 0;
          continue;
        }
        const level = Math.floor((1 - day.close / day.high3m) / 0.05 + 1e-9);
        armed = Math.max(armed, level);
        if (armed > bought && (!options.useRSIGating || day.recovery)) {
          batchDays.add(date);
          bought = armed;
        }
      }
    }
  }

  const indexOn = (date: string) => indexes.get(indexSymbol)?.(date);
  const regimes = new Map<string, ReturnType<typeof deriveMarketRegimeNowcast> | null>();
  const regimeOn = (date: string) => {
    if (regimes.has(date)) return regimes.get(date) ?? null;
    const spy = indexes.get("SPY")?.(date);
    const iwm = indexes.get("IWM")?.(date);
    const regime =
      spy && iwm
        ? deriveMarketRegimeNowcast(
            null,
            (spy.close / spy.sma200 - 1) * 100,
            (iwm.close / iwm.sma200 - 1) * 100,
            spy.recovery || iwm.recovery,
            spy.thrust || iwm.thrust
          )
        : null;
    regimes.set(date, regime);
    return regime;
  };

  const useTraderMode = id === "trader" || options.useTraderMode;
  const started = new Set<string>();

  function decide(args: {
    stock: IosStockInput;
    date: string;
    closes: number[];
    escalatingEntry: boolean;
    cash: number;
    /** Cash plus every holding's value. */
    portfolioValue: number;
    /** Shared-cash replays cannot overdraw. */
    limitToCash: boolean;
    holdBudget: number;
  }): LabDecision | null {
    const { stock, date, cash } = args;
    const price = stock.lastPrice ?? 0;
    const held = stock.quantity;
    const avg = stock.averageCost;
    const cost = held * avg;
    const affordable = (shares: number) => (args.limitToCash ? Math.min(shares, Math.floor(Math.max(cash, 0) / price)) : shares);
    const buy = (shares: number, comment: string): LabDecision | null => {
      const count = affordable(shares);
      return count > 0 ? { action: held > 0 ? "ADD" : "BUY", shares: count, comment } : null;
    };
    const sell = (comment: string): LabDecision => ({ action: "SELL", shares: held, comment });
    const target = selectedAnalystTarget(stock).value;

    if (id === "hold") {
      if (started.has(stock.symbol)) return null;
      started.add(stock.symbol);
      return buy(Math.floor(args.holdBudget / price), "Bought on the first day and held.");
    }

    if (id === "pullback") {
      const index = indexOn(date);
      if (held > 0) {
        const exit = target != null && target > 0 ? target : stock.isETF ? avg * (1 + options.etfProfitTargetPercent / 100) : undefined;
        if (exit != null && price >= exit) return sell("Target reached.");
        if (index && index.close >= index.sma200 * 1.1) return sell(`${indexSymbol} is 10% above its 200-day average.`);
      }
      if (!batchDays.has(date)) return null;
      const budget = Math.min(stock.transactionLimit, Math.max(0, stock.stockLimit - cost));
      return buy(Math.floor(budget / price), `${indexSymbol} pullback batch buy.`);
    }

    stock.score = stock.isETF ? undefined : computeRiskReturnScore(stock);
    const rec = computeIosRecommendation(stock, {
      closes: args.closes,
      etfProfitTargetPercent: options.etfProfitTargetPercent,
      stockProfitTargetPercent: options.stockProfitTargetPercent,
      skipWashSaleCheck: true,
      relaxScoreRequirement: true,
      useAISentiment: false,
      useRSIGating: options.useRSIGating,
      ...LAB_RSI_GATE,
      useTraderMode,
      escalatingEntry: args.escalatingEntry,
      availableCash: args.limitToCash ? cash : undefined,
      sellOnlyLongTermQualified: false,
    });

    if (rec.action === "SELL" && held > 0) return sell(rec.comments);
    if (rec.action === "REDUCE" && held > 0) {
      if (id === "capped") return null;
      const shares = Math.min(held, estimateReduceQty(price, cost, stock.stockLimit, stock.transactionLimit, (price - avg) * held));
      return shares > 0 ? { action: "REDUCE", shares, comment: rec.comments } : null;
    }

    if (id === "regime") {
      const regime = regimeOn(date);
      const cashShare = args.portfolioValue > 0 ? (Math.max(cash, 0) / args.portfolioValue) * 100 : 100;
      if (regime && cashShare + 0.5 < regime.cashTargetPct) {
        const oversized = held > 0 && (held * price >= options.capital * 0.12 || cost > stock.stockLimit);
        if (regime.regime === "risk_off" && oversized && stock.isETF !== true && price > avg) {
          const estimate = estimateReduceQty(
            price,
            cost,
            stock.stockLimit > 0 ? stock.stockLimit : Math.max(cost * 0.75, 1),
            stock.transactionLimit,
            (price - avg) * held
          );
          const toLimit = Math.max(0, cost - stock.stockLimit) / price;
          const gap = (args.portfolioValue * regime.cashTargetPct) / 100 - Math.max(cash, 0);
          const shares = Math.min(held, Math.floor(Math.min(estimate, toLimit > 0 ? toLimit : estimate, gap / price)));
          if (shares > 0) return { action: "REDUCE", shares, comment: "Risk-off market regime: trimmed to rebuild cash." };
        }
        return null;
      }
    }

    if (rec.action !== "BUY" && rec.action !== "ADD") return null;
    if (target != null && target > 0 && ((target - price) / price) * 100 < 25) return null;
    if (id === "confirmed") {
      const index = indexOn(date);
      if (!index || index.close >= index.sma50 || (options.useRSIGating && !index.recovery)) return null;
    }
    const prior = stock.transactionLimit > 0 && held > 0 ? Math.round(cost / stock.transactionLimit) : 0;
    const shares = scaledEntryShares(
      stock.transactionLimit,
      prior,
      cost,
      stock.stockLimit,
      price,
      args.escalatingEntry || stock.isETF === true || stock.includeInShortlist === true
    );
    if (id === "capped") return buy(Math.min(shares, Math.floor(Math.max(0, stock.stockLimit - cost) / price)), rec.comments);
    return buy(shares, rec.comments);
  }

  const label = id === "pullback" || id === "confirmed" ? `${strategy.name} (${indexSymbol})` : strategy.name;
  const considered = usesDipRules(id)
    ? [
        `Strategy: ${label}`,
        "ETF/Stock profit target settings",
        options.useRSIGating
          ? `Lab RSI gate (${LAB_RSI_GATE.rsiPeriod}-day, oversold ${LAB_RSI_GATE.rsiOversoldThreshold}, overbought ${LAB_RSI_GATE.rsiOverboughtThreshold})`
          : "Lab RSI gate off",
        "Each stock's moving average and rebuy settings",
        "The app's recommended limits and its own trade sizes",
      ]
    : id === "pullback"
      ? [`Strategy: ${label}`, options.useRSIGating ? `${indexSymbol} RSI recovery` : "Lab RSI gate off", "The app's recommended limits", "ETF profit target setting"]
      : [`Strategy: ${label}`, "The app's recommended limits as weights"];
  const notConsidered =
    id === "hold"
      ? ["All buy and sell rules", "RSI", "Analyst targets"]
      : id === "pullback"
        ? ["Each stock's moving average and score", "AI Sentiment (latest news digest)", "Sell-only long-term-qualified toggle", "Wash-sale rule"]
        : ["AI Sentiment (latest news digest)", "Sell-only long-term-qualified toggle", "Wash-sale rule", "Score/no-auto-buy gating"];

  return { id, label, decide, useTraderMode, considered, notConsidered };
}
