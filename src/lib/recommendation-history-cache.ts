import { getCachedHistoricalPricePoints } from "@/lib/historical-price-cache";

function normalizeSymbol(symbol: string): string {
  return symbol.trim().toUpperCase();
}

export function getRecommendationHistoryCloses(symbol: string): number[] | undefined {
  const normalized = normalizeSymbol(symbol);
  return getCachedHistoricalPricePoints(normalized, 0)?.points.map((point) => point.close);
}

export function hasFreshRecommendationHistory(symbol: string, minDays = 25): boolean {
  const normalized = normalizeSymbol(symbol);
  const cached = getCachedHistoricalPricePoints(normalized, minDays);
  return cached?.isFresh ?? false;
}
