import assert from "node:assert/strict";
import { buyGroup, buyRange, compareRows, suggestedShares, type WatchRow } from "../src/app/(app)/watchlist/watchlistRows";
import type { StockHolding } from "../src/store/portfolioStore";

const stock = (symbol: string, lastPrice: number, nextBuyPrice: number, expectedReturnPct: number) =>
  ({ symbol, lastPrice, isETF: true, recommendation: { action: "WAIT_BUY", comments: "", nextBuyPrice, movingAvg: 0, expectedReturnPct } }) as unknown as StockHolding;
const row = (s: StockHolding) => ({ stock: s, range: buyRange(s), yearPct: null, upside: null, heart: "outside" }) as WatchRow;

const mid = buyRange(stock("MID", 150, 100, 100 / 3))!; // target 200
assert.ok(Math.abs(mid.at! - 0.5) < 1e-9);
assert.equal(mid.overBuyPct, 50);
assert.equal(buyRange(stock("NONE", 150, 0, 10)), null);
assert.equal(buyRange(stock("NOTARGET", 150, 100, 0))!.at, null);

const rows = [stock("NOBUY", 10, 0, 0), stock("PAST", 210, 100, -5), stock("NOTARGET", 101, 100, 0), stock("UNDER", 90, 100, 100), stock("MID", 150, 100, 30), stock("NEAR", 110, 100, 100)].map(row);
rows.sort((a, b) => compareRows(a, b, "buy", "asc"));
assert.deepEqual(rows.map((r) => r.stock.symbol), ["UNDER", "NEAR", "MID", "PAST", "NOTARGET", "NOBUY"]);
assert.deepEqual(rows.map((r) => buyGroup(r.range)), [0, 1, 2, 3, 4, 5]);

assert.equal(suggestedShares("Buy 6 stocks. Current price is below"), 6);
assert.equal(suggestedShares("REPLACE: Loss rotation: ADD using proceeds"), null);
console.log("watchlist buy range ok");
