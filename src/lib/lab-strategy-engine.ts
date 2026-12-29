import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveHistoryClose, sanitizeProvidedHistoryMap } from "@/lib/historical-price-server";
import {
  computeIosRecommendation,
  computeRiskReturnScore,
  estimateReduceQty,
  passesIndexOversoldRecovery,
  passesRSIReversalWithHysteresis,
  passesRSISellSignalWithHysteresis,
  rebuyPriceFactor,
  scaledEntryShares,
  selectedAnalystTarget,
  sma,
  type IosStockInput,
} from "@/lib/ios-recommendation";
import { INDEX_WARMUP_DAYS, labIndex, labStrategy, strategyIndexes, type LabStrategyId } from "@/lib/lab-strategies";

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
type IndexDay = { close: number; sma200: number; recovery: boolean };

export type LabDecision = { action: "BUY" | "ADD" | "SELL" | "REDUCE"; shares: number; comment: string };

function indexDays(points: Point[], from: string): Map<string, IndexDay> {
  const closes = points.map((p) => p.close);
  const out = new Map<string, IndexDay>();
  points.forEach((point, i) => {
    if (point.date < from || i < 199) return;
    const window = closes.slice(Math.max(0, i + 1 - INDEX_WARMUP_DAYS), i + 1);
    out.set(point.date, { close: point.close, sma200: sma(window, 200), recovery: passesIndexOversoldRecovery(window) });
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
    useRSIGating: boolean;
    etfProfitTargetPercent: number;
    stockProfitTargetPercent: number;
  }
) {
  const strategy = labStrategy(payload.labStrategy);
  const id: LabStrategyId = strategy.id;
  const indexSymbol = labIndex(payload.labIndex);
  const provided = sanitizeProvidedHistoryMap(payload.indexHistories);
  let indexOn: (date: string) => IndexDay | undefined = () => undefined;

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
    indexOn = lookup(indexDays(points, options.startDate));
  }

  const rsi = options.useRSIGating;
  const lastIndexBuy = new Map<string, number>();

  function decide(args: {
    stock: IosStockInput;
    date: string;
    closes: number[];
    escalatingEntry: boolean;
    cash: number;
    /** Shared-cash replays cannot overdraw. */
    limitToCash: boolean;
  }): LabDecision | null {
    const { stock, date, closes, cash } = args;
    const price = stock.lastPrice ?? 0;
    const held = stock.quantity;
    const avg = stock.averageCost;
    const cost = held * avg;
    const limit = stock.stockLimit;
    const trade = stock.transactionLimit;
    const prior = trade > 0 && held > 0 ? Math.round(cost / trade) : 0;
    const escalating = args.escalatingEntry || stock.isETF === true || stock.includeInShortlist === true;
    const buy = (shares: number, comment: string): LabDecision | null => {
      const count = args.limitToCash ? Math.min(shares, Math.floor(Math.max(cash, 0) / price)) : shares;
      return count > 0 ? { action: held > 0 ? "ADD" : "BUY", shares: count, comment } : null;
    };
    const oneTrade = () => Math.floor(Math.min(trade, Math.max(0, limit - cost)) / price);

    if (id === "indexHold") {
      const index = indexOn(date);
      if (!index || index.close >= index.sma200 || (rsi && !index.recovery)) return null;
      const last = lastIndexBuy.get(stock.symbol);
      if (held > 0 && last != null && index.close > last * 0.95) return null;
      const decision = buy(oneTrade(), `${indexSymbol} is below its 200-day average.`);
      if (decision) lastIndexBuy.set(stock.symbol, index.close);
      return decision;
    }

    if (id === "etfHold") {
      if (stock.isETF !== true || cost >= limit) return null;
      const average = sma(closes, stock.shortSMA);
      const trigger = held > 0 ? average * rebuyPriceFactor(stock, stock.dynamicFactor, prior) : average;
      if (price > trigger || (rsi && !passesIndexOversoldRecovery(closes))) return null;
      return buy(oneTrade(), "ETF is on a dip.");
    }

    stock.score = stock.isETF ? undefined : computeRiskReturnScore(stock);
    const trim = () => Math.min(held, estimateReduceQty(price, cost, limit, trade, (price - avg) * held));

    if (id === "stockHold") {
      const score = stock.score ?? 0;
      const canTrim = held > 0 && (score <= 0 || score < 70);
      const reduce = (comment: string): LabDecision | null => {
        // Always keep at least one share.
        const shares = Math.min(trim(), held - 1);
        return shares > 0 ? { action: "REDUCE", shares, comment } : null;
      };
      if (
        canTrim &&
        rsi &&
        price > avg &&
        passesRSISellSignalWithHysteresis(closes, LAB_RSI_GATE.rsiPeriod, LAB_RSI_GATE.rsiOverboughtThreshold, LAB_RSI_GATE.rsiHysteresisPoints, LAB_RSI_GATE.rsiMinRisingDays)
      ) {
        const decision = reduce("RSI overbought reversal trim.");
        if (decision) return decision;
      }
      const average = sma(closes, stock.shortSMA);
      const basis = (stock.score ?? 100) < 90 && avg > 0 ? avg : average;
      const trigger = held > 0 ? basis * rebuyPriceFactor(stock, stock.dynamicFactor, prior) : average;
      const rsiReady =
        !rsi ||
        held === 0 ||
        cost <= limit ||
        passesRSIReversalWithHysteresis(closes, LAB_RSI_GATE.rsiPeriod, LAB_RSI_GATE.rsiOversoldThreshold, LAB_RSI_GATE.rsiHysteresisPoints, LAB_RSI_GATE.rsiMinRisingDays);
      const scoreAllows = held === 0 || score <= 0 || score >= 50;
      if (price <= trigger && cost < 2 * limit && price < trade && rsiReady && scoreAllows) {
        const decision = buy(scaledEntryShares(trade, prior, cost, limit, price, escalating), "Stock is on a dip.");
        if (decision) return decision;
      }
      return canTrim && cost > limit ? reduce("Trimmed back toward the stock limit.") : null;
    }

    const rec = computeIosRecommendation(stock, {
      closes,
      etfProfitTargetPercent: options.etfProfitTargetPercent,
      stockProfitTargetPercent: options.stockProfitTargetPercent,
      skipWashSaleCheck: true,
      relaxScoreRequirement: true,
      useAISentiment: false,
      useRSIGating: rsi,
      ...LAB_RSI_GATE,
      useTraderMode: true,
      escalatingEntry: args.escalatingEntry,
      availableCash: args.limitToCash ? cash : undefined,
      sellOnlyLongTermQualified: false,
    });
    if (rec.action === "SELL" && held > 0) return { action: "SELL", shares: held, comment: rec.comments };
    if (rec.action === "REDUCE" && held > 0) {
      const shares = trim();
      return shares > 0 ? { action: "REDUCE", shares, comment: rec.comments } : null;
    }
    if (rec.action !== "BUY" && rec.action !== "ADD") return null;
    const target = selectedAnalystTarget(stock).value;
    if (target != null && target > 0 && ((target - price) / price) * 100 < 25) return null;
    return buy(scaledEntryShares(trade, prior, cost, limit, price, escalating), rec.comments);
  }

  const label = id === "indexHold" ? `${strategy.name} (${indexSymbol})` : strategy.name;
  const rsiLine = rsi ? "Lab RSI gate on" : "Lab RSI gate off";
  const considered: Record<LabStrategyId, string[]> = {
    indexHold: [`${indexSymbol} 200-day average`, rsiLine, "The app's recommended limits"],
    trader: ["Trader mode", "ETF/Stock profit target settings", rsiLine, "Each stock's moving average and rebuy settings", "The app's recommended limits and its own trade sizes"],
    stockHold: [rsiLine, "Each stock's moving average and rebuy settings", "The app's recommended limits and trim sizes"],
    etfHold: [rsiLine, "Each ETF's moving average and rebuy settings", "The app's recommended limits"],
  };
  const notConsidered: Record<LabStrategyId, string[]> = {
    indexHold: ["Reduces and sells", "Each stock's moving average and score", "Analyst targets", "AI Sentiment (latest news digest)"],
    trader: ["AI Sentiment (latest news digest)", "Sell-only long-term-qualified toggle", "Wash-sale rule", "Score/no-auto-buy gating"],
    stockHold: ["Full sells and targets", "AI Sentiment (latest news digest)", "Sell-only long-term-qualified toggle", "Wash-sale rule"],
    etfHold: ["Reduces and sells", "Profit targets", "AI Sentiment (latest news digest)"],
  };

  return { id, label, decide, considered: [`Strategy: ${label}`, ...considered[id]], notConsidered: notConsidered[id] };
}
