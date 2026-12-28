import { dividendYieldPercent, selectedAnalystTarget } from "@/lib/ios-recommendation";
import { analystTargetUpsidePct } from "@/lib/marketFormat";
import type { ShortlistHeartAppearance } from "@/components/stock/ShortlistHeart";
import type { SortDirection } from "@/components/ui/SortableHeaderCell";
import type { StockHolding } from "@/store/portfolioStore";

export type SortKey =
  | "buy"
  | "symbol"
  | "lastPrice"
  | "change"
  | "year"
  | "analyst"
  | "peg"
  | "debt"
  | "upside"
  | "yield"
  | "score"
  | "signal";

export const SORTS: Record<SortKey, { label: string; first: SortDirection }> = {
  buy: { label: "Closest to a buy", first: "asc" },
  symbol: { label: "Symbol", first: "asc" },
  score: { label: "Score", first: "desc" },
  upside: { label: "To target", first: "desc" },
  signal: { label: "Next step", first: "asc" },
  lastPrice: { label: "Price", first: "desc" },
  change: { label: "Today", first: "desc" },
  year: { label: "1 year", first: "desc" },
  analyst: { label: "Analyst rating", first: "desc" },
  peg: { label: "PEG", first: "asc" },
  debt: { label: "Debt ratio", first: "asc" },
  yield: { label: "Dividend", first: "desc" },
};

export type WatchRow = {
  stock: StockHolding;
  heart: ShortlistHeartAppearance;
  yearPct: number | null;
  upside: number | null;
  range: BuyRange | null;
};

export type BuyRange = {
  buy: number;
  target: number | null;
  targetSource: "analyst" | "your" | "model";
  /** Percent the price sits over (or, negative, under) the buy price. */
  overBuyPct: number;
  /** 0 is the buy price, 1 is the target. Null when there is no target above the buy price. */
  at: number | null;
};

type ProfitTargetSettings = {
  etfProfitTarget: number;
  stockProfitTarget: number;
};

/** Where the price sits between the engine's buy price and the target it sells at. */
export function buyRange(stock: StockHolding, settings?: ProfitTargetSettings): BuyRange | null {
  const price = stock.lastPrice ?? 0;
  const hasHolding = (stock.quantity ?? 0) > 0;
  const nextBuy = stock.recommendation?.nextBuyPrice ?? 0;
  const movingAvg = stock.recommendation?.movingAvg ?? 0;
  const buy = hasHolding ? nextBuy : (nextBuy > 0 ? nextBuy : movingAvg);
  if (!(price > 0) || !(buy > 0)) return null;

  // Use analyst target first. If unavailable, use recommendation expected return;
  // if that is unavailable too, fall back to configured profit target settings.
  const expected = stock.recommendation?.expectedReturnPct ?? 0;
  const analyst = selectedAnalystTarget(stock).value;
  const fallbackPct = stock.isETF === true ? (settings?.etfProfitTarget ?? 50) : (settings?.stockProfitTarget ?? 50);
  const targetPct = expected !== 0 ? expected : fallbackPct;
  const target = analyst != null && analyst > 0 ? analyst : targetPct > 0 ? price * (1 + targetPct / 100) : null;
  const targetSource: BuyRange["targetSource"] =
    analyst != null && analyst > 0 ? "analyst" : hasHolding ? "your" : "model";

  return {
    buy,
    target,
    targetSource,
    overBuyPct: (price / buy - 1) * 100,
    at: target != null && target > buy ? (price - buy) / (target - buy) : null,
  };
}

export const BUY_GROUPS = ["At your buy price", "Closer to buy", "Closer to target", "At or past target", "No target yet", "No buy price yet"] as const;

/** Index into BUY_GROUPS. */
export function buyGroup(range: BuyRange | null): number {
  if (!range) return 5;
  if (range.overBuyPct <= 0) return 0;
  if (range.at == null) return 4;
  return range.at < 0.5 ? 1 : range.at < 1 ? 2 : 3;
}

/** Shares the engine suggests, read from its own sentence ("Buy 6 stocks. …"). */
export function suggestedShares(comments: string | undefined): number | null {
  const n = Number(comments?.match(/^(?:Buy|Add) (\d+) stocks/)?.[1]);
  return n > 0 ? n : null;
}

export function isActionable(action: string | undefined): boolean {
  return ["BUY", "ADD", "SELL", "REDUCE"].includes(action?.toUpperCase() ?? "");
}

const low = Number.NEGATIVE_INFINITY;
const high = Number.POSITIVE_INFINITY;

function sortValue({ stock: s, yearPct, upside, range }: WatchRow, key: SortKey): number {
  switch (key) {
    case "buy":
      return range?.at ?? range?.overBuyPct ?? high;
    case "lastPrice":
      return s.lastPrice ?? 0;
    case "change":
      return s.dailyChangePercent ?? low;
    case "year":
      return yearPct ?? low;
    case "analyst": {
      const rating = Number.parseFloat(s.analystAvg ?? "");
      return Number.isFinite(rating) ? rating : low;
    }
    case "peg":
      return s.peg != null && s.peg > 0 ? s.peg : high;
    case "debt":
      return s.debtToEquity != null && s.debtToEquity >= 0 ? s.debtToEquity : high;
    case "upside":
      return upside ?? low;
    case "yield":
      return s.dividendYield != null && s.dividendYield > 0 ? dividendYieldPercent(s.dividendYield) : low;
    case "score":
      return s.score ?? low;
    default:
      return 0;
  }
}

export function compareRows(a: WatchRow, b: WatchRow, key: SortKey, direction: SortDirection): number {
  const bySymbol = a.stock.symbol.localeCompare(b.stock.symbol);
  if (key === "score" && (a.stock.isETF === true) !== (b.stock.isETF === true)) {
    return direction === "asc"
      ? (a.stock.isETF === true ? 1 : -1)
      : (a.stock.isETF === true ? -1 : 1);
  }
  let cmp: number;
  if (key === "symbol") cmp = bySymbol;
  else if (key === "signal") cmp = (a.stock.recommendation?.action ?? "").localeCompare(b.stock.recommendation?.action ?? "");
  else {
    const x = sortValue(a, key);
    const y = sortValue(b, key);
    cmp = (key === "buy" ? buyGroup(a.range) - buyGroup(b.range) : 0) || (x === y ? 0 : x < y ? -1 : 1);
  }
  if (cmp === 0) return bySymbol;
  return direction === "asc" ? cmp : -cmp;
}

export function targetUpside(stock: StockHolding): number | null {
  return analystTargetUpsidePct(stock.lastPrice, selectedAnalystTarget(stock).value);
}
