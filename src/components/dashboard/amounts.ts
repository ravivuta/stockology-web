import { formatWholeCurrency, formatWholePercent } from "@/lib/numberFormat";
import { usePortfolioStore } from "@/store/portfolioStore";

const HIDDEN = "••••";

/** Whole dollars that respect "Hide amounts". Percentages always stay. */
export function useMoney() {
  const shown = usePortfolioStore((s) => s.homeShowsAmountValues);
  return {
    shown,
    money: (v: number) => (shown ? formatWholeCurrency(v) : HIDDEN),
    signedMoney: (v: number) => (shown ? `${v >= 0 ? "+" : ""}${formatWholeCurrency(v)}` : HIDDEN),
  };
}

export const share = (part: number, total: number) => `${Math.round(total > 0.0001 ? (part / total) * 100 : 0)}%`;
export const gainPct = (value: number, cost: number) => (cost > 0.0001 ? formatWholePercent(((value - cost) / cost) * 100, true) : "—");
