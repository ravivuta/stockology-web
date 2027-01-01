/** Display order for open recommendations.
 * SELL and REDUCE come first. BUY and ADD follow.
 * ETFs count as high scored: first among buys and adds, last among sells and reduces.
 * Among ETFs, sort by symbol. A non-ETF with a missing score sorts after scored rows
 * in the same action group. Other ties break by symbol.
 */

export type RecommendationSortRow = {
  symbol: string;
  score?: number;
  isETF?: boolean;
  recommendation?: { action?: string } | null;
};

function actionGroup(stock: RecommendationSortRow): number {
  const action = (stock.recommendation?.action ?? "").trim().toUpperCase();
  if (action === "SELL" || action === "REDUCE") return 0;
  if (action === "BUY" || action === "ADD") return 1;
  return 2;
}

function scoredValue(score: number | undefined): number | null {
  return score != null && Number.isFinite(score) ? score : null;
}

function isEtf(stock: RecommendationSortRow): boolean {
  return stock.isETF === true;
}

/** 0 = ETF, 1 = scored non-ETF, 2 = non-ETF with no score. */
function buyRank(stock: RecommendationSortRow): number {
  if (isEtf(stock)) return 0;
  return scoredValue(stock.score) == null ? 2 : 1;
}

/** 0 = scored non-ETF, 1 = ETF, 2 = non-ETF with no score. */
function sellRank(stock: RecommendationSortRow): number {
  if (isEtf(stock)) return 1;
  return scoredValue(stock.score) == null ? 2 : 0;
}

function scoreCompare(a: RecommendationSortRow, b: RecommendationSortRow, higherFirst: boolean): number {
  const left = scoredValue(a.score) ?? 0;
  const right = scoredValue(b.score) ?? 0;
  if (left !== right) return higherFirst ? right - left : left - right;
  return a.symbol.localeCompare(b.symbol);
}

function buyCompare(a: RecommendationSortRow, b: RecommendationSortRow): number {
  const rank = buyRank(a) - buyRank(b);
  if (rank !== 0) return rank;
  if (buyRank(a) === 1) return scoreCompare(a, b, true);
  return a.symbol.localeCompare(b.symbol);
}

function sellCompare(a: RecommendationSortRow, b: RecommendationSortRow): number {
  const rank = sellRank(a) - sellRank(b);
  if (rank !== 0) return rank;
  if (sellRank(a) === 0) return scoreCompare(a, b, false);
  return a.symbol.localeCompare(b.symbol);
}

export function compareRecommendationOrder(a: RecommendationSortRow, b: RecommendationSortRow): number {
  const leftGroup = actionGroup(a);
  const rightGroup = actionGroup(b);
  if (leftGroup !== rightGroup) return leftGroup - rightGroup;
  if (leftGroup === 0) return sellCompare(a, b);
  if (leftGroup === 1) return buyCompare(a, b);
  return a.symbol.localeCompare(b.symbol);
}
