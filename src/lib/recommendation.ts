import {
  computeIosRecommendation,
  type IosRecOptions,
  type IosStockInput,
} from "@/lib/ios-recommendation";

export type RecInput = IosStockInput;
export type RecOut = ReturnType<typeof computeIosRecommendation>;

export type BuildRecommendationOptions = Pick<IosRecOptions, "closes"> & {
  etfProfitTarget?: number;
  stockProfitTarget?: number;
  useTraderMode?: boolean;
  useAISentiment?: boolean;
  useRSIGating?: boolean;
  rsiPeriod?: number;
  rsiOversoldThreshold?: number;
  rsiOverboughtThreshold?: number;
  rsiHysteresisPoints?: number;
  rsiMinRisingDays?: number;
  sellOnlyLongTermQualified?: boolean;
  useMarketRegimeCashTilt?: boolean;
  pauseBuysForOutlook?: boolean;
  marketOutlookCashTargetPct?: number;
  marketOutlookLabel?: string;
  cashSharePct?: number;
  availableCash?: number;
  retirementAvailableCash?: number;
  escalatingEntry?: boolean;
  openLots?: IosStockInput["openLots"];
  soldLots?: IosStockInput["soldLots"];
};

/**
 * Builds recommendation using the same rules as iOS `RecommendationEngine.compute`.
 * Caller should set `stock.score` via `computeRiskReturnScore` (except ETFs) before calling.
 */
export function buildRecommendation(stock: RecInput, options?: BuildRecommendationOptions): RecOut {
  return computeIosRecommendation(
    {
      ...stock,
      openLots: options?.openLots,
      soldLots: options?.soldLots,
    },
    {
      closes: options?.closes,
      etfProfitTargetPercent: options?.etfProfitTarget ?? 50,
      stockProfitTargetPercent: options?.stockProfitTarget ?? 50,
      skipWashSaleCheck: false,
      relaxScoreRequirement: false,
      useAISentiment: options?.useAISentiment ?? true,
      useRSIGating: options?.useRSIGating ?? true,
      rsiPeriod: options?.rsiPeriod,
      rsiOversoldThreshold: options?.rsiOversoldThreshold,
      rsiOverboughtThreshold: options?.rsiOverboughtThreshold,
      rsiHysteresisPoints: options?.rsiHysteresisPoints,
      rsiMinRisingDays: options?.rsiMinRisingDays,
      sellOnlyLongTermQualified: options?.sellOnlyLongTermQualified ?? false,
      useTraderMode: options?.useTraderMode ?? false,
      useMarketRegimeCashTilt: options?.useMarketRegimeCashTilt ?? false,
      pauseBuysForOutlook: options?.pauseBuysForOutlook ?? false,
      marketOutlookCashTargetPct: options?.marketOutlookCashTargetPct,
      marketOutlookLabel: options?.marketOutlookLabel,
      cashSharePct: options?.cashSharePct,
      availableCash: options?.availableCash,
      retirementAvailableCash: options?.retirementAvailableCash,
      escalatingEntry: options?.escalatingEntry,
    }
  );
}

/** Actionable signals (excludes WAIT_*). */
export function isBuyOrSellAction(action: string | undefined): boolean {
  const a = (action ?? "").trim().toUpperCase();
  return a === "BUY" || a === "SELL" || a === "ADD" || a === "REDUCE";
}

/** iOS `Recommendation.Action.displayText`: WAIT_* → "WAIT". */
export function recommendationActionDisplay(action: string): string {
  const u = action.toUpperCase();
  if (u === "WAIT_BUY" || u === "WAIT_ADD" || u === "WAIT_REDUCE") return "WAIT";
  return u;
}

/** iOS stock-detail recommendation tint: buy/add green, sell red, reduce and wait orange. */
export function recommendationTextClass(action: string | undefined): string {
  const u = action?.toUpperCase() ?? "";
  if (u === "SELL") return "text-[color:var(--rec-sell)]";
  if (u === "REDUCE" || u.startsWith("WAIT")) return "text-[color:var(--rec-caution)]";
  if (u) return "text-[color:var(--rec-buy)]";
  return "text-foreground";
}

export function recommendationBadgeClass(action: string | undefined): string {
  const tone = recommendationTextClass(action);
  const u = action?.toUpperCase() ?? "";
  if (u === "SELL") {
    return `${tone} bg-[color:color-mix(in_srgb,var(--rec-sell)_14%,transparent)]`;
  }
  if (u === "REDUCE" || u.startsWith("WAIT")) {
    return `${tone} bg-[color:color-mix(in_srgb,var(--rec-caution)_16%,transparent)]`;
  }
  if (u) {
    return `${tone} bg-[color:color-mix(in_srgb,var(--rec-buy)_14%,transparent)]`;
  }
  return "bg-muted/80 text-subtle";
}

/** Outline-only action chip: text and border share the action color, with no fill. */
export function recommendationOutlineClass(action: string | undefined): string {
  const u = action?.toUpperCase() ?? "";
  if (u === "SELL") {
    return "border border-[color:var(--rec-sell)] bg-transparent text-[color:var(--rec-sell)]";
  }
  if (u === "REDUCE" || u.startsWith("WAIT")) {
    return "border border-[color:var(--rec-caution)] bg-transparent text-[color:var(--rec-caution)]";
  }
  if (u) {
    return "border border-[color:var(--rec-buy)] bg-transparent text-[color:var(--rec-buy)]";
  }
  return "border border-border bg-transparent text-subtle";
}
