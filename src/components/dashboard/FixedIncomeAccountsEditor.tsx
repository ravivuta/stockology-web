"use client";

import { useMemo, useState } from "react";
import { usePortfolioStore } from "@/store/portfolioStore";
import { cashByAccount, displayAccount, knownCashAccounts, preferredAccountLabel, CASH_SYMBOL } from "@/lib/cash-accounts";
import { loadSavedProfiles } from "@/lib/account-profiles";
import { formatCurrency } from "@/lib/numberFormat";
import { fixedIncomeAmountForAccount } from "@/lib/fixed-income-accounts";
import { flushCurrentPortfolioSnapshotNow } from "@/lib/portfolio-snapshot-client";
import { AccountAmountsEditor } from "@/components/dashboard/AccountAmountsEditor";

export function FixedIncomeAccountsEditor({ open, onClose }: { open: boolean; onClose: () => void }) {
  const stocks = usePortfolioStore((s) => s.stocks);
  const lotsBySymbol = usePortfolioStore((s) => s.lotsBySymbol);
  const fixedIncomeByAccount = usePortfolioStore((s) => s.fixedIncomeByAccount);
  const applyFixedIncomeLotsEdit = usePortfolioStore((s) => s.applyFixedIncomeLotsEdit);
  const recalc = usePortfolioStore((s) => s.recalcMetrics);
  const [moveCash, setMoveCash] = useState(false);

  const accounts = useMemo(() => {
    const names = new Map<string, string>();
    const remember = (account: string) => {
      const key = account.trim().toLowerCase();
      if (!key) return;
      names.set(key, preferredAccountLabel(names.get(key), account));
    };
    for (const account of knownCashAccounts(lotsBySymbol, stocks.map((stock) => stock.symbol))) remember(account);
    for (const account of Object.keys(cashByAccount(lotsBySymbol[CASH_SYMBOL]))) remember(account);
    for (const account of Object.keys(fixedIncomeByAccount)) remember(account);
    for (const profile of loadSavedProfiles()) remember(profile.name);
    return [...names.values()].sort((a, b) => a.localeCompare(b));
  }, [lotsBySymbol, stocks, fixedIncomeByAccount]);

  return (
    <AccountAmountsEditor
      open={open}
      onClose={() => {
        setMoveCash(false);
        onClose();
      }}
      title="Edit bonds and CDs"
      note="Bonds, T-bills and CDs held in each account."
      subject="Bonds and CDs are"
      accounts={accounts}
      amountFor={(account) => fixedIncomeAmountForAccount(fixedIncomeByAccount, account)}
      option={{
        label: "Deduct from existing cash",
        note: moveCash
          ? "Increases are paid from that account’s cash, and decreases go back into its cash."
          : "Cash stays the same. The change is recorded as money added to or taken out of your portfolio.",
        checked: moveCash,
        onChange: setMoveCash,
      }}
      check={(amounts) => {
        if (!moveCash) return null;
        const cash = Object.entries(cashByAccount(lotsBySymbol[CASH_SYMBOL]));
        const unsplit = cash.length === 0 ? usePortfolioStore.getState().cashBalance : 0;
        for (const [account, amount] of Object.entries(amounts)) {
          const added = amount - fixedIncomeAmountForAccount(fixedIncomeByAccount, account);
          const available = unsplit || (cash.find(([name]) => displayAccount(name).toLowerCase() === displayAccount(account).toLowerCase())?.[1] ?? 0);
          if (added > 0.005 && added > available + 0.005) return `${account} only has ${formatCurrency(available)} in cash. Uncheck “Deduct from existing cash” to save without moving cash.`;
        }
        return null;
      }}
      onSave={(amounts) => {
        applyFixedIncomeLotsEdit(amounts, { adjustCash: moveCash });
        recalc({ shouldRecalculateLimits: false });
        return flushCurrentPortfolioSnapshotNow(true);
      }}
    />
  );
}
