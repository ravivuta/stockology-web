/** Display order for open recommendations.
 * SELL and REDUCE come first, lowest score at the top.
 * BUY and ADD follow, highest score first.
 * A missing score sorts after scored rows in the same action group. Ties break by symbol.
 */

export type RecommendationSortRow = {
  symbol: string;
  score?: number;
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

function scoreCompare(a: RecommendationSortRow, b: RecommendationSortRow, higherFirst: boolean): number {
  const left = scoredValue(a.score);
  const right = scoredValue(b.score);
  if (left != null && right != null) {
    if (left !== right) return higherFirst ? right - left : left - right;
    return a.symbol.localeCompare(b.symbol);
  }
  if (left != null) return -1;
  if (right != null) return 1;
  return a.symbol.localeCompare(b.symbol);
}

export function compareRecommendationOrder(a: RecommendationSortRow, b: RecommendationSortRow): number {
  const leftGroup = actionGroup(a);
  const rightGroup = actionGroup(b);
  if (leftGroup !== rightGroup) return leftGroup - rightGroup;
  if (leftGroup === 0) return scoreCompare(a, b, false);
  if (leftGroup === 1) return scoreCompare(a, b, true);
  return a.symbol.localeCompare(b.symbol);
}
