"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { syncStocksPmAuthUser } from "@/lib/stocks-pm-account";
import { usePortfolioStore } from "@/store/portfolioStore";
import { useSubscriptionGate } from "@/hooks/useSubscriptionGate";
import { activeHoldingAccountNames, cashByAccount, displayAccount, isCashSymbol, CASH_SYMBOL } from "@/lib/cash-accounts";
import { deduplicatedProfiles, loadSavedProfiles, upsertProfile } from "@/lib/account-profiles";
import { isValidTicker } from "@/lib/csvPortfolio";
import { recordExternalCashFlow } from "@/lib/external-cash-flows";
import { isFixedIncomeSymbol } from "@/lib/fixed-income-accounts";
import { etfsToRemoveToMeetCap, shortlistCapacityDiagnostics } from "@/lib/ios-recommendation";
import { formatCurrency } from "@/lib/numberFormat";
import { flushCurrentPortfolioSnapshotNow } from "@/lib/portfolio-snapshot-client";
import { hasPremiumFeatureAccess, trackedStockLimit, trackedStockLimitMessage } from "@/lib/subscription-limits";
import { withAppBasePath } from "@/lib/base-path";
import { appCtaButton } from "@/lib/appCtaClasses";
import { fieldInputClass } from "@/lib/field-input";
import { AppModal } from "@/components/ui/AppModal";
import { ConfirmModal } from "@/components/ui/ConfirmModal";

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
      });
    }
    recalc();
    await flushCurrentPortfolioSnapshotNow(true);
    setSaving(false);
    setStatus(hasTrade ? `Added ${qty} ${sym} @ ${formatCurrency(price)}.` : `Added ${sym} without a holding.`);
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
        setError("Quantity and average cost are required.");
        return;
      }
    } else if (hasQty !== hasPrice) {
      setError("Enter both quantity and average cost, or leave both empty.");
      return;
    }
    const qty = hasQty ? parseAmount(qtyRaw) : 0;
    const price = hasPrice ? parseAmount(priceRaw) : 0;
    if (hasQty && (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price <= 0)) {
      setError("Quantity and average cost must be greater than 0.");
      return;
    }
    if (mode === "full" || hasQty) {
      if (profileChoice === PROFILE_PROMPT) {
        setError("Select an account/profile.");
        return;
      }
      if (!accountName) {
        setError("Account/Profile is required when adding holdings.");
        return;
      }
      if (retirementFlag == null) {
        setError("Select account type (Retirement or Taxable) when adding holdings.");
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
      setError("Enter a valid amount greater than 0.");
      return;
    }
    if (profileChoice === PROFILE_PROMPT) {
      setError("Select an account/profile.");
      return;
    }
    if (!accountName) {
      setError("Enter an account/profile name.");
      return;
    }
    if (accountType === "unknown") {
      setError("Select account type (Retirement or Taxable).");
      return;
    }
    const canonicalAccountName = resolveAccountProfileName(accountName);
    const cash = cashByAccount(lotsBySymbol[CASH_SYMBOL]);
    const matched = Object.entries(cash).find(
      ([name]) => displayAccount(name).toLowerCase() === canonicalAccountName.toLowerCase()
    );
    const cashKey = matched?.[0] ?? canonicalAccountName;
    const available = matched?.[1] ?? 0;

    if (kind === "fixedIncome") {
      if (!returnRateText.trim()) {
        setError("Enter expected return rate for fixed income.");
        return;
      }
      const rate = parseAmount(returnRateText);
      if (!Number.isFinite(rate) || rate < 0) {
        setError("Return rate must be 0 or higher.");
        return;
      }
      if (deductFromCash && available + 0.0001 < amount) {
        setError(`Insufficient cash in ${canonicalAccountName}. Available: ${formatCurrency(available)}`);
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
          ? `Moved ${formatCurrency(amount)} from cash to fixed income in ${canonicalAccountName}.`
          : `Added ${formatCurrency(amount)} fixed income in ${canonicalAccountName}.`
      );
      setAmountText("");
      setReturnRateText("");
      return;
    }

    const nextCash = { ...cash };
    nextCash[cashKey] = available + amount;
    setSaving(true);
    const result = applyCashLotsEdit(nextCash);
    recalc();
    await flushCurrentPortfolioSnapshotNow(true);
    const delta = result.nextCash - result.previousCash;
    if (Math.abs(delta) >= 0.005) {
      await recordExternalCashFlow({
        amount: delta,
        source: "web_add_cash",
        balanceBefore: result.previousCash,
        balanceAfter: result.nextCash,
      });
    }
    setSaving(false);
    setStatus(`Added ${formatCurrency(amount)} cash to ${canonicalAccountName}.`);
    setAmountText("");
  }

  async function submit() {
    setError(null);
    setStatus(null);
    if (mode === "stockOnly" || kind === "stock") await submitStock();
    else await submitCashLike();
  }

  const inputClass = `${fieldInputClass} rounded-lg px-3 py-2 text-sm`;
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

  return (
    <div className="w-full space-y-3">
      <div>
        {mode === "full" ? (
          <>
            <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">What are you adding?</p>
            <div className="mt-1 inline-flex rounded-lg border border-border p-0.5" role="tablist" aria-label="Asset type">
              {(
                [
                  ["stock", "Stock"],
                  ["cash", "Cash"],
                  ["fixedIncome", "Fixed Income"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={kind === value}
                  onClick={() => {
                    setKind(value);
                    setError(null);
                  }}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
                    kind === value ? "bg-primary text-primary-foreground" : "text-subtle"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </>
        ) : null}
      </div>

      {error ? <p className="text-xs text-[color:var(--status-loss)]">{error}</p> : null}
      {status ? <p className="text-xs text-emerald-700 dark:text-emerald-300">{status}</p> : null}

      {kind === "stock" ? (
        <div className="grid gap-2 md:grid-cols-2">
          <label className="flex flex-col gap-0.5 text-[10px] text-subtle md:col-span-2">
            Ticker symbol
            <input
              id={`${idPrefix}-symbol`}
              value={symbol}
              onChange={(e) => setSymbol(e.target.value.toUpperCase())}
              placeholder="Ticker symbol (e.g. AAPL)"
              autoComplete="off"
              spellCheck={false}
              className={inputClass}
            />
          </label>
          <p className="text-[10px] leading-snug text-subtle md:col-span-2">
            Enter ticker (not company name) for US-listed stocks and ETFs (NYSE, Nasdaq, Arca, and similar US venues)
          </p>
          {mode === "full" ? (
            <>
              <label className="flex flex-col gap-0.5 text-[10px] text-subtle">
                Quantity
                <input value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder="Number of shares" className={inputClass} />
              </label>
              <label className="flex flex-col gap-0.5 text-[10px] text-subtle">
                Average cost per share
                <input value={averageCost} onChange={(e) => setAverageCost(e.target.value)} placeholder="Purchase price" className={inputClass} />
              </label>
              <label className="flex flex-col gap-0.5 text-[10px] text-subtle">
                Trade date
                <input type="date" value={tradeDate} onChange={(e) => setTradeDate(e.target.value)} className={inputClass} />
              </label>
              <p className="text-[10px] leading-snug text-subtle md:col-span-2">
                Quantity, average cost, account/profile, and account type are required for portfolio adds.
              </p>
            </>
          ) : null}
        </div>
      ) : (
        <div className="grid gap-2">
          <p className="text-sm font-semibold text-foreground">{kind === "cash" ? "Cash details" : "Fixed income details"}</p>
          <label className="flex flex-col gap-0.5 text-[10px] text-subtle">
            {kind === "cash" ? "Dollar amount" : "Invested amount"}
            <input value={amountText} onChange={(e) => setAmountText(e.target.value)} placeholder="0" className={inputClass} />
          </label>
          {kind === "fixedIncome" ? (
            <>
              <label className="flex items-start gap-2 text-xs text-foreground">
                <input type="checkbox" className="mt-0.5" checked={deductFromCash} onChange={(e) => setDeductFromCash(e.target.checked)} />
                <span>
                  <span className="block font-medium">Deduct from cash in this account</span>
                  <span className="text-[10px] text-subtle">Turn off if this fixed-income position is funded externally.</span>
                </span>
              </label>
              <label className="flex flex-col gap-0.5 text-[10px] text-subtle">
                Expected return rate (%)
                <input value={returnRateText} onChange={(e) => setReturnRateText(e.target.value)} placeholder="e.g. 4.8" className={inputClass} />
              </label>
            </>
          ) : null}
        </div>
      )}

      {mode === "full" ? (
        <>
          <div className="grid gap-2 md:grid-cols-2">
            <label className="flex flex-col gap-0.5 text-[10px] text-subtle">
              Account/Profile
              <select value={profileChoice} onChange={(e) => setProfileChoice(e.target.value)} className={inputClass}>
                <option value={PROFILE_PROMPT}>- pick option -</option>
                {accounts.map((account) => (
                  <option key={account} value={account}>{account}</option>
                ))}
                <option value={NEW_PROFILE}>Add new..</option>
              </select>
            </label>
            {profileChoice === NEW_PROFILE ? (
              <label className="flex flex-col gap-0.5 text-[10px] text-subtle">
                New account name
                <input value={newAccount} onChange={(e) => setNewAccount(e.target.value)} placeholder="Brokerage, IRA, 401k" className={inputClass} />
              </label>
            ) : null}
            <label className="flex flex-col gap-0.5 text-[10px] text-subtle">
              Account type
              <select value={accountType} onChange={(e) => setAccountType(e.target.value as typeof accountType)} className={inputClass}>
                <option value="unknown">Select type</option>
                <option value="retirement">Retirement</option>
                <option value="taxable">Taxable</option>
              </select>
            </label>
          </div>
          <p className="text-[10px] leading-snug text-subtle">Account and type map balances into the account allocation summary.</p>
        </>
      ) : null}

      {!hasPremiumFeatureAccess(row ?? null, accountEmail) && kind === "stock" ? (
        <p className="text-[10px] leading-snug text-subtle">
          Free plan tracks up to 25 companies.{" "}
          <Link href={withAppBasePath("/billing/start?next=/portfolio")} className="font-semibold text-primary underline-offset-2 hover:underline">
            Subscribe
          </Link>{" "}
          to raise the cap to 200.
        </p>
      ) : null}

      <button type="button" disabled={isSubmitDisabled} onClick={() => void submit()} className={appCtaButton("ui-hover-pop px-3 py-2 text-sm")}>
        {saving ? "Saving..." : kind === "stock" ? "Add stock" : kind === "cash" ? "Add cash" : "Add fixed income"}
      </button>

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
    </div>
  );
}

export function AddAssetButton({
  idPrefix,
  className,
  mode = "full",
  label = "Add",
  onAdded,
}: {
  idPrefix: string;
  className?: string;
  mode?: AddAssetMode;
  label?: string;
  onAdded?: (symbol: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const titleId = `${idPrefix}-title`;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={className ?? appCtaButton("ui-hover-pop px-3 py-1.5 text-sm")}
      >
        {label}
      </button>
      <AppModal open={open} onClose={() => setOpen(false)} size="lg" stagger={false} titleId={titleId}>
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <h2 id={titleId} className="text-base font-semibold text-foreground">{mode === "stockOnly" ? "Add stock" : "Add asset"}</h2>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-lg px-2 py-1 text-sm text-subtle hover:bg-muted/60 hover:text-foreground"
          >
            Close
          </button>
        </div>
        <div className="overflow-y-auto px-4 py-3">
          <AddAssetForm
            idPrefix={idPrefix}
            mode={mode}
            onAdded={(symbol) => {
              setOpen(false);
              onAdded?.(symbol);
            }}
          />
        </div>
      </AppModal>
    </>
  );
}
