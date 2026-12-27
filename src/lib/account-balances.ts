import { cashByAccount, displayAccount, isCashSymbol, type CashLotBundle } from "@/lib/cash-accounts";

type Lots = { open: { account?: string; quantity: number }[] };

/** Stocks, cash and bonds in each account, largest first. */
export function accountBalances(
  stocks: { symbol: string; quantity: number; lastPrice?: number }[],
  lotsBySymbol: Record<string, Lots | undefined>,
  fixedIncomeByAccount: Record<string, number>
): { name: string; value: number }[] {
  const totals = new Map<string, { name: string; value: number }>();
  const add = (account: string | undefined, value: number) => {
    if (!Number.isFinite(value) || Math.abs(value) < 0.005) return;
    const name = displayAccount(account);
    const row = totals.get(name.toLowerCase()) ?? { name, value: 0 };
    row.value += value;
    totals.set(name.toLowerCase(), row);
  };
  for (const s of stocks) {
    if (isCashSymbol(s.symbol)) continue;
    for (const lot of lotsBySymbol[s.symbol]?.open ?? []) add(lot.account, lot.quantity * (s.lastPrice ?? 0));
  }
  for (const [account, value] of Object.entries(cashByAccount(lotsBySymbol["$CASH"] as CashLotBundle | undefined))) add(account, value);
  for (const [account, value] of Object.entries(fixedIncomeByAccount)) add(account, value);
  return [...totals.values()].sort((a, b) => b.value - a.value);
}
