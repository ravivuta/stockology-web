/** Run with: npx tsx src/components/trade/tradePreview.test.ts */
import assert from "node:assert/strict";
import { holdingsKey, previewBuy, previewSell, sellableAccounts, type Book } from "./tradePreview";

const lot = (id: string, quantity: number, costBasis: number, purchaseDate: string, account: string, isRetirementAccount = false) =>
  ({ id, quantity, costBasis, purchaseDate, account, isRetirementAccount, status: "open" }) as Book["lotsBySymbol"][string]["open"][number];

const book = {
  cashBalance: 1500,
  stocks: [{ symbol: "ABC", quantity: 30, averageCost: 100, stockLimit: 5000 }],
  lotsBySymbol: {
    ABC: {
      open: [lot("new", 10, 120, "2026-12-09", "Main"), lot("old", 10, 80, "2024-07-01", "Main"), lot("ira", 10, 100, "2026-01-05", "IRA", true)],
      sold: [{ saleDate: "2026-12-15", quantity: 1, salePrice: 90, realizedGainLoss: -10, account: "Main", isRetirementAccount: false }],
    },
    $CASH: { open: [lot("c1", 1000, 1, "2026-01-01", "Main"), lot("c2", 500, 1, "2026-01-01", "IRA")], sold: [] },
  },
} as unknown as Book;
const at = { symbol: "ABC", date: "2026-12-20", account: "Main" };

const buy = previewBuy(book, { ...at, qty: 12, price: 100 });
assert.equal(buy.total, 1200);
assert.equal(buy.sharesAfter, 42);
assert.equal(buy.averageAfter, 100);
assert.equal(buy.room, 800);
assert.equal(buy.cashInAccount, 1000);
assert.equal(buy.cashAfter, 300, "the shortfall comes out of the other account");
assert.ok(buy.washUntil, "a taxable loss five days earlier is flagged");
assert.equal(previewBuy(book, { ...at, qty: 20, price: 100 }).cashAfter, 0, "cash never goes under zero");

const sell = previewSell(book, { ...at, qty: 12, price: 70 });
assert.equal(sell.gain, 12 * 70 - (10 * 80 + 2 * 120), "oldest first, whatever the stored order");
assert.equal(sell.longTerm, 10);
assert.equal(sell.sharesAfter, 18);
assert.equal(sell.cashAfter, 1500 + 840);
assert.deepEqual(sell.wash, { quantity: 8, date: "2026-12-09" });
assert.equal(previewSell(book, { ...at, qty: 12, price: 200 }).wash, null, "a gain is never a wash sale");
assert.equal(previewSell(book, { ...at, account: "IRA", qty: 5, price: 50 }).wash, null, "retirement losses are not deductible");
assert.equal(previewSell(book, { ...at, qty: 5, price: 130, lotId: "new" }).gain, 50);
assert.deepEqual(sellableAccounts(book.lotsBySymbol.ABC!.open).map((a) => [a.name, a.quantity]), [["IRA", 10], ["Main", 20]]);
const copy = structuredClone(book);
copy.lotsBySymbol.ABC!.open.reverse();
assert.equal(holdingsKey(copy), holdingsKey(book), "a rebuilt copy in another order is the same portfolio");
copy.lotsBySymbol.ABC!.open[0].quantity += 1;
assert.notEqual(holdingsKey(copy), holdingsKey(book));
console.log("trade preview ok");
