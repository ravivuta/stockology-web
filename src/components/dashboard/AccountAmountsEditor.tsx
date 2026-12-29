"use client";

import { useState } from "react";
import { usePortfolioStore } from "@/store/portfolioStore";
import { snapshotSaveBlockReason } from "@/lib/portfolio-cloud-sync";
import { formatWholeCurrency } from "@/lib/numberFormat";
import { AppModal } from "@/components/ui/AppModal";
import { Button } from "@/components/ui/kit";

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

/** One amount per account. `onSave` applies the edit and returns the result of the cloud save. */
export function AccountAmountsEditor({
  open,
  onClose,
  title,
  note,
  subject,
  accounts,
  amountFor,
  check,
  option,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  note: string;
  /** Starts the failure message, such as "Cash is". */
  subject: string;
  accounts: string[];
  amountFor: (account: string) => number;
  /** Says why these amounts can't be saved, or null. */
  check?: (amounts: Record<string, number>) => string | null;
  /** An extra choice shown under the accounts; changing it clears a save error. */
  option?: { label: string; note: string; checked: boolean; onChange: (checked: boolean) => void };
  onSave: (amounts: Record<string, number>) => Promise<{ error?: { message: string } | null; skipped?: boolean }>;
}) {
  const [drafts, setDrafts] = useState<Record<string, string> | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const shownAmount = (account: string) => (amountFor(account) > 0.005 ? String(Math.trunc(amountFor(account))) : "");
  const values = drafts ?? Object.fromEntries(accounts.map((account) => [account, shownAmount(account)]));
  const total = accounts.reduce((sum, account) => sum + parseAmount(values[account] ?? ""), 0);

  function close() {
    if (saving) return;
    setDrafts(null);
    setSaveError(null);
    onClose();
  }

  async function save() {
    // Only whole dollars are shown, so an account nobody touched keeps its cents.
    const amounts = Object.fromEntries(
      accounts.map((account) => [account, values[account] === shownAmount(account) ? amountFor(account) : parseAmount(values[account] ?? "0")])
    );
    const problem = check?.(amounts) ?? null;
    setSaveError(problem);
    if (problem) return;
    setSaving(true);
    const saved = await onSave(amounts);
    setSaving(false);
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
      setSaveError(`${subject} updated on this device, but the snapshot was not saved${detail ? `: ${detail}` : ""}.`);
      return;
    }
    setDrafts(null);
    onClose();
  }

  return (
    <AppModal open={open} onClose={close} title={title} stagger={false}>
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          <p className="text-sm text-subtle">{note}</p>
          <div className="mt-4 space-y-3">
            {accounts.map((account) => (
              <label key={account} className="flex items-center gap-4 text-[15px]">
                <span className="min-w-0 flex-1 truncate" title={account}>
                  {account}
                </span>
                <span className="relative">
                  <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-subtle" aria-hidden="true">
                    $
                  </span>
                  <input
                    value={values[account] ?? ""}
                    placeholder="0"
                    onFocus={() => {
                      if (parseAmount(values[account] ?? "") === 0) setDrafts({ ...values, [account]: "" });
                    }}
                    onChange={(e) => setDrafts({ ...values, [account]: e.target.value })}
                    inputMode="decimal"
                    className="field-input w-36 text-right"
                  />
                </span>
              </label>
            ))}
          </div>
          {option ? (
            <label className="mt-5 flex cursor-pointer items-start gap-3 border-t border-border pt-4">
              <input
                type="checkbox"
                className="mt-0.5 h-5 w-5 shrink-0 accent-primary"
                checked={option.checked}
                disabled={saving}
                onChange={(e) => {
                  setSaveError(null);
                  option.onChange(e.target.checked);
                }}
              />
              <span className="min-w-0">
                <span className="block text-[15px]">{option.label}</span>
                <span className="mt-0.5 block text-sm text-subtle">{option.note}</span>
              </span>
            </label>
          ) : null}
        </div>
        <div className="border-t border-border px-6 py-4">
          <p className="flex justify-between text-[15px] font-semibold">
            <span>Total</span>
            <span aria-live="polite">{formatWholeCurrency(total)}</span>
          </p>
          {saveError ? (
            <p role="alert" className="mt-3 text-sm text-error">
              {saveError}
            </p>
          ) : null}
          <div className="mt-4 flex justify-end gap-2">
            <Button look="quiet" onClick={close} disabled={saving}>
              Cancel
            </Button>
            <Button look="primary" type="submit" disabled={saving}>
              {saving ? "Saving…" : "Save"}
            </Button>
          </div>
        </div>
      </form>
    </AppModal>
  );
}
