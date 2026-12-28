import { formatCurrency, formatNumberMax2 } from "@/lib/numberFormat";
import { analystTargetSourceLabel, preferredSymbolsForShortlistIndicator, selectedAnalystTarget } from "@/lib/ios-recommendation";
import { money, shares, targetSource } from "@/components/stock/format";
import type { StockHolding } from "@/store/portfolioStore";

const ADD_FACTOR_LABELS = new Set([
  "Price below",
  "Min Score > 50",
  "Expected return > 25%",
  "AI sentiment",
  "RSI gate",
  "RSI reversal",
  "RSI overbought",
  "RSI not blocking",
  "Holding size within limits",
  "Wash sale",
  "Eligible to ADD",
  "Cash for at least 1 share",
]);

const REDUCE_FACTOR_LABELS = new Set([
  "Cost basis above limit",
  "Excess investment is significant (> Transaction limit)?",
  "Unrealized gain sufficient to reduce",
  "Score < 70",
]);

function labelIn(set: Set<string>, label: string): boolean {
  for (const prefix of set) {
    if (label === prefix || label.startsWith(prefix)) return true;
  }
  return false;
}

export type RecFactor = { label: string; detail: string; passes: boolean; usesManualProfitTarget?: boolean };

function selectiveWaitFactors(
  factors: RecFactor[],
  includePassingLabels: Set<string> = new Set()
): RecFactor[] {
  const selected: RecFactor[] = [];
  const seen = new Set<string>();

  for (const factor of factors) {
    if (!factor.passes && !seen.has(factor.label)) {
      selected.push(factor);
      seen.add(factor.label);
    }
  }

  for (const factor of factors) {
    if (factor.passes && includePassingLabels.has(factor.label) && !seen.has(factor.label)) {
      selected.push(factor);
      seen.add(factor.label);
    }
  }

  return selected;
}

export function sellFromWaitFactors({
  stock,
  rec,
  stocks,
  limitWatchlistSize,
  enableRiskFilter,
  riskAppetite,
  portfolioSize,
  diversifyShortlistBySector,
  guideEtfShareByRisk,
  etfShareMinPctLow,
  etfShareMaxPctLow,
  etfShareMinPctMedium,
  etfShareMaxPctMedium,
  etfShareMinPctHigh,
  etfShareMaxPctHigh,
  useMarketRegimeCashTilt,
  marketOutlookPrefersCash,
  marketOutlookCashTargetPct,
  cashSharePct,
}: {
  stock:
    | {
        symbol: string;
        quantity: number;
        averageCost: number;
        lastPrice?: number;
    shortSMA: number;
    score?: number;
    isETF?: boolean;
    analystTarget?: number;
    analystTargetLow?: number;
    analystTargetMedian?: number;
    analystTargetHigh?: number;
    analystTargetMean?: number;
    upsidePercent?: number;
    isInWatchlistSize?: boolean;
    includeInShortlist?: boolean;
    excludeFromShortlist?: boolean;
  }
    | undefined;
  rec: { movingAvg: number } | undefined;
  stocks: StockHolding[];
  limitWatchlistSize: boolean;
  enableRiskFilter: boolean;
  riskAppetite: "Low" | "Medium" | "High";
  portfolioSize: number;
  diversifyShortlistBySector: boolean;
  guideEtfShareByRisk: boolean;
  etfShareMinPctLow?: number;
  etfShareMaxPctLow?: number;
  etfShareMinPctMedium?: number;
  etfShareMaxPctMedium?: number;
  etfShareMinPctHigh?: number;
  etfShareMaxPctHigh?: number;
  useMarketRegimeCashTilt: boolean;
  marketOutlookPrefersCash: boolean;
  marketOutlookCashTargetPct?: number;
  cashSharePct: number;
}): RecFactor[] {
  if (!stock || !rec) return [];
  if (stock.quantity <= 0 || stock.isETF === true) return [];

  const filtersOn = limitWatchlistSize && enableRiskFilter;
  const outlookRaiseCashEnabled = useMarketRegimeCashTilt && marketOutlookPrefersCash;
  if (!filtersOn && !outlookRaiseCashEnabled) return [];

  const currentPrice = stock.lastPrice ?? 0;
  const avgPrice = stock.averageCost ?? 0;
  const gainPct = avgPrice > 0 ? ((currentPrice - avgPrice) / avgPrice) * 100 : 0;
  const selectedTarget = selectedAnalystTarget(stock);
  const upside =
    selectedTarget.value != null && currentPrice > 0
      ? ((selectedTarget.value - currentPrice) / currentPrice) * 100
      : (stock.upsidePercent ?? 0);
  const insidePreferredShortlist =
    stock.includeInShortlist === true ||
    (stock.excludeFromShortlist !== true &&
      preferredSymbolsForShortlistIndicator(stocks, {
        limitWatchlistSize,
        enableRiskFilter,
        riskAppetite,
        portfolioSize,
        diversifyShortlistBySector,
        guideEtfShareByRisk,
        etfShareMinPctLow,
        etfShareMaxPctLow,
        etfShareMinPctMedium,
        etfShareMaxPctMedium,
        etfShareMinPctHigh,
        etfShareMaxPctHigh,
      }).has(stock.symbol));
  const outside = filtersOn && !insidePreferredShortlist;
  const aboveSMA = rec.movingAvg > 0 && currentPrice > rec.movingAvg;
  const cashShare = cashSharePct / 100;
  const cashFloor = outlookRaiseCashEnabled ? Math.max(0.2, (marketOutlookCashTargetPct ?? 20) / 100) : 0.2;
  const cashNeedsRaise = cashShare < cashFloor;

  const factors: RecFactor[] = [];

  if (outside) {
    factors.push({
      label: "Outside shortlist and risk gates",
      detail: "Not in the current shortlist after score rank and sector mix",
      passes: true,
    });
    factors.push({
      label: `Price above ${stock.shortSMA}-day SMA`,
      detail: rec.movingAvg > 0 ? `${formatCurrency(currentPrice)} vs ${formatCurrency(rec.movingAvg)}` : "Moving average is not available",
      passes: aboveSMA,
    });
    factors.push({
      label: "Unrealized gain is positive",
      detail: `${gainPct >= 0 ? "+" : ""}${gainPct.toFixed(1)}%`,
      passes: currentPrice > avgPrice,
    });
    factors.push({
      label: "Gain larger than leftover upside",
      detail: `${gainPct >= 0 ? "+" : ""}${gainPct.toFixed(1)}% gain vs ${upside >= 0 ? "+" : ""}${upside.toFixed(1)}% upside`,
      passes: gainPct > upside,
    });
  }

  if (outlookRaiseCashEnabled && cashNeedsRaise) {
    factors.push({
      label: "Need to increase cash per market outlook",
      detail: `Have ${(cashShare * 100).toFixed(1)}%, need ${(cashFloor * 100).toFixed(0)}%`,
      passes: true,
    });
  }

  return factors;
}

export function recommendationFactorGroups(
  action: string,
  factors: RecFactor[],
  context: {
    hasPosition: boolean;
    hasOversizePosition: boolean;
    recComments: string;
    sellFromWaitFactors: RecFactor[];
  }
) {
  const normalized = action.toUpperCase();
  if (normalized === "BUY" || normalized === "ADD" || normalized === "SELL" || normalized === "REDUCE") {
    const title = normalized === "BUY" ? "Checks for buying" : normalized === "ADD" ? "Checks for adding" : normalized === "SELL" ? "Checks for selling" : "Checks for trimming";
    return [{ title, description: null as string | null, factors }];
  }
  if (normalized === "WAIT_ADD" || normalized === "WAIT_REDUCE") {
    const groups: Array<{ title: string; description: string | null; factors: RecFactor[] }> = [];
    const common = factors.filter((factor) => !labelIn(ADD_FACTOR_LABELS, factor.label) && !REDUCE_FACTOR_LABELS.has(factor.label));
    const addPath = factors.filter((factor) => labelIn(ADD_FACTOR_LABELS, factor.label));
    const reducePath = context.hasPosition ? factors.filter((factor) => REDUCE_FACTOR_LABELS.has(factor.label)) : [];
    const showReduceGroup = context.hasPosition && (context.hasOversizePosition || normalized === "WAIT_REDUCE" || context.recComments.includes("REDUCE"));
    const commonForWait = selectiveWaitFactors(common, new Set([
      "User override: Excluded from Shortlist",
      "Trade actions enabled",
      "Long-term sale qualified",
    ]));
    if (commonForWait.length > 0) {
      groups.push({ title: "Always checked", description: null, factors: commonForWait });
    }
    const addForWait = selectiveWaitFactors(addPath, new Set([
      "Price below next buy target",
      "Holding size within limits",
      "Wash sale",
    ]));
    if (addForWait.length > 0) {
      groups.push({
        title: "To add more",
        description: "Used when the price falls into your add range.",
        factors: addForWait,
      });
    }
    const reduceForWait = selectiveWaitFactors(reducePath, new Set([
      "Cost basis above limit",
      "Unrealized gain sufficient to reduce",
    ]));
    if (showReduceGroup && reduceForWait.length > 0) {
      groups.push({
        title: "To trim",
        description: "Used when the holding is over your limit and in profit.",
        factors: reduceForWait,
      });
    }
    const sellForWait = selectiveWaitFactors(context.sellFromWaitFactors, new Set([
      "Outside shortlist and risk gates",
      "Need to increase cash per market outlook",
    ]));
    if (sellForWait.length > 0) {
      groups.push({
        title: "To sell",
        description:
          "A holding is sold when it is off the shortlist, over its average price line, and has gained more than it has left to gain. It can also be sold to rebuild cash.",
        factors: sellForWait,
      });
    }
    return groups;
  }
  return [{ title: "Checks", description: null as string | null, factors }];
}


/* ── Words ───────────────────────────────────────────────────────────── */

export function actionWord(action: string | undefined): string {
  switch ((action ?? "").toUpperCase()) {
    case "BUY":
      return "Buy";
    case "ADD":
      return "Add";
    case "SELL":
      return "Sell";
    case "REDUCE":
      return "Trim";
    case "HOLD":
      return "Hold";
    default:
      return "Wait";
  }
}

const PLAIN_LABEL: Record<string, string> = {
  "Min Score > 50": "Score over 50",
  "Score < 70": "Score under 70",
  "Expected return > 25%": "Expected return over 25%",
  "Leftover upside < 10% (Trader)": "Less than 10% left to the target",
  "Leftover upside under 15%": "Less than 15% left to the target",
  "Gain larger than leftover upside": "Gained more than it has left to gain",
  "Price below next buy target": "Price is under your add level",
  "Cost basis above limit": "You paid more than your limit",
  "Excess investment is significant (> Transaction limit)?": "Over the limit by more than one trade",
  "Unrealized gain sufficient to reduce": "Gain is large enough to trim",
  "Unrealized gain is positive": "Holding is in profit",
  "AI sentiment OK (≥ 50)": "AI sentiment is 50 or higher",
  "AI sentiment not blocking sell (< 65)": "AI sentiment is under 65",
  "Outside shortlist and risk gates": "Not on your shortlist",
  "Outside shortlist and in profit": "Off your shortlist and in profit",
  "Cash below market-outlook target": "Cash is under the market outlook target",
  "Need to increase cash per market outlook": "Market outlook asks for more cash",
  "Wash sale": "No wash sale in the way",
  "Long-term sale qualified": "Allowed by your long-term rule",
  "Technical Analysis: RSI Gate": "RSI is not in the way",
};
export const plainLabel = (label: string) =>
  PLAIN_LABEL[label.trim()] ?? label.trim().replace(/\?$/, "").replace(/-day SMA/, "-day average").replace(/^Price at\/above /, "Price has reached the ");
export const plainDetail = (detail: string) =>
  detail
    .trim()
    .replace(/\s+—\s+/g, ", ")
    .replace(/\s+\|\s+/g, ", ")
    .replace(/\$-/g, "−$")
    .replace(/(^|[\s(])-(?=\d)/g, "$1−")
    .replace(/^Non-blocking/, "Not blocking");

/* ── The way to a recommendation ─────────────────────────────────────── */

/** Every stop in the decision tree. `RecommendationTree` draws them all, `decisionSteps` the ones this stock went through. */
export type FlowNode =
  | "excluded"
  | "history"
  | "wait_history"
  | "levels"
  | "held"
  | "entry"
  | "buy"
  | "wait_buy"
  | "exit"
  | "sell"
  | "add_check"
  | "add"
  | "trim_check"
  | "trim"
  | "hold"
  | "shortlist"
  | "outlook"
  | "final";

type Recommendation = { action?: string; comments?: string; nextBuyPrice?: number } | undefined;
export type Flow = { nodes: Set<FlowNode>; result: FlowNode; shortlistChanged: boolean; outlookChanged: boolean };

export function recommendationFlow(quantity: number, rec: Recommendation): Flow {
  const action = (rec?.action ?? "").toUpperCase();
  const comment = (rec?.comments ?? "").toLowerCase();
  const shortlistChanged = comment.includes("outside shortlist") || comment.includes("shortlist/risk");
  const outlookChanged = comment.includes("market outlook is") || comment.includes("need to increase cash");
  const end = (result: FlowNode, ...via: FlowNode[]): Flow => ({
    nodes: new Set<FlowNode>(["excluded", "history", ...via, result, "shortlist", "outlook", "final"]),
    result,
    shortlistChanged,
    outlookChanged,
  });

  if (comment.includes("insufficient historical data") || comment.includes("loading historical data")) return end("wait_history");
  if (!(quantity > 0)) return end(action === "BUY" ? "buy" : "wait_buy", "levels", "held", "entry");
  // A later rule turned a hold into a sale, so the checks before it all said hold.
  if ((action === "SELL" || action === "REDUCE") && (shortlistChanged || outlookChanged)) {
    return end("final", "levels", "held", "exit", "add_check", "trim_check", "hold");
  }
  if (action === "SELL") return end("sell", "levels", "held", "exit");
  if (action === "REDUCE") {
    const forSize = comment.includes("consider diversifying") || comment.includes("trim") || comment.includes("position is above stock limit");
    return forSize ? end("trim", "levels", "held", "exit", "add_check", "trim_check") : end("sell", "levels", "held", "exit");
  }
  if (action === "ADD") return end("add", "levels", "held", "exit", "add_check");
  return end("hold", "levels", "held", "exit", "add_check", "trim_check");
}

/** `changed` marks a rule that overrode the first result. */
export type DecisionStep = { title: string; detail: string; changed?: boolean };

/** The stops this stock went through, in words and numbers. */
export function decisionSteps(input: {
  stock: StockHolding;
  rec: NonNullable<Recommendation>;
  closes: number;
  accounts: number;
  sellTarget: number | null;
  sellTargetManual: boolean;
  shortlisted: boolean;
  outlookOn: boolean;
  cashPct: number;
  cashTargetPct: number | undefined;
}): DecisionStep[] {
  const { stock, rec } = input;
  const flow = recommendationFlow(stock.quantity, rec);
  const price = stock.lastPrice ?? 0;
  const level = rec.nextBuyPrice ?? 0;
  const paid = stock.quantity * stock.averageCost;
  const word = actionWord(rec.action);
  const steps: DecisionStep[] = [];
  const step = (title: string, detail: string, changed = false) => steps.push({ title, detail, changed });

  if (flow.result === "wait_history") {
    step("Not enough price history", input.closes > 0 ? `${input.closes} closing prices so far` : "No closing prices yet");
    return steps;
  }
  step("Enough price history", input.closes >= 500 ? `${Math.floor(input.closes / 250)} years of prices` : input.closes > 0 ? `${input.closes} days of prices` : "Uses the saved average");

  if (flow.nodes.has("entry")) {
    step("You don’t hold it", "So it looks for a time to buy");
    if (flow.result === "buy") step("Low enough to buy", `${money(price)}, under ${money(level)}`);
    else if (level > 0 && price > level) step("Too high to buy", `${money(price)}, buys start under ${money(level)}`);
    else step("Low enough, but not ready", "Another check below is not met");
  } else {
    step("You hold it", `${shares(stock.quantity)}${input.accounts > 1 ? ` in ${input.accounts} accounts` : ""}`);
    const target = input.sellTarget
      ? `${input.sellTargetManual ? "your target price" : "Analyst target price"} ${money(input.sellTarget)}`
      : "no target";
    if (flow.result === "sell") step("Time to take profit", `${money(price)}, ${target}`);
    else step("No reason to sell", `${money(price)}, ${target}`);
    if (flow.nodes.has("add_check")) {
      if (flow.result === "add") step("In your add range", `${money(price)}, under ${money(level)}`);
      else if (level > 0 && price > level) step("Too high to add", `Adds start under ${money(level)}`);
      else step("Low enough, but not ready", "Another check below is not met");
    }
    if (flow.nodes.has("trim_check")) {
      const size = `Paid ${money(paid)}, limit ${money(stock.stockLimit)}`;
      if (flow.result === "trim") step("Over your limit", size);
      else step(paid > stock.stockLimit ? "Over your limit, not ready to trim" : "Within your limit", size);
    }
  }

  if (flow.shortlistChanged) step("Not on your shortlist", `This changed it to ${word.toLowerCase()}`, true);
  else step(input.shortlisted ? "On your shortlist" : "Not ranked on your shortlist", input.shortlisted && stock.score ? `Score ${Math.round(stock.score)}` : "Does not change the result");

  const cash = `${formatNumberMax2(Number(input.cashPct.toFixed(1)))}% in cash${input.cashTargetPct != null ? `, needs ${formatNumberMax2(input.cashTargetPct)}%` : ""}`;
  if (flow.outlookChanged) step(word === "Wait" || word === "Hold" ? "Market outlook pauses buys" : "Market outlook wants more cash", cash, true);
  else if (input.outlookOn) step("Market outlook allows it", cash);
  else step("Market outlook not used", "Turned off in your settings");
  return steps;
}

/** The price where this stock would be sold, and where that number comes from. */
export function sellTargetFor(
  stock: StockHolding,
  etfProfitTarget: number,
  stockProfitTarget: number
): { price: number | null; source: string; manual: boolean } {
  const target = selectedAnalystTarget(stock);
  if (target.value && target.value > 0) return { price: target.value, source: targetSource(analystTargetSourceLabel(target.tier)), manual: false };
  if (stock.quantity > 0) {
    const pct = stock.isETF ? etfProfitTarget : stockProfitTarget;
    return { price: stock.averageCost * (1 + pct / 100), source: `Your ${formatNumberMax2(pct)}% profit target`, manual: true };
  }
  return { price: null, source: "You don’t hold it", manual: false };
}
