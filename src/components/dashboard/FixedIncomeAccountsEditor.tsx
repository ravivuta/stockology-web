"use client";

import { useMemo, useState } from "react";
import { usePortfolioStore } from "@/store/portfolioStore";
import { cashByAccount, knownCashAccounts, preferredAccountLabel, CASH_SYMBOL } from "@/lib/cash-accounts";
import { loadSavedProfiles } from "@/lib/account-profiles";
import { fixedIncomeAmountForAccount } from "@/lib/fixed-income-accounts";
import { snapshotSaveBlockReason } from "@/lib/portfolio-cloud-sync";
import { flushCurrentPortfolioSnapshotNow } from "@/lib/portfolio-snapshot-client";
import { formatWholeCurrency } from "@/lib/numberFormat";
import { appCtaButton } from "@/lib/appCtaClasses";
import { fieldInputClass } from "@/lib/field-input";

export function FixedIncomeAccountsEditor({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const stocks = usePortfolioStore((s) => s.stocks);
  const lotsBySymbol = usePortfolioStore((s) => s.lotsBySymbol);
  const fixedIncomeByAccount = usePortfolioStore((s) => s.fixedIncomeByAccount);
  const applyFixedIncomeLotsEdit = usePortfolioStore((s) => s.applyFixedIncomeLotsEdit);
  const recalc = usePortfolioStore((s) => s.recalcMetrics);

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
    remember("Default Account");
    return [...names.values()].sort((a, b) => a.localeCompare(b));
  }, [lotsBySymbol, stocks, fixedIncomeByAccount]);

  const [drafts, setDrafts] = useState<Record<string, string> | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const values = drafts ?? Object.fromEntries(
    accounts.map((account) => {
      const amount = fixedIncomeAmountForAccount(fixedIncomeByAccount, account);
      return [account, amount > 0.005 ? String(Math.trunc(amount)) : ""];
    })
  );

  const total = accounts.reduce((sum, account) => {
    const n = parseFloat(String(values[account] ?? "0").replace(/,/g, "").replace(/\$/g, ""));
    return sum + (Number.isFinite(n) && n > 0 ? n : 0);
  }, 0);

  if (!open) return null;

  function parseAmount(raw: string): number {
    const n = parseFloat(raw.replace(/,/g, "").replace(/\$/g, "").trim());
    return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
  }

  function snapshotFailureText(reason: string | null): string | null {
    if (reason === "prices-not-loaded") return "quotes are not loaded yet";
    if (reason === "empty") return "the portfolio looked empty";
    if (reason === "negative-total") return "the portfolio total was negative";
    if (reason === "negative-cash") return "cash was too far below zero";
    if (reason === "negative-limits") return "a holding limit was invalid";
    return reason;
  }

  async function save() {
    const amounts: Record<string, number> = {};
    for (const account of accounts) {
      amounts[account] = parseAmount(values[account] ?? "0");
    }
    setSaving(true);
    setSaveError(null);
    applyFixedIncomeLotsEdit(amounts);
    recalc({ shouldRecalculateLimits: false, recordMutation: false });
    const saved = await flushCurrentPortfolioSnapshotNow(true);
    if (saved.error || saved.skipped) {
      const state = usePortfolioStore.getState();
      const reason =
        saved.error?.message ??
        snapshotSaveBlockReason({
          cashBalance: state.cashBalance,
          fixedIncomeByAccount: state.fixedIncomeByAccount,
          stocks: state.stocks,
          lotsBySymbol: state.lotsBySymbol,
        });
      const detail = snapshotFailureText(reason)?.replace(/\.$/, "");
      setSaving(false);
      setSaveError(
        detail
          ? `Fixed income is updated on this device, but the snapshot was not saved: ${detail}.`
          : "Fixed income is updated on this device, but the snapshot was not saved."
      );
      return;
    }
    setSaving(false);
    setDrafts(null);
    onClose();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-labelledby="fixed-income-editor-title">
      <div className="w-full max-w-md rounded-xl border border-border bg-elevated p-5 shadow-xl">
        <h2 id="fixed-income-editor-title" className="text-base font-semibold text-foreground">Edit fixed income</h2>
        <p className="mt-1 text-[11px] leading-relaxed text-subtle">
          Edit fixed-income balances by account (bonds, T-bills, CDs).
        </p>
        <div className="mt-4 space-y-3">
          {accounts.map((account) => (
            <label key={account} className="flex items-center gap-3 text-sm">
              <span className="min-w-0 flex-1 truncate text-foreground">{account}</span>
              <input
                value={values[account] ?? ""}
                placeholder="0"
                onFocus={() => {
                  if (parseAmount(values[account] ?? "") === 0) {
                    setDrafts({ ...values, [account]: "" });
                  }
                }}
                onChange={(e) => setDrafts({ ...values, [account]: e.target.value })}
                inputMode="decimal"
                className={`${fieldInputClass} w-32 rounded-lg px-2.5 py-1.5 text-right text-sm tabular-nums`}
                aria-label={`${account} fixed income`}
              />
            </label>
          ))}
        </div>
        <div className="mt-4 flex items-center justify-between border-t border-border/80 pt-3 text-sm">
          <span className="font-semibold text-foreground">Total</span>
          <span className="tabular-nums font-semibold text-[color:#0f9aa7]">{formatWholeCurrency(total)}</span>
        </div>
        {saveError ? <p className="mt-3 text-sm text-error">{saveError}</p> : null}
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => {
              setDrafts(null);
              setSaveError(null);
              onClose();
            }}
            className="rounded-lg border border-border bg-background px-3 py-1.5 text-sm text-subtle hover:text-foreground"
          >
            Cancel
          </button>
          <button type="button" onClick={() => void save()} disabled={saving} className={appCtaButton("px-3 py-1.5 text-sm")}>
            {saving ? "Saving..." : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}
