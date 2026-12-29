export const LAB_INDEXES = ["SPY", "IWM", "QQQ"] as const;
export type LabIndex = (typeof LAB_INDEXES)[number];

export const LAB_STRATEGIES = [
  {
    id: "dip",
    name: "Dip Buying with Target Exits",
    summary:
      "Buys at or below each stock's moving average, adds on deeper drops, trims oversized positions when they recover, and sells at the analyst or ETF profit target.",
  },
  {
    id: "pullback",
    name: "Index Pullback Batch Buy",
    summary:
      "When the index falls 5% below its 3-month high, buys one trade of every selected stock, and again at each further 5% drop, up to each stock's limit. With RSI on, waits for the index's RSI to recover from oversold. Sells at the analyst or ETF profit target, or when the index is 10% above its 200-day average.",
  },
  {
    id: "confirmed",
    name: "Index-Confirmed Dip Buying",
    summary:
      "Dip Buying with Target Exits, but buys and adds only while the index is below its 50-day average. With RSI on, the index also needs an oversold RSI recovery.",
  },
  {
    id: "regime",
    name: "Market Regime Cash Reserve",
    summary:
      "Dip Buying with Target Exits with the app's market outlook rules, replayed from SPY and IWM. Buys pause while cash is below the regime's target, and profitable oversized positions are trimmed in a risk-off regime.",
  },
  {
    id: "trader",
    name: "Trader Mode Exits",
    summary:
      "Dip Buying with Target Exits in Trader mode. With RSI on, sells everything when RSI is overbought and less than 10% upside remains. Also exits after a 25% gain when the score is weak and RSI is falling.",
  },
  {
    id: "capped",
    name: "Capped Dip Buying",
    summary: "Dip Buying with Target Exits, but buying stops at the stock limit, so there is nothing to trim.",
  },
  {
    id: "hold",
    name: "Buy and Hold",
    summary: "Invests on the first day, split across the selected stocks in proportion to their recommended limits, and holds to the end.",
  },
] as const;

export type LabStrategyId = (typeof LAB_STRATEGIES)[number]["id"];

export function labStrategy(id: unknown) {
  return LAB_STRATEGIES.find((strategy) => strategy.id === id) ?? LAB_STRATEGIES[0];
}

export function labIndex(symbol: unknown): LabIndex {
  return LAB_INDEXES.find((index) => index === symbol) ?? "SPY";
}

export function usesIndexChoice(id: LabStrategyId): boolean {
  return id === "pullback" || id === "confirmed";
}

/** Index histories a strategy reads. */
export function strategyIndexes(id: LabStrategyId, index: LabIndex): LabIndex[] {
  if (id === "regime") return ["SPY", "IWM"];
  return usesIndexChoice(id) ? [index] : [];
}

/** Extra index days needed before the replay starts. */
export const INDEX_WARMUP_DAYS = 260;

export function usesDipRules(id: LabStrategyId): boolean {
  return id !== "pullback" && id !== "hold";
}

const TARGET_NOTE =
  "Today's analyst target price is applied to every day in the historical data. ETFs use your ETF profit target instead, and stocks with no analyst target have no target-based sell.";

export function strategyNote(id: LabStrategyId): string {
  if (id === "hold") return "Note: This replay only buys on the first day and holds. It uses no buy or sell rules, RSI, or analyst targets.";
  if (id === "pullback") {
    return `Note: This replay times buys from the index alone and leaves out each stock's moving average, score, AI sentiment, the wash-sale rule, the long-term-only sell rule, and market outlook. ${TARGET_NOTE}`;
  }
  const outlook = id === "regime" ? "" : ", and market outlook";
  const left = `the score and upside checks for new buys, AI sentiment, the wash-sale rule, ${id === "regime" ? "and " : ""}the long-term-only sell rule${outlook}`;
  const regime = id === "regime" ? " The market regime is recomputed from SPY and IWM prices alone, without the news score." : "";
  return `Note: This replay leaves out ${left}. It also skips buys and adds unless the analyst target is at least 25% above that day's price.${regime} ${TARGET_NOTE}`;
}
