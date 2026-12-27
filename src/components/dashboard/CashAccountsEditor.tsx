"use client";

import { useMemo, useRef } from "react";
import { usePortfolioStore } from "@/store/portfolioStore";
import { cashByAccount, displayAccount, knownCashAccounts, preferredAccountLabel, CASH_SYMBOL } from "@/lib/cash-accounts";
import { loadSavedProfiles } from "@/lib/account-profiles";
import { recordExternalCashFlow } from "@/lib/external-cash-flows";
import { flushCurrentPortfolioSnapshotNow } from "@/lib/portfolio-snapshot-client";
import { AccountAmountsEditor } from "@/components/dashboard/AccountAmountsEditor";

export function CashAccountsEditor({ open, onClose }: { open: boolean; onClose: () => void }) {
  const stocks = usePortfolioStore((s) => s.stocks);
  const lotsBySymbol = usePortfolioStore((s) => s.lotsBySymbol);
  const applyCashLotsEdit = usePortfolioStore((s) => s.applyCashLotsEdit);
  const recalc = usePortfolioStore((s) => s.recalcMetrics);

  const accounts = useMemo(() => {
    const names = new Map<string, string>();
    const remember = (account: string) => {
      const key = displayAccount(account).toLowerCase();
      if (!key) return;
      names.set(key, preferredAccountLabel(names.get(key), account));
    };
    for (const account of knownCashAccounts(lotsBySymbol, stocks.map((stock) => stock.symbol))) {
      remember(account);
    }
    for (const profile of loadSavedProfiles()) remember(profile.name);
    return [...names.values()].sort((a, b) => {
      if (a === "Default Account") return 1;
      if (b === "Default Account") return -1;
      return a.localeCompare(b);
    });
  }, [lotsBySymbol, stocks]);
  const startingCash = useMemo(() => cashByAccount(lotsBySymbol[CASH_SYMBOL]), [lotsBySymbol]);

  // Cash before the first try, so a retry after a failed save still logs the whole deposit.
  const cashBefore = useRef<number | null>(null);

  return (
    <AccountAmountsEditor
      open={open}
      onClose={onClose}
      title="Edit cash"
      note="Moving cash between accounts is not a deposit or withdrawal. A change in the total is."
      subject="Cash is"
      accounts={accounts}
      amountFor={(account) => {
        const key = displayAccount(account).toLowerCase();
        return startingCash[account] ?? Object.entries(startingCash).find(([name]) => displayAccount(name).toLowerCase() === key)?.[1] ?? 0;
      }}
      onSave={async (amounts) => {
        const result = applyCashLotsEdit(amounts);
        const previousCash = (cashBefore.current ??= result.previousCash);
        recalc();
        const saved = await flushCurrentPortfolioSnapshotNow(true);
        if (saved.error || saved.skipped) return saved;
        cashBefore.current = null;
        const delta = result.nextCash - previousCash;
        if (Math.abs(delta) >= 0.005) {
          await recordExternalCashFlow({
            amount: delta,
            source: "web_home_cash_edit",
            balanceBefore: previousCash,
            balanceAfter: result.nextCash,
          });
        }
        return saved;
      }}
    />
  );
}
