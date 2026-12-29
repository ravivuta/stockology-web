export const LAB_INDEXES = ["SPY", "IWM", "QQQ"] as const;
export type LabIndex = (typeof LAB_INDEXES)[number];

export const LAB_STRATEGIES = [
  {
    id: "indexHold",
    name: "Buy on index dip and Hold",
    summary:
      "Buys one trade of each shortlisted stock when the index is below its 200-day average. Adds another trade each time the index falls 5% below its level at that stock's last buy, up to twice the stock limit. Ignores RSI and never reduces or sells.",
    note: "Note: This replay times every buy from the index alone and never reduces or sells. RSI, each stock's moving average, score, analyst target, AI sentiment, and market outlook are not used.",
  },
  {
    id: "trader",
    name: "Buy on stock dip and trade on weakness",
    summary:
      "The app's recommendation engine with Trader mode on. Buys at or below each stock's moving average, adds on deeper drops up to twice the stock limit, and trims oversized positions when they recover. Sells at the target, when RSI is overbought with little upside left (RSI on), or after a 25% gain when the score is weak and RSI is falling.",
    note: "Note: This replay leaves out the score and upside checks for new buys, AI sentiment, the wash-sale rule, the long-term-only sell rule, and market outlook. It also skips buys and adds unless the analyst target is at least 25% above that day's price. Today's analyst target price is applied to every day in the historical data. ETFs use your ETF profit target instead, and stocks with no analyst target have no target-based sell.",
  },
  {
    id: "stockHold",
    name: "Buy on stock dips and hold",
    summary:
      "Buys at or below each stock's moving average and adds on deeper drops up to twice the stock limit. With RSI on, adds above the stock limit wait for an oversold RSI recovery. Trims oversized positions when they recover, and never sells a whole position.",
    note: "Note: This replay never sells a whole position and uses no analyst or profit targets for exits. It leaves out the score and upside checks for new buys, AI sentiment, the wash-sale rule, the long-term-only rule, and market outlook.",
  },
  {
    id: "etfHold",
    name: "Buy only ETFs on dip and hold",
    summary:
      "Buys one trade of an ETF when it is at or below its moving average. Adds on deeper drops up to twice the ETF's limit. Ignores RSI and never reduces or sells.",
    note: "Note: This replay trades only ETFs and never reduces or sells. RSI, profit targets, AI sentiment, and market outlook are not used.",
  },
] as const;

export type LabStrategyId = (typeof LAB_STRATEGIES)[number]["id"];

export function labStrategy(id: unknown) {
  return LAB_STRATEGIES.find((strategy) => strategy.id === id) ?? LAB_STRATEGIES[0];
}

export function labIndex(symbol: unknown): LabIndex {
  return LAB_INDEXES.find((index) => index === symbol) ?? "SPY";
}

export function usesRsi(id: LabStrategyId): boolean {
  return id === "trader" || id === "stockHold";
}

export function usesIndexChoice(id: LabStrategyId): boolean {
  return id === "indexHold";
}

/** Index histories a strategy reads. */
export function strategyIndexes(id: LabStrategyId, index: LabIndex): LabIndex[] {
  return usesIndexChoice(id) ? [index] : [];
}

/** Extra index days needed before the replay starts. */
export const INDEX_WARMUP_DAYS = 260;
