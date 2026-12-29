import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  calculateTradingLimits,
  computeIosRecommendation,
  computeRiskReturnScore,
  estimateReduceQty,
  formatRebuyDrop,
  scaledEntryShares,
  selectedAnalystTarget,
  type IosStockInput,
} from "@/lib/ios-recommendation";
import { resolveHistoryClose, sanitizeProvidedHistory } from "@/lib/historical-price-server";
import { postgrestEqValue } from "@/lib/postgrest-symbol";

type HistoryRow = {
  date: string;
  close: number | null;
  adjusted_close?: number | null;
};

type TradeRecord = {
  date: string;
  action: string;
  price: number;
  profit: number | null;
  sharesAfter: number;
};

type SellTargetReference =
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

function clampNumber(value: unknown, fallback: number, min: number, max: number) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function jsonError(message: string, status = 400) {
  return NextResponse.json({ ok: false, error: message }, { status });
}

function resolveSellTargetReference(args: {
  analystTarget?: number;
  manualTarget?: number;
  isETF: boolean;
  etfProfitTargetPercent: number;
  stockProfitTargetPercent: number;
}): SellTargetReference {
  const analystTarget = args.analystTarget != null && args.analystTarget > 0 ? args.analystTarget : undefined;
  const manualTarget = args.manualTarget != null && args.manualTarget > 0 ? args.manualTarget : undefined;

  if (analystTarget != null) {
    return {
      source: "Analyst Target",
      value: analystTarget,
      summary: `$${analystTarget.toFixed(2)}`,
    };
  }

  if (manualTarget != null) {
    return {
      source: "Manual Target",
      value: manualTarget,
      summary: `$${manualTarget.toFixed(2)}`,
    };
  }

  const percent = args.isETF ? args.etfProfitTargetPercent : args.stockProfitTargetPercent;
  return {
    source: "Profit Target",
    percent,
    summary: `${percent.toFixed(0)}% gain (your setting)`,
  };
}

/** The RSI settings the live recommendations use. */
const RSI_GATE = {
  rsiPeriod: 14,
  rsiOversoldThreshold: 30,
  rsiOverboughtThreshold: 70,
  rsiHysteresisPoints: 5,
  rsiMinRisingDays: 2,
};
/** Enough history for the RSI average to settle, as it does in the live recommendations. */
const RSI_HISTORY_DAYS = 252;

function optionalNumber(value: unknown): number | undefined {
  if (value == null || value === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

export async function POST(request: NextRequest) {
  let payload: Record<string, unknown>;
  try {
    payload = await request.json();
  } catch {
    return jsonError("Invalid JSON body");
  }

  const symbol = String(payload.symbol ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9.^-]{1,10}$/.test(symbol)) {
    return jsonError("Provide a valid ticker symbol");
  }

  const years = Math.trunc(clampNumber(payload.years ?? 1, 1, 1, 5));
  // The max investment is the stock limit.
  const capital = clampNumber(payload.capital ?? 10000, 10000, 1, 10_000_000);
  const shortSMA = Math.trunc(clampNumber(payload.shortSMA ?? 50, 50, 2, 500));
  const dynamicFactor = clampNumber(payload.dynamicFactor ?? 20, 20, 0, 100);
  const etfProfitTargetPercent = clampNumber(payload.etfProfitTargetPercent ?? 50, 50, 0, 500);
  const stockProfitTargetPercent = clampNumber(payload.stockProfitTargetPercent ?? 50, 50, 0, 500);
  const rsiGate = RSI_GATE;
  const useRSIGating = payload.useRSIGating == null ? true : Boolean(payload.useRSIGating);
  const useTraderMode = payload.useTraderMode === true;
  const manualTarget = payload.targetPrice != null ? Number(payload.targetPrice) : undefined;

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseKey) {
    return jsonError("Supabase configuration is missing", 500);
  }

  const supabase = createClient(supabaseUrl, supabaseKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const historyDays = years * 252 + shortSMA + 80;
  const providedHistory = sanitizeProvidedHistory(payload.history);
  const [{ data: historyData, error: historyError }, { data: tickerRow }, { data: sentimentRow }] = await Promise.all([
    providedHistory.length > shortSMA
      ? Promise.resolve({ data: providedHistory, error: null })
      : supabase.rpc("get_historical_prices", { p_symbol: symbol, p_days: historyDays }),
    supabase
      .from("ticker_data")
      .select("symbol, analyst_average, market_cap, peg_ratio, analyst_target, analyst_target_low, analyst_target_median, analyst_target_high, analyst_target_mean, company_name, is_etf, beta, trailing_pe, return_on_equity, profit_margin, debt_to_equity, moat_score, dividend_yield, payout_ratio")
      .filter("symbol", "eq", postgrestEqValue(symbol))
      .maybeSingle(),
    supabase
      .from("ai_sentiment_scores")
      .select("symbol, sentiment_score")
      .filter("symbol", "eq", postgrestEqValue(symbol))
      .maybeSingle(),
  ]);

  if (historyError) {
    return jsonError(historyError.message, 500);
  }

  const history = ((historyData ?? []) as HistoryRow[])
    .map((row) => ({
      date: String(row.date).slice(0, 10),
      close: resolveHistoryClose(row),
    }))
    .filter((row) => row.date && Number.isFinite(row.close) && row.close > 0)
    .sort((a, b) => a.date.localeCompare(b.date));

  if (history.length <= shortSMA) {
    return jsonError(`Insufficient historical data for ${symbol}. Need more than ${shortSMA} daily closes.`);
  }

  const analystTarget =
    payload.analystTarget != null ? Number(payload.analystTarget) : tickerRow?.analyst_target != null ? Number(tickerRow.analyst_target) : undefined;
  const analystTargetLow =
    payload.analystTargetLow != null ? Number(payload.analystTargetLow) : tickerRow?.analyst_target_low != null ? Number(tickerRow.analyst_target_low) : undefined;
  const analystTargetMedian =
    payload.analystTargetMedian != null ? Number(payload.analystTargetMedian) : tickerRow?.analyst_target_median != null ? Number(tickerRow.analyst_target_median) : undefined;
  const analystTargetHigh =
    payload.analystTargetHigh != null ? Number(payload.analystTargetHigh) : tickerRow?.analyst_target_high != null ? Number(tickerRow.analyst_target_high) : undefined;
  const analystTargetMean =
    payload.analystTargetMean != null ? Number(payload.analystTargetMean) : tickerRow?.analyst_target_mean != null ? Number(tickerRow.analyst_target_mean) : undefined;
  const analystAvg =
    typeof payload.analystAvg === "string"
      ? payload.analystAvg
      : tickerRow?.analyst_average != null
        ? String(tickerRow.analyst_average)
        : undefined;
  const marketCap =
    payload.marketCap != null ? Number(payload.marketCap) : tickerRow?.market_cap != null ? Number(tickerRow.market_cap) : undefined;
  const peg =
    payload.peg != null ? Number(payload.peg) : tickerRow?.peg_ratio != null ? Number(tickerRow.peg_ratio) : undefined;
  const isETF =
    payload.isETF != null ? Boolean(payload.isETF) : tickerRow?.is_etf != null ? Boolean(tickerRow.is_etf) : false;
  const beta = optionalNumber(payload.beta) ?? optionalNumber(tickerRow?.beta);
  const stockLimit = capital;
  // Keep the strategy's own per-trade share of the stock limit for this kind of stock.
  const recommended = calculateTradingLimits(capital, isETF, null, 10, marketCap, beta);
  const transactionLimit = stockLimit * (recommended.transactionLimit / recommended.stockLimit);
  const escalatingEntry = payload.escalatingEntry === true || isETF;
  const fundamentals = {
    beta,
    trailingPE: optionalNumber(payload.trailingPE) ?? optionalNumber(tickerRow?.trailing_pe),
    returnOnEquity: optionalNumber(payload.returnOnEquity) ?? optionalNumber(tickerRow?.return_on_equity),
    profitMargin: optionalNumber(payload.profitMargin) ?? optionalNumber(tickerRow?.profit_margin),
    debtToEquity: optionalNumber(payload.debtToEquity) ?? optionalNumber(tickerRow?.debt_to_equity),
    moatScore: optionalNumber(payload.moatScore) ?? optionalNumber(tickerRow?.moat_score),
    dividendYield: optionalNumber(payload.dividendYield) ?? optionalNumber(tickerRow?.dividend_yield),
    payoutRatio: optionalNumber(payload.payoutRatio) ?? optionalNumber(tickerRow?.payout_ratio),
  };
  const rebuyDrop = formatRebuyDrop({ beta, isETF }, dynamicFactor);
  const aiSentimentScore =
    sentimentRow?.sentiment_score != null ? Number(sentimentRow.sentiment_score) : undefined;
  const sellTargetReference = resolveSellTargetReference({
    analystTarget,
    manualTarget,
    isETF,
    etfProfitTargetPercent,
    stockProfitTargetPercent,
  });

  // Cash may go below zero: the engine can add up to twice the stock limit.
  let cash = capital;
  let shares = 0;
  let positionAvg: number | null = null;
  let wins = 0;
  let totalTrades = 0;
  let buySignals = 0;
  let sellSignals = 0;
  let maxValue = cash;
  let maxDrawdown = 0;
  const returns: number[] = [];
  const trades: TradeRecord[] = [];
  const closes = history.map((row) => row.close);
  const lookback = Math.max(shortSMA, RSI_HISTORY_DAYS);

  for (let index = shortSMA; index < history.length; index += 1) {
    const current = history[index];
    if (!current) continue;
    const price = current.close;
    // Ending on this day's close keeps the RSI reading the same whatever time the replay runs.
    const recentCloses = closes.slice(Math.max(0, index + 1 - lookback), index + 1);
    const averageCost: number = positionAvg ?? 0;
    const stock: IosStockInput = {
      symbol,
      quantity: shares,
      averageCost,
      lastPrice: price,
      shortSMA,
      dynamicFactor,
      stockLimit,
      transactionLimit,
      isETF,
      analystTarget,
      analystTargetLow,
      analystTargetMedian,
      analystTargetHigh,
      analystTargetMean,
      analystAvg,
      marketCap,
      peg,
      ...fundamentals,
      aiSentimentScore,
      enableRSIReversalGate: useRSIGating,
      ...rsiGate,
    };
    stock.score = stock.isETF ? undefined : computeRiskReturnScore(stock);

    const rec = computeIosRecommendation(stock, {
      closes: recentCloses,
      etfProfitTargetPercent,
      stockProfitTargetPercent,
      skipWashSaleCheck: true,
      relaxScoreRequirement: true,
      useAISentiment: false,
      useRSIGating,
      ...rsiGate,
      useTraderMode,
      escalatingEntry,
      sellOnlyLongTermQualified: false,
    });

    const selectedTargetForUpside = selectedAnalystTarget(stock).value;
    const hasEnoughUpside =
      selectedTargetForUpside != null && selectedTargetForUpside > 0 && price > 0
        ? ((selectedTargetForUpside - price) / price) * 100 >= 25
        : true;
    const costBasis: number = shares * averageCost;

    if ((rec.action === "BUY" || rec.action === "ADD") && hasEnoughUpside) {
      const priorPurchases = transactionLimit > 0 && shares > 0 ? Math.round(costBasis / transactionLimit) : 0;
      const sharesToBuy = scaledEntryShares(transactionLimit, priorPurchases, costBasis, stockLimit, price, escalatingEntry);
      if (sharesToBuy > 0) {
        shares += sharesToBuy;
        positionAvg = (costBasis + sharesToBuy * price) / shares;
        cash -= sharesToBuy * price;
        buySignals += 1;
        trades.push({ date: current.date, action: rec.action, price, profit: null, sharesAfter: shares });
      }
    } else if (rec.action === "SELL" && positionAvg != null && shares > 0) {
      const profit = (price - positionAvg) * shares;
      cash += shares * price;
      sellSignals += 1;
      totalTrades += 1;
      if (profit > 0) wins += 1;
      trades.push({ date: current.date, action: rec.action, price, profit, sharesAfter: 0 });
      returns.push(((price - positionAvg) / positionAvg) * 100);
      shares = 0;
      positionAvg = null;
    } else if (rec.action === "REDUCE" && positionAvg != null && shares > 0) {
      const unrealizedGain = (price - positionAvg) * shares;
      const sharesToReduce = Math.min(shares, estimateReduceQty(price, costBasis, stockLimit, transactionLimit, unrealizedGain));
      if (sharesToReduce > 0) {
        const profit = (price - positionAvg) * sharesToReduce;
        cash += sharesToReduce * price;
        shares -= sharesToReduce;
        if (shares <= 0) positionAvg = null;
        trades.push({ date: current.date, action: rec.action, price, profit, sharesAfter: shares });
      }
    }

    const value = cash + shares * price;
    if (value > maxValue) maxValue = value;
    maxDrawdown = Math.max(maxDrawdown, ((maxValue - value) / Math.max(maxValue, 0.0001)) * 100);
  }

  const finalClose = history.at(-1)?.close ?? 0;

  const startPrice = history[0]?.close ?? 0;
  const endingValue = cash + (finalClose > 0 ? shares * finalClose : 0);
  const totalReturn = capital > 0 ? ((endingValue - capital) / capital) * 100 : 0;
  const winRate = totalTrades > 0 ? (wins / totalTrades) * 100 : 0;
  const avgProfitPerTrade =
    totalTrades > 0
      ? trades.filter((trade) => trade.profit != null).reduce((sum, trade) => sum + (trade.profit ?? 0), 0) / totalTrades
      : 0;
  const meanReturn = returns.length > 0 ? returns.reduce((a, b) => a + b, 0) / returns.length : 0;
  const variance =
    returns.length > 1
      ? returns.reduce((sum, value) => sum + (value - meanReturn) ** 2, 0) / (returns.length - 1)
      : 0;
  const stdDev = Math.sqrt(variance);
  const sharpeRatio = stdDev > 0 ? meanReturn / stdDev : 0;

  return NextResponse.json({
    ok: true,
    symbol,
    years,
    strategy: {
      shortSMA,
      dynamicFactor,
      stockLimit,
      transactionLimit,
      useRSIGating,
      etfProfitTargetPercent,
      stockProfitTargetPercent,
      analystTarget: analystTarget ?? null,
      isETF,
    },
    criteriaUsed: {
      shortSMA,
      dynamicFactor,
      rebuyDrop,
      stockLimit,
      transactionLimit,
      sellTargetReference,
      impactingSettings: [
        `Buy@Moving Avg: ${shortSMA} days`,
        `Rebuy drop: ${rebuyDrop}`,
        `Stock limit: $${stockLimit.toFixed(2)}`,
        `Transaction limit: $${transactionLimit.toFixed(2)}`,
        `Lab RSI gate: ${
          useRSIGating
            ? `on (${rsiGate.rsiPeriod}-day, oversold ${rsiGate.rsiOversoldThreshold}, overbought ${rsiGate.rsiOverboughtThreshold}, hysteresis ${rsiGate.rsiHysteresisPoints}, rising days ${rsiGate.rsiMinRisingDays})`
            : "off"
        }`,
        `Mode: ${useTraderMode ? "trader" : "investor"}`,
        isETF
          ? `ETF profit target setting: ${etfProfitTargetPercent.toFixed(0)}%`
          : `Stock profit target setting: ${stockProfitTargetPercent.toFixed(0)}%`,
        `Sell target source: ${sellTargetReference.source}`,
      ],
      considered: [
        "ETF/Stock profit target settings",
        useRSIGating
          ? `Lab RSI gate (${rsiGate.rsiPeriod}-day, oversold ${rsiGate.rsiOversoldThreshold}, overbought ${rsiGate.rsiOverboughtThreshold})`
          : "Lab RSI gate off",
        "Stock-level strategy parameters (SMA, dynamic factor)",
        "The app's own buy, add and trim sizes, with the per-trade share it recommends for this kind of stock",
      ],
      notConsidered: [
        "AI Sentiment (latest news digest)",
        "Sell-only long-term-qualified toggle",
        "Wash-sale rule",
        "Score/no-auto-buy gating",
      ],
    },
    result: {
      periodDescription: `${years} year${years > 1 ? "s" : ""}`,
      totalTrades,
      buySignals,
      sellSignals,
      startPrice,
      endPrice: finalClose,
      totalReturn,
      winRate,
      avgProfitPerTrade,
      maxDrawdown,
      sharpeRatio,
      trades,
    },
  });
}
