import { accountKey, applyCashDelta, cashByAccount, cashLotQuantity, CASH_SYMBOL, migrateCashLots } from "@/lib/cash-accounts";
import { getWashSaleInfo } from "@/lib/ios-recommendation";
import type { SoldLot, StockHolding, TradeLot } from "@/store/portfolioStore";

export type Book = {
  stocks: StockHolding[];
  lotsBySymbol: Record<string, { open: TradeLot[]; sold: SoldLot[] }>;
  cashBalance: number;
};
type Draft = { symbol: string; qty: number; price: number; date: string; account: string };

const DAY = 86_400_000;
const noon = (date: string) => Date.parse(`${date.slice(0, 10)}T12:00:00Z`);

/** Accounts that hold this stock, with the shares available in each. */
export function sellableAccounts(open: TradeLot[]): { name: string; quantity: number; retirement: boolean }[] {
  const grouped = new Map<string, { name: string; quantity: number; retirement: boolean }>();
  for (const lot of open) {
    const name = lot.account?.trim() || "Default Account";
    const row = grouped.get(name.toLowerCase()) ?? { name, quantity: 0, retirement: lot.isRetirementAccount === true };
    row.quantity += lot.quantity;
    grouped.set(name.toLowerCase(), row);
  }
  return [...grouped.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function cashAfter(book: Book, account: string, delta: number) {
  const before = migrateCashLots({ ...book.lotsBySymbol }, book.cashBalance);
  const inAccount = Object.entries(cashByAccount(before[CASH_SYMBOL])).find(([name]) => accountKey(name) === accountKey(account))?.[1] ?? 0;
  return {
    cashBefore: cashLotQuantity(before[CASH_SYMBOL]),
    cashInAccount: inAccount,
    cashAfter: cashLotQuantity(applyCashDelta(before, account, delta)[CASH_SYMBOL]),
  };
}

/** What a purchase will change. Follows the same steps as `recordTrade` in the store. */
export function previewBuy(book: Book, d: Draft) {
  const stock = book.stocks.find((s) => s.symbol === d.symbol);
  const held = stock?.quantity ?? 0;
  const paid = held * (stock?.averageCost ?? 0);
  const total = d.qty * d.price;
  const wash = stock
    ? getWashSaleInfo({ ...stock, soldLots: book.lotsBySymbol[d.symbol]?.sold ?? [] }, new Date(noon(d.date)))
    : null;
  return {
    total,
    sharesAfter: held + d.qty,
    averageBefore: held > 0 ? (stock?.averageCost ?? 0) : null,
    averageAfter: (paid + total) / (held + d.qty),
    /** Left under the per-stock limit. Null when the stock is new and has no limit yet. */
    room: stock ? stock.stockLimit - paid - total : null,
    limit: stock?.stockLimit ?? null,
    washUntil: wash && !wash.canBuy ? wash.restrictedUntil : null,
    ...cashAfter(book, d.account, -total),
  };
}

/** What a sale will change. Oldest shares in the account go first, unless `lotId` picks one lot. */
export function previewSell(book: Book, d: Draft & { lotId?: string }) {
  const open = [...(book.lotsBySymbol[d.symbol]?.open ?? [])].sort((a, b) => a.purchaseDate.localeCompare(b.purchaseDate));
  let left = d.qty;
  let cost = 0;
  let taxable = false;
  let longTerm = 0;
  let sold = 0;
  let oldest: string | null = null;
  let replacement: { quantity: number; date: string } | null = null;
  for (const lot of open) {
    const picked = d.lotId ? lot.id === d.lotId : accountKey(lot.account) === accountKey(d.account);
    const take = picked ? Math.min(left, lot.quantity) : 0;
    const age = (noon(d.date) - noon(lot.purchaseDate)) / DAY;
    if (take > 0) {
      left -= take;
      sold += take;
      cost += take * lot.costBasis;
      oldest ??= lot.purchaseDate;
      if (lot.isRetirementAccount !== true) taxable = true;
      if (age > 365) longTerm += take;
    }
    // Shares kept from a purchase within 30 days either side of the sale can make a loss a wash sale.
    if (Math.abs(age) <= 30 && lot.quantity - take > 1e-6) replacement = { quantity: lot.quantity - take, date: lot.purchaseDate };
  }
  const total = sold * d.price;
  const gain = total - cost;
  const remaining = open.reduce((sum, lot) => sum + lot.quantity, 0) - sold;
  const basis = open.reduce((sum, lot) => sum + lot.quantity * lot.costBasis, 0) - cost;
  return {
    total,
    gain,
    sharesAfter: Math.max(0, remaining),
    averageAfter: remaining > 1e-6 ? basis / remaining : null,
    taxable,
    oldest,
    sold,
    longTerm,
    wash: taxable && gain < 0 ? replacement : null,
    ...cashAfter(book, d.account, total),
  };
}

/** Same text means same lots and cash. A cloud refresh rebuilds every object and may round, so references can't tell. */
export function holdingsKey({ lotsBySymbol, cashBalance }: Pick<Book, "lotsBySymbol" | "cashBalance">): string {
  const n = (v: number) => Number(v.toFixed(4));
  return JSON.stringify([
    n(cashBalance),
    Object.entries(lotsBySymbol)
      .filter(([, l]) => l.open.length + l.sold.length > 0)
      .map(([symbol, l]) => [
        symbol,
        l.open.map((o) => [o.purchaseDate.slice(0, 10), n(o.quantity), n(o.costBasis), o.account ?? ""].join()).sort(),
        l.sold.map((o) => [o.saleDate.slice(0, 10), n(o.quantity), n(o.salePrice), o.account ?? ""].join()).sort(),
      ])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  ]);
}
