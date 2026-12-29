"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { syncStocksPmAuthUser } from "@/lib/stocks-pm-account";
import { usePortfolioStore } from "@/store/portfolioStore";
import { useSubscriptionGate } from "@/hooks/useSubscriptionGate";
import { activeHoldingAccountNames, cashByAccount, hasCashLots, displayAccount, isCashSymbol, CASH_SYMBOL } from "@/lib/cash-accounts";
import { deduplicatedProfiles, loadSavedProfiles, upsertProfile } from "@/lib/account-profiles";
import { isValidTicker } from "@/lib/csvPortfolio";
import { queueCapitalFlow } from "@/lib/pending-capital-flows";
import { isFixedIncomeSymbol } from "@/lib/fixed-income-accounts";
import { etfsToRemoveToMeetCap, shortlistCapacityDiagnostics } from "@/lib/ios-recommendation";
import { formatCurrency } from "@/lib/numberFormat";
import { flushCurrentPortfolioSnapshotNow } from "@/lib/portfolio-snapshot-client";
import { hasPremiumFeatureAccess, trackedStockLimit, trackedStockLimitMessage } from "@/lib/subscription-limits";
import { withAppBasePath } from "@/lib/base-path";
import { cn } from "@/lib/utils";
import { AppModal } from "@/components/ui/AppModal";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { Button, Field, Segmented, Switch } from "@/components/ui/kit";

type AssetKind = "stock" | "cash" | "fixedIncome";
type AddAssetMode = "full" | "stockOnly";
const PROFILE_PROMPT = "__pick__";
const NEW_PROFILE = "__new__";

type PendingEtfConfirmation = {
  sym: string;
  exists: boolean;
  hasTrade: boolean;
  qty: number;
  price: number;
  tradeDate: string;
  accountName: string;
  retirementFlag: boolean | null;
  current: ReturnType<typeof shortlistCapacityDiagnostics>;
  projected: ReturnType<typeof shortlistCapacityDiagnostics>;
};

const RETURN_RATE_KEY = "fixedIncomeReturnRateByAccount.v1";

function todayInputDate(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

function parseAmount(raw: string): number {
  const n = parseFloat(raw.replace(/,/g, "").replace(/\$/g, "").trim());
  return Number.isFinite(n) ? n : Number.NaN;
}

function rememberReturnRate(account: string, rate: number) {
  try {
    const current = JSON.parse(localStorage.getItem(RETURN_RATE_KEY) ?? "{}") as Record<string, number>;
    current[account] = rate;
    localStorage.setItem(RETURN_RATE_KEY, JSON.stringify(current));
  } catch {
    /* local preference only */
  }
}

export function AddAssetForm({
  idPrefix,
  mode = "full",
  onAdded,
}: {
  idPrefix: string;
  mode?: AddAssetMode;
  onAdded?: (symbol: string) => void;
}) {
  const stocks = usePortfolioStore((s) => s.stocks);
  const portfolioSize = usePortfolioStore((s) => s.portfolioSize);
  const limitWatchlistSize = usePortfolioStore((s) => s.limitWatchlistSize);
  const enableRiskFilter = usePortfolioStore((s) => s.enableRiskFilter);
  const guideEtfShareByRisk = usePortfolioStore((s) => s.guideEtfShareByRisk);
  const etfShareMinPctLow = usePortfolioStore((s) => s.etfShareMinPctLow);
  const etfShareMaxPctLow = usePortfolioStore((s) => s.etfShareMaxPctLow);
  const etfShareMinPctMedium = usePortfolioStore((s) => s.etfShareMinPctMedium);
  const etfShareMaxPctMedium = usePortfolioStore((s) => s.etfShareMaxPctMedium);
  const etfShareMinPctHigh = usePortfolioStore((s) => s.etfShareMinPctHigh);
  const etfShareMaxPctHigh = usePortfolioStore((s) => s.etfShareMaxPctHigh);
  const riskAppetite = usePortfolioStore((s) => s.riskAppetite);
  const lotsBySymbol = usePortfolioStore((s) => s.lotsBySymbol);
  const fixedIncomeByAccount = usePortfolioStore((s) => s.fixedIncomeByAccount);
  const addStock = usePortfolioStore((s) => s.addStock);
  const recordTrade = usePortfolioStore((s) => s.recordTrade);
  const applyCashLotsEdit = usePortfolioStore((s) => s.applyCashLotsEdit);
  const applyFixedIncomeLotsEdit = usePortfolioStore((s) => s.applyFixedIncomeLotsEdit);
  const recalc = usePortfolioStore((s) => s.recalcMetrics);

  const [userId, setUserId] = useState<string | undefined>();
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const { row } = useSubscriptionGate(userId);
  const [kind, setKind] = useState<AssetKind>("stock");
  const [symbol, setSymbol] = useState("");
  const [quantity, setQuantity] = useState("");
  const [averageCost, setAverageCost] = useState("");
  const [tradeDate, setTradeDate] = useState(todayInputDate);
  const [profileChoice, setProfileChoice] = useState(PROFILE_PROMPT);
  const [newAccount, setNewAccount] = useState("");
  const [accountType, setAccountType] = useState<"unknown" | "retirement" | "taxable">("unknown");
  const [amountText, setAmountText] = useState("");
  const [returnRateText, setReturnRateText] = useState("");
  const [deductFromCash, setDeductFromCash] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [pendingEtfConfirmation, setPendingEtfConfirmation] = useState<PendingEtfConfirmation | null>(null);

  useEffect(() => {
    if (mode === "stockOnly") {
      setKind("stock");
    }
  }, [mode]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const supabase = createClient();
      const { data } = await supabase.auth.getUser();
      const uid = data.user?.id;
      if (!uid || cancelled) return;
      if (!cancelled) setAccountEmail(data.user?.email ?? null);
      const resolved = await syncStocksPmAuthUser(supabase, uid);
      if (!cancelled) setUserId(resolved);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const accounts = useMemo(() => {
    const holdingNames = activeHoldingAccountNames(lotsBySymbol, fixedIncomeByAccount);
    return deduplicatedProfiles(loadSavedProfiles(), holdingNames).map((profile) => profile.name);
  }, [fixedIncomeByAccount, lotsBySymbol]);

  const accountName = profileChoice === NEW_PROFILE ? newAccount.trim() : profileChoice === PROFILE_PROMPT ? "" : profileChoice;
  const retirementFlag = accountType === "retirement" ? true : accountType === "taxable" ? false : null;

  function resolveAccountProfileName(rawName: string, retirement: boolean | null = retirementFlag): string {
    return upsertProfile(rawName, retirement, accounts);
  }

  function resetStockFields() {
    setSymbol("");
    setQuantity("");
    setAverageCost("");
    setTradeDate(todayInputDate());
  }

  async function preflightETFClassification(sym: string): Promise<boolean | null> {
    const existing = stocks.find((stock) => stock.symbol.toUpperCase() === sym);
    if (typeof existing?.isETF === "boolean") return existing.isETF;

    const supabase = createClient();
    const { data, error: lookupError } = await supabase
      .from("ticker_data")
      .select("is_etf")
      .eq("symbol", sym)
      .maybeSingle();
    if (lookupError) {
      console.warn("ETF preflight lookup failed:", lookupError.message);
      return null;
    }
    if (data?.is_etf === true) return true;
    if (data?.is_etf === false) return false;
    return null;
  }

  async function executeStockAdd(args: {
    sym: string;
    exists: boolean;
    hasTrade: boolean;
    qty: number;
    price: number;
    tradeDate: string;
    accountName: string;
    retirementFlag: boolean | null;
    isETF?: boolean;
  }) {
    const { sym, exists, hasTrade, qty, price, tradeDate, accountName, retirementFlag, isETF } = args;
    const canonicalAccountName = resolveAccountProfileName(accountName, retirementFlag);
    setSaving(true);
    if (!exists) {
      addStock({
        symbol: sym,
        quantity: 0,
        averageCost: 0,
        lastPrice: hasTrade ? price : 0,
        pendingOptimization: true,
        isETF,
      });
    }
    if (hasTrade) {
      recordTrade(sym, "BUY", qty, price, tradeDate, {
        account: canonicalAccountName,
        isRetirementAccount: retirementFlag,
        payFromCash: deductFromCash,
      });
    }
    recalc();
    await flushCurrentPortfolioSnapshotNow(true);
    setSaving(false);
    setStatus(hasTrade ? `Added ${qty} ${sym} at ${formatCurrency(price)}.` : `Added ${sym}.`);
    resetStockFields();
    onAdded?.(sym);
  }

  async function submitStock() {
    const sym = symbol.trim().toUpperCase();
    if (!isValidTicker(sym)) {
      setError("Enter a valid symbol.");
      return;
    }
    const qtyRaw = quantity.trim();
    const priceRaw = averageCost.trim();
    const hasQty = qtyRaw.length > 0;
    const hasPrice = priceRaw.length > 0;
    if (mode === "full") {
      if (!hasQty || !hasPrice) {
        setError("Enter shares and average cost.");
        return;
      }
    } else if (hasQty !== hasPrice) {
      setError("Enter both shares and average cost, or leave both empty.");
      return;
    }
    const qty = hasQty ? parseAmount(qtyRaw) : 0;
    const price = hasPrice ? parseAmount(priceRaw) : 0;
    if (hasQty && (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price <= 0)) {
      setError("Shares and average cost must be more than 0.");
      return;
    }
    if (mode === "full" || hasQty) {
      if (profileChoice === PROFILE_PROMPT) {
        setError("Choose an account.");
        return;
      }
      if (!accountName) {
        setError("Enter an account name.");
        return;
      }
      if (retirementFlag == null) {
        setError("Choose taxable or retirement.");
        return;
      }
    }

    const tracked = stocks.filter((stock) => !isCashSymbol(stock.symbol) && !isFixedIncomeSymbol(stock.symbol));
    const exists = tracked.some((stock) => stock.symbol.toUpperCase() === sym);
    if (!exists && tracked.length >= trackedStockLimit(row ?? null, accountEmail)) {
      setError(trackedStockLimitMessage(tracked.length, row ?? null, accountEmail));
      return;
    }

    const hasTrade = mode === "full" || hasQty;
    const isEtf = !exists ? await preflightETFClassification(sym) : undefined;
    if (!exists && limitWatchlistSize) {
      if (isEtf === true) {
        const etfShareGuidance = {
          etfShareMinPctLow,
          etfShareMaxPctLow,
          etfShareMinPctMedium,
          etfShareMaxPctMedium,
          etfShareMinPctHigh,
          etfShareMaxPctHigh,
        };
        const current = shortlistCapacityDiagnostics(stocks, {
          limitWatchlistSize,
          enableRiskFilter,
          riskAppetite,
          portfolioSize,
          guideEtfShareByRisk,
          ...etfShareGuidance,
        }, {
          additionalETFCount: 0,
        });
        const projected = shortlistCapacityDiagnostics(stocks, {
          limitWatchlistSize,
          enableRiskFilter,
          riskAppetite,
          portfolioSize,
          guideEtfShareByRisk,
          ...etfShareGuidance,
        }, {
          additionalETFCount: 1,
        });
        const shouldConfirmEtfAdd =
          projected.targetStockSlots === 0 ||
          projected.alertLevel === "warning" ||
          projected.alertLevel === "critical" ||
          projected.isAboveETFMaximumRange;
        if (shouldConfirmEtfAdd) {
          setPendingEtfConfirmation({
            sym,
            exists,
            hasTrade,
            qty,
            price,
            tradeDate,
            accountName,
            retirementFlag,
            current,
            projected,
          });
          return;
        }
      }
    }

    await executeStockAdd({
      sym,
      exists,
      hasTrade,
      qty,
      price,
      tradeDate,
      accountName,
      retirementFlag,
      isETF: isEtf === true ? true : isEtf === false ? false : undefined,
    });
  }

  async function submitCashLike() {
    const amount = parseAmount(amountText);
    if (!Number.isFinite(amount) || amount <= 0) {
      setError("Enter an amount above 0.");
      return;
    }
    if (profileChoice === PROFILE_PROMPT) {
      setError("Choose an account.");
      return;
    }
    if (!accountName) {
      setError("Enter an account name.");
      return;
    }
    if (accountType === "unknown") {
      setError("Choose taxable or retirement.");
      return;
    }
    const canonicalAccountName = resolveAccountProfileName(accountName);
    const cash = cashByAccount(lotsBySymbol[CASH_SYMBOL]);
    const storedCash = usePortfolioStore.getState().cashBalance;
    // Cash saved without an account split goes to the account being used here.
    if (!hasCashLots(lotsBySymbol[CASH_SYMBOL]) && storedCash > 0.005) cash[canonicalAccountName] = storedCash;
    const matched = Object.entries(cash).find(
      ([name]) => displayAccount(name).toLowerCase() === canonicalAccountName.toLowerCase()
    );
    const cashKey = matched?.[0] ?? canonicalAccountName;
    const available = matched?.[1] ?? 0;

    if (kind === "fixedIncome") {
      if (!returnRateText.trim()) {
        setError("Enter the return you expect.");
        return;
      }
      const rate = parseAmount(returnRateText);
      if (!Number.isFinite(rate) || rate < 0) {
        setError("The return must be 0 or higher.");
        return;
      }
      if (deductFromCash && available + 0.0001 < amount) {
        setError(`${canonicalAccountName} only has ${formatCurrency(available)} in cash.`);
        return;
      }
      const nextFixed = { ...fixedIncomeByAccount };
      const existingFixed = Object.entries(nextFixed).find(
        ([name]) => displayAccount(name).toLowerCase() === canonicalAccountName.toLowerCase()
      );
      const fixedKey = existingFixed?.[0] ?? canonicalAccountName;
      nextFixed[fixedKey] = (existingFixed?.[1] ?? 0) + amount;
      setSaving(true);
      applyFixedIncomeLotsEdit(nextFixed, { adjustCash: deductFromCash });
      rememberReturnRate(canonicalAccountName, rate);
      recalc();
      await flushCurrentPortfolioSnapshotNow(true);
      setSaving(false);
      setStatus(
        deductFromCash
          ? `Moved ${formatCurrency(amount)} from cash to bonds in ${canonicalAccountName}.`
          : `Added ${formatCurrency(amount)} in bonds to ${canonicalAccountName}.`
      );
      setAmountText("");
      setReturnRateText("");
      return;
    }

    const nextCash = { ...cash };
    nextCash[cashKey] = available + amount;
    setSaving(true);
    const result = applyCashLotsEdit(nextCash);
    queueCapitalFlow({
      amount: result.nextCash - result.previousCash,
      source: "add_cash",
      balanceBefore: result.previousCash,
      balanceAfter: result.nextCash,
    });
    recalc();
    await flushCurrentPortfolioSnapshotNow(true);
    setSaving(false);
    setStatus(`Added ${formatCurrency(amount)} cash to ${canonicalAccountName}.`);
    setAmountText("");
  }

  // Held from the first press: looking up a new symbol takes a moment before "Saving" shows.
  const submitting = useRef(false);
  async function submit() {
    if (submitting.current) return;
    submitting.current = true;
    setError(null);
    setStatus(null);
    try {
      if (mode === "stockOnly" || kind === "stock") await submitStock();
      else await submitCashLike();
    } finally {
      submitting.current = false;
    }
  }

  const stockSymbol = symbol.trim().toUpperCase();
  const stockQty = parseAmount(quantity.trim());
  const stockPrice = parseAmount(averageCost.trim());
  const stockAccountReady =
    profileChoice !== PROFILE_PROMPT &&
    (profileChoice !== NEW_PROFILE || newAccount.trim().length > 0);
  const stockFormReady =
    mode === "stockOnly"
      ? stockSymbol.length > 0
      : stockSymbol.length > 0 &&
        Number.isFinite(stockQty) &&
        stockQty > 0 &&
        Number.isFinite(stockPrice) &&
        stockPrice > 0 &&
        stockAccountReady &&
        accountType !== "unknown";
  const cashLikeAccountReady =
    profileChoice !== PROFILE_PROMPT &&
    (profileChoice !== NEW_PROFILE || newAccount.trim().length > 0) &&
    accountType !== "unknown";
  const fixedIncomeRate = parseAmount(returnRateText.trim());
  const cashLikeFormReady =
    kind === "cash"
      ? parseAmount(amountText) > 0 && cashLikeAccountReady
      : parseAmount(amountText) > 0 &&
        cashLikeAccountReady &&
        returnRateText.trim().length > 0 &&
        Number.isFinite(fixedIncomeRate) &&
        fixedIncomeRate >= 0;
  const isSubmitDisabled =
    saving || (kind === "stock" ? !stockFormReady : !cashLikeFormReady);

  const isStock = mode === "stockOnly" || kind === "stock";

  return (
    <form
      className="flex min-h-0 w-full flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        if (!isSubmitDisabled) void submit();
      }}
    >
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
        {mode === "full" ? (
          <Segmented
            label="What are you adding?"
            className="-ml-1"
            options={[
              { value: "stock", label: "Stock or ETF" },
              { value: "cash", label: "Cash" },
              { value: "fixedIncome", label: "Bonds" },
            ]}
            value={kind}
            onChange={(value) => {
              setKind(value);
              setError(null);
            }}
          />
        ) : null}

        {isStock ? (
          <>
            <Field
              label="Symbol"
              note="The ticker of a stock or ETF listed in the US, not the company name."
              name={`${idPrefix}-symbol`}
              value={symbol}
              onChange={(e) => setSymbol(e.target.value.toUpperCase())}
              placeholder="AAPL"
              autoComplete="off"
              spellCheck={false}
            />
            {mode === "full" ? (
              <div className="grid gap-x-4 gap-y-5 sm:grid-cols-3">
                <Field label="Shares" value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder="0" inputMode="decimal" autoComplete="off" />
                <Field label="Average cost" value={averageCost} onChange={(e) => setAverageCost(e.target.value)} placeholder="0.00" inputMode="decimal" autoComplete="off" />
                <Field label="Date bought" type="date" value={tradeDate} onChange={(e) => setTradeDate(e.target.value)} />
                <div className="sm:col-span-3">
                  <Switch
                    checked={deductFromCash}
                    onChange={setDeductFromCash}
                    label="Pay from cash in this account"
                    note="Turn off if the money came from somewhere else."
                  />
                </div>
              </div>
            ) : null}
          </>
        ) : (
          <div className={cn("grid gap-x-4 gap-y-5", kind === "fixedIncome" && "sm:grid-cols-2")}>
            <Field label={kind === "cash" ? "Amount" : "Amount invested"} value={amountText} onChange={(e) => setAmountText(e.target.value)} placeholder="0" inputMode="decimal" autoComplete="off" />
            {kind === "fixedIncome" ? (
              <>
                <Field label="Expected return, % a year" value={returnRateText} onChange={(e) => setReturnRateText(e.target.value)} placeholder="4.8" inputMode="decimal" autoComplete="off" />
                <div className="sm:col-span-2">
                  <Switch
                    checked={deductFromCash}
                    onChange={setDeductFromCash}
                    label="Pay from cash in this account"
                    note="Turn off if the money came from somewhere else."
                  />
                </div>
              </>
            ) : null}
          </div>
        )}

        {mode === "full" ? (
          <div className="grid gap-x-4 gap-y-5 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1.5 block text-sm leading-[1.4rem] text-subtle">Account</span>
              <select value={profileChoice} onChange={(e) => setProfileChoice(e.target.value)} className="field-input w-full">
                <option value={PROFILE_PROMPT}>Choose an account</option>
                {accounts.map((account) => (
                  <option key={account} value={account}>
                    {account}
                  </option>
                ))}
                <option value={NEW_PROFILE}>New account</option>
              </select>
            </label>
            <label className="block">
              <span className="mb-1.5 block text-sm leading-[1.4rem] text-subtle">Account type</span>
              <select value={accountType} onChange={(e) => setAccountType(e.target.value as typeof accountType)} className="field-input w-full">
                <option value="unknown">Choose a type</option>
                <option value="taxable">Taxable</option>
                <option value="retirement">Retirement</option>
              </select>
            </label>
            {profileChoice === NEW_PROFILE ? (
              <Field className="page-in sm:col-span-2" label="New account name" value={newAccount} onChange={(e) => setNewAccount(e.target.value)} placeholder="Brokerage, IRA, 401(k)" autoComplete="off" />
            ) : null}
          </div>
        ) : null}

        {!hasPremiumFeatureAccess(row ?? null, accountEmail) && isStock ? (
          <p className="text-sm text-subtle">
            The free version follows up to 25 companies.{" "}
            <Link href={withAppBasePath("/billing/start?next=/portfolio")} className="font-medium text-primary underline-offset-4 hover:underline">
              Subscribe
            </Link>{" "}
            to follow 200.
          </p>
        ) : null}
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-end gap-x-4 gap-y-3 border-t border-border px-6 py-4">
        <p role={error ? "alert" : "status"} className={cn("min-w-0 flex-1 basis-48 text-sm", error ? "text-error" : "text-primary")}>
          {error ?? status}
        </p>
        <Button look="primary" type="submit" disabled={isSubmitDisabled}>
          {saving ? "Saving…" : isStock ? (mode === "full" ? "Add holding" : "Add symbol") : kind === "cash" ? "Add cash" : "Add bonds"}
        </Button>
      </div>

      <ConfirmModal
        open={pendingEtfConfirmation != null}
        onClose={() => setPendingEtfConfirmation(null)}
        onConfirm={() => {
          const pending = pendingEtfConfirmation;
          if (!pending) return;
          void executeStockAdd({
            sym: pending.sym,
            exists: pending.exists,
            hasTrade: pending.hasTrade,
            qty: pending.qty,
            price: pending.price,
            tradeDate: pending.tradeDate,
            accountName: pending.accountName,
            retirementFlag: pending.retirementFlag,
            isETF: true,
          });
          setPendingEtfConfirmation(null);
        }}
        title="This looks like an ETF"
        confirmLabel="Add ETF"
        cancelLabel="Cancel"
        description={
          pendingEtfConfirmation ? (
            <span>
              {(() => {
                const hasMaterialEtfPressure =
                  pendingEtfConfirmation.projected.alertLevel === "warning" ||
                  pendingEtfConfirmation.projected.alertLevel === "critical";
                const etfPressureTargetPercent = Math.round(pendingEtfConfirmation.projected.etfMaxTargetRatio * 100);
                const etfsToRemove = Math.max(1, etfsToRemoveToMeetCap(pendingEtfConfirmation.projected));
                const removeEtfNoun = etfsToRemove === 1 ? "ETF" : "ETFs";
                const removeEtfRecommendation =
                  `remove ${etfsToRemove} ${removeEtfNoun} from your watchlist (to bring ETF slots below ${etfPressureTargetPercent}% of your portfolio target)`;
                const recommendationText = pendingEtfConfirmation.projected.isUnderfilled
                  ? hasMaterialEtfPressure
                    ? `Recommendation: either add more qualified stocks for your risk profile or ${removeEtfRecommendation}.`
                    : "Recommendation: add more qualified stocks for your risk profile."
                  : `Recommendation: ${removeEtfRecommendation}, those slots will be used for shortlisting more qualified stocks.`;

                const slotRule = `${Math.max(1, pendingEtfConfirmation.projected.etfPenaltyMultiplier)}x ETF slot rule`;
                if (pendingEtfConfirmation.projected.targetStockSlots === 0) {
                  return `${pendingEtfConfirmation.sym} is classified as an ETF. With the ${slotRule}, adding it reduces stock shortlist slots to 0 at your current portfolio size. ETFs would use ${pendingEtfConfirmation.projected.etfPenaltySlots} of ${pendingEtfConfirmation.projected.idealWatchlistSize} ideal slots (${Math.round(pendingEtfConfirmation.projected.etfPressureRatio * 100)}% pressure). Recommendation: ${removeEtfRecommendation}, those slots will be used for shortlisting more qualified stocks. Add anyway?`;
                }

                return `${pendingEtfConfirmation.sym} is classified as an ETF. With the ${slotRule}, stock shortlist slots move from ${pendingEtfConfirmation.current.targetStockSlots} to ${pendingEtfConfirmation.projected.targetStockSlots}. ETF share impact becomes ${pendingEtfConfirmation.projected.etfPenaltySlots}/${pendingEtfConfirmation.projected.idealWatchlistSize} slots (${Math.round(pendingEtfConfirmation.projected.etfPressureRatio * 100)}%). Current stock fill ${pendingEtfConfirmation.current.qualifiedNonETFSlots}/${pendingEtfConfirmation.current.targetStockSlots}, projected fill ${pendingEtfConfirmation.projected.qualifiedNonETFSlots}/${pendingEtfConfirmation.projected.targetStockSlots}. ${recommendationText} Add anyway?`;
              })()}
            </span>
          ) : null
        }
      />
    </form>
  );
}

export function AddAssetButton({
  idPrefix,
  className,
  mode = "full",
  label = "Add asset",
  onAdded,
}: {
  idPrefix: string;
  /** Replaces the default button look. */
  className?: string;
  mode?: AddAssetMode;
  label?: string;
  onAdded?: (symbol: string) => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      {className ? (
        <button type="button" onClick={() => setOpen(true)} className={className}>
          {label}
        </button>
      ) : (
        <Button className="px-3 sm:px-5" onClick={() => setOpen(true)}>
          {label}
        </Button>
      )}
      <AppModal open={open} onClose={() => setOpen(false)} size="lg" stagger={false} title={mode === "stockOnly" ? "Add a symbol" : "Add an asset"}>
        <AddAssetForm
          idPrefix={idPrefix}
          mode={mode}
          onAdded={(symbol) => {
            setOpen(false);
            onAdded?.(symbol);
          }}
        />
      </AppModal>
    </>
  );
}
