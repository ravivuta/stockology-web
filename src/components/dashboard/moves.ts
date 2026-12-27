import { formatNumberMax2 } from "@/lib/numberFormat";
import { suggestedTradeType } from "@/lib/tradePrefill";
import { isBuyOrSellAction, recommendationTextClass } from "@/lib/recommendation";
import type { StockHolding } from "@/store/portfolioStore";
import { openTrade } from "@/components/trade/openTrade";

const VERB: Record<string, string> = { BUY: "Buy", ADD: "Add", SELL: "Sell", REDUCE: "Trim" };

/** What a recommendation asks for, or null when it says to wait. */
export function moveOf(stock: StockHolding) {
  const action = (stock.recommendation?.action ?? "").trim().toUpperCase();
  const side = suggestedTradeType(action);
  if (!side || !isBuyOrSellAction(action)) return null;
  const comments = stock.recommendation?.comments ?? "";
  // SELL always means the whole position. The other three name a share count in the text.
  const named = Number(comments.match(/\b(?:buy|add|sell|trim)\s+(\d+(?:\.\d+)?)\b/i)?.[1]);
  const quantity = action === "SELL" ? stock.quantity : named > 0 ? named : undefined;
  return {
    verb: VERB[action],
    side,
    quantity,
    size: action === "SELL" ? `All ${formatNumberMax2(quantity)}` : quantity ? formatNumberMax2(quantity) : "",
    ink: recommendationTextClass(action),
    /** First sentence that says why. The stock page has the full text. */
    reason: comments
      .replace(/^(?:REPLACE: |(?:Long|Short)-Term Holding: )+/, "")
      .replace(/^(?:Buy|Add) \d+ stocks\. /, "")
      .replace(/ — SELL to offload.*$/, ".")
      .replace("shortlist/risk gates", "your shortlist or risk limits")
      .replace(/ [—-] /g, ", ")
      .split(/(?<=\.)\s/)[0],
  };
}

export type Move = NonNullable<ReturnType<typeof moveOf>>;

export const startMove = (stock: StockHolding, move: Move) =>
  openTrade({ symbol: stock.symbol, side: move.side, quantity: move.quantity, price: stock.lastPrice });
