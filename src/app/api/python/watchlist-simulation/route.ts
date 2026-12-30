import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { computeRiskReturnScore, recommendedWatchlistSize, symbolsForSimulation, type IosStockInput } from "@/lib/ios-recommendation";
import { createLabStrategy, LAB_RSI_HISTORY_DAYS } from "@/lib/lab-strategy-engine";
import { resolveHistoryClose, sanitizeProvidedHistoryMap } from "@/lib/historical-price-server";
import { monthlyReleasesByDate } from "@/lib/lab-monthly-funding";
import { labHistoryDays, labReplayStartIndex } from "@/lib/lab-replay-window";
import { postgrestInList } from "@/lib/postgrest-symbol";
import type { StockHolding } from "@/store/portfolioStore";

type HistoryRow = {
  date: string;
  close: number | null;
  adjusted_close?: number | null;
};

type SimPosition = {
  shares: number;
  avgCost: number;
  totalInvested: number;
};

type TradeRecord = {
  date: string;
  action: string;
  price: number;
  profit: number | null;
  totalQty?: number;
  avgPrice?: number;
  recommendationComment?: string;
};

type SimStock = StockHolding & {
  score: number | undefined;
  isVisibleInRisk: boolean;
  isInRecommendedWatchlist: boolean;
};

function clampNumber(value: unknown, fallback: number, min: number, max: number) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function jsonError(message: string, status = 400) {
  return NextResponse.json({ ok: false, error: message }, { status });
}

function sanitizeHistory(rows: HistoryRow[] | null | undefined) {
  return (rows ?? [])
    .map((row) => ({
      date: String(row.date).slice(0, 10),
      close: resolveHistoryClose(row),
    }))
    .filter((row) => row.date && Number.isFinite(row.close) && row.close > 0)
    .sort((a, b) => a.date.localeCompare(b.date));
}

function toIosStockInput(stock: StockHolding): IosStockInput {
  return {
    symbol: stock.symbol,
    quantity: stock.quantity,
    averageCost: stock.averageCost,
    lastPrice: stock.lastPrice ?? undefined,
    shortSMA: stock.shortSMA,
    dynamicFactor: stock.dynamicFactor,
    stockLimit: stock.stockLimit,
    transactionLimit: stock.transactionLimit,
    isETF: stock.isETF,
    analystTarget: stock.analystTarget ?? undefined,
    analystTargetLow: stock.analystTargetLow ?? undefined,
    analystTargetMedian: stock.analystTargetMedian ?? undefined,
    analystTargetHigh: stock.analystTargetHigh ?? undefined,
    analystTargetMean: stock.analystTargetMean ?? undefined,
    beta: stock.beta ?? undefined,
    moatScore: stock.moatScore ?? undefined,
    analystAvg: stock.analystAvg ?? undefined,
    marketCap: stock.marketCap ?? undefined,
    peg: stock.peg ?? undefined,
    trailingPE: stock.trailingPE ?? undefined,
    returnOnEquity: stock.returnOnEquity ?? undefined,
    profitMargin: stock.profitMargin ?? undefined,
    debtToEquity: stock.debtToEquity ?? undefined,
    dividendYield: stock.dividendYield ?? undefined,
    payoutRatio: stock.payoutRatio ?? undefined,
    score: stock.score ?? undefined,
    aiSentimentScore: stock.aiSentimentScore ?? undefined,
    aiSentimentLastUpdated: stock.aiSentimentLastUpdated ?? undefined,
    isShortlisted: stock.isShortlisted,
    isInWatchlistSize: stock.isInWatchlistSize,
    suppressTradeActions: stock.suppressTradeActions,
    excludeFromShortlist: stock.excludeFromShortlist,
    includeInShortlist: stock.includeInShortlist,
    sector: stock.sector ?? null,
    enableRSIReversalGate: stock.enableRSIReversalGate,
    rsiPeriod: stock.rsiPeriod,
    rsiOversoldThreshold: stock.rsiOversoldThreshold,
    rsiOverboughtThreshold: stock.rsiOverboughtThreshold,
    rsiHysteresisPoints: stock.rsiHysteresisPoints,
    rsiMinRisingDays: stock.rsiMinRisingDays,
  };
}

function buildUniverse(
  stocks: StockHolding[],
  settings: {
    portfolioSize: number;
    riskAppetite: "Low" | "Medium" | "High";
    enableRiskFilter: boolean;
    limitWatchlistSize: boolean;
  },
  shortlistOnly: boolean
) {
  const idealWatchlistSize = recommendedWatchlistSize(settings.portfolioSize);
  const prepared = stocks
    .filter((stock) => stock.symbol !== "$CASH")
    .map((stock) => {
      const score = stock.isETF === true ? undefined : (stock.score ?? computeRiskReturnScore(toIosStockInput(stock)));
      return { ...stock, score };
    });
  const inputs = prepared.map((stock) => ({ ...toIosStockInput(stock), score: stock.score }));
  // Same scope as iOS getStocksForSimulation. Holdings outside the rank/risk
  // gates are not added back in. ETFs stay included and do not use a top-N slot.
  // The client already chose the shortlist, pins included, so it is taken as sent.
  const allowed = shortlistOnly ? new Set(inputs.map((stock) => stock.symbol)) : symbolsForSimulation(inputs, settings);

  const universe: SimStock[] = prepared
    .filter((stock) => (shortlistOnly || stock.excludeFromShortlist !== true) && allowed.has(stock.symbol))
    .map((stock) => ({
      ...stock,
      isVisibleInRisk: !settings.enableRiskFilter || stock.isETF === true || allowed.has(stock.symbol),
      isInRecommendedWatchlist: allowed.has(stock.symbol),
    }));

  return { idealWatchlistSize, universe };
}

export async function POST(request: NextRequest) {
  let payload: Record<string, unknown>;
  try {
    payload = await request.json();
  } catch {
    return jsonError("Invalid JSON body");
  }

  const rawStocks = Array.isArray(payload.stocks) ? (payload.stocks as StockHolding[]) : [];
  const cleanedStocks = rawStocks
    .map((stock) => ({
      ...stock,
      symbol: String(stock?.symbol ?? "").trim().toUpperCase(),
    }))
    .filter((stock) => /^[A-Z0-9.^-]{1,10}$/.test(stock.symbol));

  if (cleanedStocks.length === 0) {
    return jsonError("Provide at least one tracked stock");
  }

  const years = Math.trunc(clampNumber(payload.years ?? 1, 1, 1, 5));
  const portfolioSize = clampNumber(payload.portfolioSize ?? 10000, 10000, 1, 10_000_000);
  const riskAppetite = (["Low", "Medium", "High"].includes(String(payload.riskAppetite))
    ? String(payload.riskAppetite)
    : "Medium") as "Low" | "Medium" | "High";
  const enableRiskFilter = payload.enableRiskFilter == null ? true : Boolean(payload.enableRiskFilter);
  const limitWatchlistSize = payload.limitWatchlistSize == null ? true : Boolean(payload.limitWatchlistSize);
  const trackedCount = clampNumber(payload.trackedCount, 0, 0, 100_000);
  const etfProfitTargetPercent = clampNumber(payload.etfProfitTargetPercent ?? 50, 50, 0, 500);
  const stockProfitTargetPercent = clampNumber(payload.stockProfitTargetPercent ?? 50, 50, 0, 500);
  const useRSIGating = payload.useRSIGating == null ? true : Boolean(payload.useRSIGating);
  const monthlyFunding = payload.monthlyFunding == null ? true : Boolean(payload.monthlyFunding);
  const shortlistOnly = payload.shortlistOnly === true;

  const { idealWatchlistSize, universe } = buildUniverse(cleanedStocks, {
    portfolioSize,
    riskAppetite,
    enableRiskFilter,
    limitWatchlistSize,
  }, shortlistOnly);

  if (universe.length === 0) {
    return jsonError("No stocks remain after risk and watchlist-size filtering");
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseKey) {
    return jsonError("Supabase configuration is missing", 500);
  }

  const supabase = createClient(supabaseUrl, supabaseKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const maxSMA = Math.max(...universe.map((stock) => Math.max(2, Math.trunc(stock.shortSMA || 50))), 50);
  const historyDays = labHistoryDays(years, maxSMA);
  const symbols = universe.map((stock) => stock.symbol);
  const providedHistories = sanitizeProvidedHistoryMap(payload.histories);
  const symbolsNeedingFetch = symbols.filter((symbol) => {
    const stock = universe.find((candidate) => candidate.symbol === symbol);
    const provided = providedHistories[symbol];
    return !stock || !provided || provided.length <= Math.max(2, Math.trunc(stock.shortSMA || 50));
  });

  const labSession = payload.labSession === true;
  const [historyResults, { data: tickerRows, error: tickerError }] = await Promise.all([
    Promise.all(
      symbolsNeedingFetch.map(async (symbol) => {
        const { data, error } = await supabase.rpc("get_historical_prices", {
          p_symbol: symbol,
          p_days: historyDays,
        });
        return { symbol, data: data as HistoryRow[] | null, error };
      })
    ),
    labSession
      ? Promise.resolve({ data: [], error: null })
      : supabase
          .from("ticker_data")
          .select("symbol, analyst_average, market_cap, peg_ratio, analyst_target, analyst_target_low, analyst_target_median, analyst_target_high, analyst_target_mean, beta, moat_score, company_name, is_etf")
          .filter("symbol", "in", postgrestInList(symbols)),
  ]);

  if (tickerError) {
    return jsonError(tickerError.message, 500);
  }

  const tickerMap = new Map(
    (tickerRows ?? []).map((row) => [
      String(row.symbol).toUpperCase(),
      {
        analystAvg: row.analyst_average != null ? String(row.analyst_average) : undefined,
        marketCap: row.market_cap != null ? Number(row.market_cap) : undefined,
        peg: row.peg_ratio != null ? Number(row.peg_ratio) : undefined,
        analystTarget: row.analyst_target != null ? Number(row.analyst_target) : undefined,
        analystTargetLow: row.analyst_target_low != null ? Number(row.analyst_target_low) : undefined,
        analystTargetMedian: row.analyst_target_median != null ? Number(row.analyst_target_median) : undefined,
        analystTargetHigh: row.analyst_target_high != null ? Number(row.analyst_target_high) : undefined,
        analystTargetMean: row.analyst_target_mean != null ? Number(row.analyst_target_mean) : undefined,
        beta: row.beta != null ? Number(row.beta) : undefined,
        moatScore: row.moat_score != null ? Number(row.moat_score) : undefined,
        name: row.company_name != null ? String(row.company_name) : undefined,
        isETF: row.is_etf != null ? Boolean(row.is_etf) : undefined,
      },
    ])
  );

  const histories = new Map<string, { date: string; close: number }[]>();
  const insufficientSymbols: string[] = [];
  const unavailableSymbols: string[] = [];

  for (const stock of universe) {
    const provided = providedHistories[stock.symbol];
    if (!provided?.length) continue;
    if (provided.length <= Math.max(2, Math.trunc(stock.shortSMA || 50))) continue;
    histories.set(stock.symbol, provided);
  }

  for (const result of historyResults) {
    if (result.error) {
      unavailableSymbols.push(result.symbol);
      continue;
    }
    const history = sanitizeHistory(result.data);
    const stock = universe.find((candidate) => candidate.symbol === result.symbol);
    if (!stock || history.length <= Math.max(2, Math.trunc(stock.shortSMA || 50))) {
      insufficientSymbols.push(result.symbol);
      continue;
    }
    histories.set(result.symbol, history);
  }

  const validStocks = universe
    .map((stock) => {
      const ticker = tickerMap.get(stock.symbol);
      return {
        ...stock,
        name: stock.name || ticker?.name,
        analystAvg: stock.analystAvg ?? ticker?.analystAvg,
        marketCap: stock.marketCap ?? ticker?.marketCap,
        peg: stock.peg ?? ticker?.peg,
        analystTarget: stock.analystTarget ?? ticker?.analystTarget,
        analystTargetLow: stock.analystTargetLow ?? ticker?.analystTargetLow,
        analystTargetMedian: stock.analystTargetMedian ?? ticker?.analystTargetMedian,
        analystTargetHigh: stock.analystTargetHigh ?? ticker?.analystTargetHigh,
        analystTargetMean: stock.analystTargetMean ?? ticker?.analystTargetMean,
        beta: stock.beta ?? ticker?.beta,
        moatScore: stock.moatScore ?? ticker?.moatScore,
        shortSMA: Math.trunc(clampNumber(stock.shortSMA || 50, 50, 2, 500)),
        dynamicFactor: clampNumber(stock.dynamicFactor ?? 20, 20, 0, 100),
        stockLimit: clampNumber(stock.stockLimit, 0, 0, 10_000_000),
        transactionLimit: clampNumber(stock.transactionLimit, 0, 0, 10_000_000),
        isETF: stock.isETF ?? ticker?.isETF,
      };
    })
    .filter((stock) => histories.has(stock.symbol));

  if (validStocks.length === 0) {
    return jsonError("No stocks have sufficient historical data for watchlist simulation");
  }

  let cash = monthlyFunding ? 0 : portfolioSize;
  const initialCash = portfolioSize;
  let releasedOn = "";
  const positions = new Map<string, SimPosition>();
  const stockTrades = new Map<string, TradeRecord[]>();
  const stockWins = new Map<string, number>();
  const stockTotalTrades = new Map<string, number>();
  const peakInvested = new Map<string, number>();
  const historyLookup = new Map(validStocks.map((stock) => [stock.symbol, histories.get(stock.symbol) ?? []]));
  const closesBySymbol = new Map(validStocks.map((stock) => [stock.symbol, (historyLookup.get(stock.symbol) ?? []).map((row) => row.close)]));
  // Walk the calendar in order, so every stock draws on the shared cash on the same day.
  const timeline: { stock: (typeof validStocks)[number]; absIndex: number; date: string }[] = [];
  for (const stock of validStocks) {
    stockTrades.set(stock.symbol, []);
    stockWins.set(stock.symbol, 0);
    stockTotalTrades.set(stock.symbol, 0);
    peakInvested.set(stock.symbol, 0);
    const history = historyLookup.get(stock.symbol) ?? [];
    const startIndex = labReplayStartIndex(
      history.map((row) => row.date),
      years,
      stock.shortSMA,
    );
    for (let absIndex = startIndex; absIndex < history.length; absIndex += 1) {
      timeline.push({ stock, absIndex, date: history[absIndex].date });
    }
  }
  if (timeline.length === 0) {
    return jsonError("No stocks have sufficient historical data for the selected lookback");
  }
  timeline.sort((a, b) => a.date.localeCompare(b.date));
  const releases = monthlyFunding ? monthlyReleasesByDate(timeline.map((step) => step.date), portfolioSize, years) : null;

  let lab: Awaited<ReturnType<typeof createLabStrategy>>;
  try {
    lab = await createLabStrategy(supabase, payload, {
      startDate: timeline[0].date,
      historyDays,
      useRSIGating,
      etfProfitTargetPercent,
      stockProfitTargetPercent,
    });
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : String(error));
  }

  for (const { stock, absIndex, date } of timeline) {
    if (releases && date !== releasedOn) {
      releasedOn = date;
      cash += releases.get(date) ?? 0;
    }
    const closes = closesBySymbol.get(stock.symbol) ?? [];
    const price = closes[absIndex] ?? 0;
    if (price <= 0) continue;
    const recentCloses = closes.slice(Math.max(0, absIndex + 1 - Math.max(stock.shortSMA, LAB_RSI_HISTORY_DAYS)), absIndex + 1);
    const position = positions.get(stock.symbol);
    const heldShares = position?.shares ?? 0;
    const averageCost = position?.avgCost ?? 0;
    const heldCost = heldShares * averageCost;

    const input: IosStockInput = {
      ...toIosStockInput(stock),
      quantity: heldShares,
      averageCost,
      lastPrice: price,
    };
    const decision = lab.decide({
      stock: input,
      date,
      closes: recentCloses,
      escalatingEntry: true,
      cash,
      limitToCash: true,
    });
    if (!decision) continue;

    if (decision.action === "BUY" || decision.action === "ADD") {
      const investmentAmount = decision.shares * price;
      cash -= investmentAmount;
      const newShares = heldShares + decision.shares;
      const newInvested = heldCost + investmentAmount;
      const newAvgCost = newInvested / newShares;
      positions.set(stock.symbol, { shares: newShares, avgCost: newAvgCost, totalInvested: newInvested });
      peakInvested.set(stock.symbol, Math.max(peakInvested.get(stock.symbol) ?? 0, newInvested));
      stockTrades.get(stock.symbol)?.push({
        date,
        action: decision.action,
        price,
        profit: null,
        totalQty: newShares,
        avgPrice: newAvgCost,
        recommendationComment: decision.comment,
      });
    } else {
      const saleProceeds = decision.shares * price;
      const profit = saleProceeds - decision.shares * averageCost;
      cash += saleProceeds;
      const remainingShares = heldShares - decision.shares;
      if (remainingShares > 0) {
        positions.set(stock.symbol, { shares: remainingShares, avgCost: averageCost, totalInvested: remainingShares * averageCost });
      } else {
        positions.delete(stock.symbol);
      }
      stockTotalTrades.set(stock.symbol, (stockTotalTrades.get(stock.symbol) ?? 0) + 1);
      if (profit > 0) stockWins.set(stock.symbol, (stockWins.get(stock.symbol) ?? 0) + 1);
      stockTrades.get(stock.symbol)?.push({
        date,
        action: decision.action,
        price,
        profit,
        totalQty: remainingShares,
        avgPrice: remainingShares > 0 ? averageCost : 0,
        recommendationComment: decision.comment,
      });
    }
  }

  const totalInvested = validStocks.reduce((sum, stock) => sum + (peakInvested.get(stock.symbol) ?? 0), 0);
  let totalProfit = 0;
  let totalRealizedProfit = 0;
  let totalUnrealizedProfit = 0;

  const stockContributions = validStocks.map((stock) => {
    const position = positions.get(stock.symbol);
    const history = historyLookup.get(stock.symbol) ?? [];
    const finalPrice = history.at(-1)?.close ?? 0;
    const trades = stockTrades.get(stock.symbol) ?? [];
    const wins = stockWins.get(stock.symbol) ?? 0;
    const totalSellTrades = stockTotalTrades.get(stock.symbol) ?? 0;
    const currentValue = (position?.shares ?? 0) * finalPrice;
    const realizedProfit = trades.filter((trade) => trade.profit != null).reduce((sum, trade) => sum + (trade.profit ?? 0), 0);
    const unrealizedProfit = currentValue - (position?.totalInvested ?? 0);
    const stockProfit = realizedProfit + unrealizedProfit;
    const stockInvested = peakInvested.get(stock.symbol) ?? (position?.totalInvested ?? 0);
    const buySignals = trades.filter((trade) => trade.action === "BUY" || trade.action === "ADD").length;
    const sellSignals = trades.filter((trade) => trade.action === "SELL" || trade.action === "REDUCE").length;
    const tradeCount = totalSellTrades + buySignals;
    const winRate = totalSellTrades > 0 ? (wins / totalSellTrades) * 100 : 0;
    const profitPct = stockInvested > 0 ? (stockProfit / stockInvested) * 100 : 0;

    totalProfit += stockProfit;
    totalRealizedProfit += realizedProfit;
    totalUnrealizedProfit += unrealizedProfit;

    return {
      symbol: stock.symbol,
      investedAmount: stockInvested,
      currentValue,
      profit: stockProfit,
      profitPct,
      contributionPct: 0,
      unrealizedGainPct: stockInvested > 0 ? (unrealizedProfit / stockInvested) * 100 : 0,
      realizedGainPct: stockInvested > 0 ? (realizedProfit / stockInvested) * 100 : 0,
      trades: tradeCount,
      winRate,
      result: {
        periodDescription: `${years} year${years > 1 ? "s" : ""}`,
        totalTrades: totalSellTrades,
        buySignals,
        sellSignals,
        startPrice: history[0]?.close ?? 0,
        endPrice: finalPrice,
        totalReturn: profitPct,
        winRate,
        avgProfitPerTrade: totalSellTrades > 0 ? stockProfit / totalSellTrades : 0,
      },
      tradeLog: trades,
    };
  });

  const holdingsValue = validStocks.reduce((sum, stock) => {
    const position = positions.get(stock.symbol);
    const finalPrice = historyLookup.get(stock.symbol)?.at(-1)?.close ?? 0;
    return sum + (position?.shares ?? 0) * finalPrice;
  }, 0);
  const finalPortfolioValue = cash + holdingsValue;
  const portfolioReturn = initialCash > 0 ? ((finalPortfolioValue - initialCash) / initialCash) * 100 : 0;
  const avgWinRate =
    validStocks.length > 0
      ? validStocks.reduce((sum, stock) => {
          const sells = stockTotalTrades.get(stock.symbol) ?? 0;
          const wins = stockWins.get(stock.symbol) ?? 0;
          return sum + (sells > 0 ? (wins / sells) * 100 : 0);
        }, 0) / validStocks.length
      : 0;

  const stockContributionsWithPct = stockContributions.map((stock) => ({
    ...stock,
    contributionPct: totalProfit !== 0 ? (stock.profit / Math.abs(totalProfit)) * portfolioReturn : 0,
  }));

  return NextResponse.json({
    ok: true,
    mode: "watchlist",
    strategyLabel: lab.label,
    years,
    universe: {
      totalTracked: trackedCount > 0 ? trackedCount : cleanedStocks.length,
      totalSimulated: validStocks.length,
      idealWatchlistSize,
      riskAppetite,
      enableRiskFilter,
      limitWatchlistSize,
      simulatedSymbols: validStocks.map((stock) => stock.symbol),
      skippedSymbols: {
        insufficientHistory: insufficientSymbols,
        unavailableHistory: unavailableSymbols,
      },
      gating: {
        considered: [
          ...lab.considered,
          "Shared portfolio cash",
          typeof payload.groupLabel === "string" ? payload.groupLabel : "Your current shortlist, including pinned stocks and ETFs",
        ],
        bypassed: lab.notConsidered,
      },
    },
    result: {
      initialCash,
      finalCash: cash,
      finalPortfolioValue,
      totalInvested,
      totalReturn: portfolioReturn,
      unrealizedGainPct: initialCash > 0 ? (totalUnrealizedProfit / initialCash) * 100 : 0,
      realizedGainPct: initialCash > 0 ? (totalRealizedProfit / initialCash) * 100 : 0,
      totalTrades: stockContributionsWithPct.reduce((sum, stock) => sum + stock.trades, 0),
      avgWinRate,
      stockContributions: stockContributionsWithPct.sort((a, b) => b.profit - a.profit),
    },
  });
}
