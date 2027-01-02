import { computeRiskReturnScore, localCalendarDay } from "@/lib/ios-recommendation";
import type { StockHolding } from "@/store/portfolioStore";

const SCORE_INPUT_KEYS = [
  "moatScore",
  "analystAvg",
  "marketCap",
  "peg",
  "returnOnEquity",
  "profitMargin",
  "debtToEquity",
  "trailingPE",
  "dividendYield",
  "payoutRatio",
  "lastPrice",
  "analystTarget",
  "analystTargetLow",
  "analystTargetMedian",
  "analystTargetHigh",
  "analystTargetMean",
  "isETF",
] as const;

function finite(value: number | null | undefined): value is number {
  return value != null && Number.isFinite(value);
}

/** True when the local cache has at least one input the risk-return score can use. */
export function hasScoreInputs(stock: Pick<
  StockHolding,
  "isETF" | "moatScore" | "analystAvg" | "marketCap" | "returnOnEquity" | "debtToEquity" | "profitMargin" | "peg"
>): boolean {
  if (stock.isETF === true) return false;
  if (finite(stock.moatScore)) return true;
  if (typeof stock.analystAvg === "string" && stock.analystAvg.trim()) return true;
  if (finite(stock.marketCap) && stock.marketCap > 0) return true;
  if (finite(stock.returnOnEquity)) return true;
  if (finite(stock.debtToEquity)) return true;
  if (finite(stock.profitMargin)) return true;
  if (finite(stock.peg) && stock.peg > 0) return true;
  return false;
}

/**
 * A cached score is usable when it is a finite number and is not the empty-input 0
 * written after a snapshot apply stripped the fundamentals.
 */
export function localScorePresent(stock: Pick<StockHolding, "score" | "isETF" | "moatScore" | "analystAvg" | "marketCap" | "returnOnEquity" | "debtToEquity" | "profitMargin" | "peg">): boolean {
  if (stock.isETF === true) return false;
  if (!finite(stock.score)) return false;
  if (stock.score === 0 && !hasScoreInputs(stock)) return false;
  return true;
}

/** Non-ETF whose local cache cannot produce a score until fundamentals are reloaded. */
export function scoreNeedsFundamentals(stock: StockHolding): boolean {
  return stock.isETF !== true && !hasScoreInputs(stock);
}

/** Keep a present local score. Calculate only when that local value is missing and inputs exist. */
export function resolveHoldingScore(stock: StockHolding): number | undefined {
  if (stock.isETF === true) return undefined;
  if (localScorePresent(stock)) return stock.score;
  if (!hasScoreInputs(stock)) return undefined;
  return computeRiskReturnScore(stock);
}

export function patchTouchesScoreInputs(patch: Partial<StockHolding>): boolean {
  return SCORE_INPUT_KEYS.some((key) => Object.prototype.hasOwnProperty.call(patch, key));
}

/** Keep local market fields the snapshot does not store, including a present local score. */
export function keepLocalScoreCache(local: StockHolding, incoming: StockHolding): StockHolding {
  const next: StockHolding = { ...incoming };
  next.supplementalDataFetchedOn = local.supplementalDataFetchedOn;
  if ((next.lastPrice ?? 0) <= 0 && (local.lastPrice ?? 0) > 0) {
    next.lastPrice = local.lastPrice;
    next.dailyChangePercent = local.dailyChangePercent;
  } else if ((next.lastPrice ?? 0) > 0 && next.dailyChangePercent == null) {
    next.dailyChangePercent = 0;
  }
  if (next.analystTarget == null && local.analystTarget != null) next.analystTarget = local.analystTarget;
  if (next.analystTargetLow == null && local.analystTargetLow != null) next.analystTargetLow = local.analystTargetLow;
  if (next.analystTargetMedian == null && local.analystTargetMedian != null) next.analystTargetMedian = local.analystTargetMedian;
  if (next.analystTargetHigh == null && local.analystTargetHigh != null) next.analystTargetHigh = local.analystTargetHigh;
  if (next.analystTargetMean == null && local.analystTargetMean != null) next.analystTargetMean = local.analystTargetMean;
  if (next.analystAvg == null && local.analystAvg != null) next.analystAvg = local.analystAvg;
  if (next.marketCap == null && local.marketCap != null) next.marketCap = local.marketCap;
  if (next.peg == null && local.peg != null) next.peg = local.peg;
  if (next.beta == null && local.beta != null) next.beta = local.beta;
  if (next.returnOnEquity == null && local.returnOnEquity != null) next.returnOnEquity = local.returnOnEquity;
  if (next.profitMargin == null && local.profitMargin != null) next.profitMargin = local.profitMargin;
  if (next.moatScore == null && local.moatScore != null) next.moatScore = local.moatScore;
  if (next.trailingPE == null && local.trailingPE != null) next.trailingPE = local.trailingPE;
  if (next.debtToEquity == null && local.debtToEquity != null) next.debtToEquity = local.debtToEquity;
  if (next.dividendYield == null && local.dividendYield != null) next.dividendYield = local.dividendYield;
  if (next.payoutRatio == null && local.payoutRatio != null) next.payoutRatio = local.payoutRatio;
  if (next.aiSentimentScore == null && local.aiSentimentScore != null) {
    next.aiSentimentScore = local.aiSentimentScore;
    next.aiSentimentLastUpdated = local.aiSentimentLastUpdated;
  }
  if (!next.name && local.name) next.name = local.name;
  if (next.isETF == null && local.isETF != null) next.isETF = local.isETF;
  if ((next.sector == null || next.sector === "") && local.sector) next.sector = local.sector;
  const today = localCalendarDay();
  if (
    local.movingAvgComputedOn === today &&
    local.movingAvgPeriod === (local.shortSMA ?? 50) &&
    (local.movingAvg ?? 0) > 0 &&
    (local.shortSMA ?? 50) === (incoming.shortSMA ?? 50)
  ) {
    next.movingAvg = local.movingAvg;
    next.movingAvgComputedOn = local.movingAvgComputedOn;
    next.movingAvgPeriod = local.movingAvgPeriod;
  }
  if (localScorePresent(local)) next.score = local.score;
  else if (!localScorePresent(next)) next.score = undefined;
  return next;
}

export function mergeLocalScoreCache(
  incoming: StockHolding[],
  localStocks: StockHolding[]
): StockHolding[] {
  const localBySymbol = new Map(localStocks.map((stock) => [stock.symbol.trim().toUpperCase(), stock]));
  return incoming.map((stock) => {
    const local = localBySymbol.get(stock.symbol.trim().toUpperCase());
    return local ? keepLocalScoreCache(local, stock) : stock;
  });
}
