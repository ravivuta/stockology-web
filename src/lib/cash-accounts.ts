export const CASH_SYMBOL = "$CASH";
export const SETTINGS_SYMBOL = "$SETTINGS";
export const CASH_UNIT_PRICE = 1;
/** Saved label on existing rows. Never used as a fallback for a missing account. */
export const DEFAULT_ACCOUNT = "Default Account";

const EPSILON = 0.005;

/** Cash + bonds/CDs as a percent of invested amount (holdings cost + cash + FI). */
export function cashEquivalentShareOfInvestedPct(
  cash: number,
  fixedIncome: number,
  holdingsCostBasis: number
): number {
  const cashEq = Math.max(0, cash) + Math.max(0, fixedIncome);
  const invested = Math.max(0, holdingsCostBasis) + cashEq;
  if (invested <= 0.0001) return 0;
  return (cashEq / invested) * 100;
}

export function isCashSymbol(symbol: string | null | undefined): boolean {
  return (symbol ?? "").trim().toUpperCase() === CASH_SYMBOL;
}

export function isSettingsSymbol(symbol: string | null | undefined): boolean {
  return (symbol ?? "").trim().toUpperCase() === SETTINGS_SYMBOL;
}

export function displayAccount(account: string | null | undefined): string {
  const trimmed = (account ?? "").trim();
  if (!trimmed) return "";

  // iOS strips these UI suffixes so "Fidelity" and "Fidelity (Retirement)" stay one cash/lot bucket.
  let normalized = trimmed;
  const lower = trimmed.toLowerCase();
  if (lower.endsWith("(retirement)")) {
    normalized = trimmed.slice(0, -"(retirement)".length).trim();
  } else if (lower.endsWith("(taxable)")) {
    normalized = trimmed.slice(0, -"(taxable)".length).trim();
  }
  if (!normalized) return "";

  const key = normalized.toLowerCase();
  if (key === DEFAULT_ACCOUNT.toLowerCase()) {
    return DEFAULT_ACCOUNT;
  }
  return normalized;
}

/** True when the user or saved row named an account. Blank and whitespace do not count. */
export function hasExplicitAccount(account: string | null | undefined): boolean {
  return displayAccount(account).length > 0;
}

export function explicitAccount(account: string | null | undefined): string | null {
  const name = displayAccount(account);
  return name ? name : null;
}

/** Case-insensitive account identity (after display normalization). */
export function accountKey(account: string | null | undefined): string {
  return displayAccount(account).toLowerCase();
}

function isShoutedAccount(name: string): boolean {
  return name === name.toUpperCase() && /[A-Z]/.test(name);
}

/** Prefer the account label already used by holdings when CSV or fixed income only differs by case. */
export function preferredAccountLabel(current: string | undefined, candidate: string): string {
  const next = displayAccount(candidate);
  if (!current) return next;
  const existing = displayAccount(current);
  if (accountKey(existing) !== accountKey(next)) return existing;
  if (isShoutedAccount(existing) && !isShoutedAccount(next)) return next;
  if (!isShoutedAccount(existing) && isShoutedAccount(next)) return existing;
  return existing;
}

/** Collapse every spelling of an account, including letter case, to one label. */
export function collapseAccountLabels(names: Iterable<string | null | undefined>): Map<string, string> {
  const labels = new Map<string, string>();
  for (const raw of names) {
    const name = displayAccount(raw);
    const key = accountKey(name);
    labels.set(key, preferredAccountLabel(labels.get(key), name));
  }
  return labels;
}

export function collapsedAccount(account: string | null | undefined, labels: Map<string, string>): string {
  const name = displayAccount(account);
  return labels.get(accountKey(name)) ?? name;
}

export function canonicalAccount(account: string | null | undefined, known: Iterable<string>): string {
  const displayed = displayAccount(account);
  const key = accountKey(displayed);
  let chosen: string | undefined;
  for (const name of known) {
    const label = displayAccount(name);
    if (accountKey(label) !== key) continue;
    chosen = preferredAccountLabel(chosen, label);
  }
  return chosen ?? displayed;
}

export type CashLotBundle = { open: Array<{
  id: string;
  quantity: number;
  costBasis: number;
  purchaseDate: string;
  initialQuantity?: number;
  account?: string;
  isRetirementAccount?: boolean | null;
  status: "open" | "partiallySold" | "fullySold" | "washSaleRestricted";
}>; sold: Array<{
  saleDate: string;
  quantity: number;
  salePrice: number;
  realizedGainLoss: number;
  account?: string;
  isRetirementAccount?: boolean | null;
}> };

function uid(): string {
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function cashLotQuantity(lots: CashLotBundle | undefined): number {
  return Math.max(0, (lots?.open ?? []).reduce((sum, lot) => sum + (Number(lot.quantity) || 0), 0));
}

function accountLooksRetirement(
  lot: { account?: string; isRetirementAccount?: boolean | null },
  retirementAccounts: Set<string>
): boolean {
  if (lot.isRetirementAccount === true) return true;
  return retirementAccounts.has(accountKey(lot.account));
}

/** Cash in accounts tagged retirement via lot flags or same-name holdings. */
export function retirementCashAvailable(
  lotsBySymbol: Record<string, CashLotBundle | { open?: Array<{ account?: string; isRetirementAccount?: boolean | null; quantity?: number }>; sold?: Array<{ account?: string; isRetirementAccount?: boolean | null }> }>
): number {
  const retirementAccounts = new Set<string>();
  for (const [symbol, bundle] of Object.entries(lotsBySymbol)) {
    if (isCashSymbol(symbol) || isSettingsSymbol(symbol)) continue;
    for (const lot of bundle?.open ?? []) {
      if (lot.isRetirementAccount === true) retirementAccounts.add(accountKey(lot.account));
    }
    for (const lot of bundle?.sold ?? []) {
      if (lot.isRetirementAccount === true) retirementAccounts.add(accountKey(lot.account));
    }
  }
  let total = 0;
  for (const lot of lotsBySymbol[CASH_SYMBOL]?.open ?? []) {
    const qty = Number(lot.quantity) || 0;
    if (Math.abs(qty) <= EPSILON) continue;
    if (accountLooksRetirement(lot, retirementAccounts)) total += Math.max(0, qty);
  }
  return total;
}

export function cashByAccount(lots: CashLotBundle | undefined): Record<string, number> {
  const totals = new Map<string, { name: string; amount: number }>();
  for (const lot of lots?.open ?? []) {
    const qty = Number(lot.quantity) || 0;
    if (Math.abs(qty) <= EPSILON) continue;
    const name = displayAccount(lot.account);
    const key = accountKey(name);
    const existing = totals.get(key);
    totals.set(key, {
      name: preferredAccountLabel(existing?.name, name),
      amount: (existing?.amount ?? 0) + qty,
    });
  }
  const named: Record<string, number> = {};
  for (const { name, amount } of totals.values()) named[name] = amount;
  return named;
}

export function knownCashAccounts(
  lotsBySymbol: Record<string, CashLotBundle>,
  stockSymbols: string[]
): string[] {
  const names = new Map<string, string>();

  const remember = (account: string | null | undefined) => {
    const name = displayAccount(account);
    const key = accountKey(name);
    names.set(key, preferredAccountLabel(names.get(key), name));
  };

  for (const lot of lotsBySymbol[CASH_SYMBOL]?.open ?? []) {
    if (Math.abs(Number(lot.quantity) || 0) > EPSILON) remember(lot.account);
  }
  for (const symbol of stockSymbols) {
    if (isCashSymbol(symbol)) continue;
    for (const lot of lotsBySymbol[symbol]?.open ?? []) {
      if (Math.abs(Number(lot.quantity) || 0) > EPSILON) remember(lot.account);
    }
  }

  const values = [...names.values()];
  if (values.length === 0) return [];

  return values.sort((a, b) => a.localeCompare(b));
}

/** Accounts that currently hold shares, cash, or fixed income. Case variants collapse to one label. */
export function activeHoldingAccountNames(
  lotsBySymbol: Record<string, { open?: Array<{ account?: string | null; quantity?: number }> } | undefined>,
  fixedIncomeByAccount?: Record<string, number> | null
): string[] {
  const names = new Map<string, string>();
  const remember = (account: string | null | undefined) => {
    const name = displayAccount(account);
    const key = accountKey(name);
    if (!key) return;
    names.set(key, preferredAccountLabel(names.get(key), name));
  };

  for (const [symbol, bundle] of Object.entries(lotsBySymbol)) {
    if (isSettingsSymbol(symbol) || symbol.trim().toUpperCase().startsWith("$FIXED")) continue;
    for (const lot of bundle?.open ?? []) {
      if (Math.abs(Number(lot.quantity) || 0) <= EPSILON) continue;
      remember(lot.account);
    }
  }
  for (const [account, amount] of Object.entries(fixedIncomeByAccount ?? {})) {
    if (Number(amount) > 0.005) remember(account);
  }

  return [...names.values()].sort((a, b) => a.localeCompare(b));
}

export function hasCashLots(lots: CashLotBundle | undefined): boolean {
  return (lots?.open ?? []).some((lot) => Math.abs(Number(lot.quantity) || 0) > EPSILON);
}

/**
 * Reading keeps cash that was saved without an account split as a bare total.
 * A change to a named account assigns that total to the account first, so it is not lost.
 */
export function migrateCashLots(
  lotsBySymbol: Record<string, CashLotBundle>,
  fallbackCash: number,
  account?: string | null
): Record<string, CashLotBundle> {
  const existing = lotsBySymbol[CASH_SYMBOL];
  if (hasCashLots(existing)) return lotsBySymbol;
  if (!hasExplicitAccount(account) || !Number.isFinite(fallbackCash) || fallbackCash <= EPSILON) return lotsBySymbol;
  const bundle: CashLotBundle = { open: [], sold: existing?.sold ?? [] };
  credit(bundle, displayAccount(account), fallbackCash);
  return { ...lotsBySymbol, [CASH_SYMBOL]: bundle };
}

/** The cash total after a change. A bare total with no lots survives when nothing touched it. */
export function cashBalanceAfter(lots: CashLotBundle | undefined, previousTotal: number, touched: boolean): number {
  if (!touched && !hasCashLots(lots)) return previousTotal;
  return cashLotQuantity(lots);
}

/** Sets one account's balance. */
export function setAccountCash(
  lotsBySymbol: Record<string, CashLotBundle>,
  account: string,
  balance: number
): Record<string, CashLotBundle> {
  if (!hasExplicitAccount(account) || !Number.isFinite(balance)) return lotsBySymbol;
  const existing = lotsBySymbol[CASH_SYMBOL] ?? { open: [], sold: [] };
  const key = accountKey(account);
  const bundle: CashLotBundle = {
    open: existing.open.filter((lot) => accountKey(lot.account) !== key),
    sold: existing.sold,
  };
  if (balance > EPSILON) credit(bundle, displayAccount(account), balance);
  return { ...lotsBySymbol, [CASH_SYMBOL]: bundle };
}

export function replaceCashLots(
  lotsBySymbol: Record<string, CashLotBundle>,
  amountsByAccount: Record<string, number>
): Record<string, CashLotBundle> {
  const sold = lotsBySymbol[CASH_SYMBOL]?.sold ?? [];
  const merged = new Map<string, { name: string; amount: number }>();
  for (const [rawName, rawAmount] of Object.entries(amountsByAccount)) {
    const name = displayAccount(rawName);
    const key = accountKey(name);
    // Editors pass an untouched older negative balance through unchanged.
    const amount = Number(rawAmount) || 0;
    const existing = merged.get(key);
    merged.set(key, {
      name: preferredAccountLabel(existing?.name, name),
      amount: (existing?.amount ?? 0) + amount,
    });
  }
  const open = [...merged.values()]
    .filter((entry) => Math.abs(entry.amount) > EPSILON)
    .map((entry) => ({
      id: uid(),
      quantity: entry.amount,
      initialQuantity: Math.max(0, entry.amount),
      costBasis: CASH_UNIT_PRICE,
      purchaseDate: new Date().toISOString(),
      account: entry.name,
      isRetirementAccount: null,
      status: "open" as const,
    }));
  return { ...lotsBySymbol, [CASH_SYMBOL]: { open, sold } };
}

const CANONICAL_SPLIT_QTY_RATIOS = [1.25, 4 / 3, 1.5, 2, 3, 4, 5, 6, 7, 8, 9, 10, 15, 20, 25, 40, 50];

function matchesCanonicalSplitQtyRatio(observed: number): boolean {
  if (!Number.isFinite(observed) || observed <= 1.15) return false;
  let bestError = Number.POSITIVE_INFINITY;
  for (const ratio of CANONICAL_SPLIT_QTY_RATIOS) {
    bestError = Math.min(bestError, Math.abs(observed - ratio) / ratio);
  }
  return bestError <= 0.08;
}

/** Qty changed by a split ratio while cost basis stayed the same — cash must not move. */
export function isSplitNeutralHoldingChange(
  preQty: number,
  postQty: number,
  preBasis: number,
  postBasis: number
): boolean {
  if (!(preQty > EPSILON) || !(postQty > EPSILON)) return false;
  const basisDelta = Math.abs(postBasis - preBasis);
  const basisScale = Math.max(Math.abs(preBasis), Math.abs(postBasis), 1);
  if (basisDelta > Math.max(1, 0.03 * basisScale)) return false;
  const ratio = postQty / preQty;
  return matchesCanonicalSplitQtyRatio(ratio) || matchesCanonicalSplitQtyRatio(1 / ratio);
}

/** Credits or spends cash. A debit stops at zero; callers record any unpaid rest as a capital flow. */
export function applyCashDelta(
  lotsBySymbol: Record<string, CashLotBundle>,
  account: string | null | undefined,
  signedDollars: number,
  options?: { confineToAccount?: boolean }
): Record<string, CashLotBundle> {
  if (!Number.isFinite(signedDollars) || Math.abs(signedDollars) < EPSILON) return lotsBySymbol;
  const existing = lotsBySymbol[CASH_SYMBOL] ?? { open: [], sold: [] };
  const next = {
    ...lotsBySymbol,
    [CASH_SYMBOL]: {
      open: existing.open.map((lot) => ({ ...lot })),
      sold: existing.sold,
    },
  };
  const bundle = next[CASH_SYMBOL];
  const knownCashNames = bundle.open.map((lot) => displayAccount(lot.account));
  const preferred = canonicalAccount(account, knownCashNames);
  if (!hasExplicitAccount(preferred)) return lotsBySymbol;

  if (signedDollars > 0) {
    credit(bundle, preferred, signedDollars);
  } else {
    let remaining = -signedDollars;
    remaining = debitPreferred(bundle, preferred, remaining);
    // A one-account CSV import must not spend cash that belongs to other accounts.
    if (!options?.confineToAccount) {
      if (remaining > EPSILON) {
        const order = bundle.open
          .map((_, index) => index)
          .sort((a, b) => bundle.open[b].quantity - bundle.open[a].quantity);
        for (const index of order) {
          remaining = debitAt(bundle, index, remaining);
          if (remaining <= EPSILON) break;
        }
      }
    }
    bundle.open = bundle.open.filter((lot) => Math.abs(lot.quantity) > EPSILON);
  }
  return next;
}

function credit(bundle: CashLotBundle, accountName: string, amount: number) {
  const key = accountKey(accountName);
  const match = bundle.open.find((lot) => accountKey(lot.account) === key);
  if (match) {
    match.quantity += amount;
    return;
  }
  bundle.open.push({
    id: uid(),
    quantity: amount,
    initialQuantity: amount,
    costBasis: CASH_UNIT_PRICE,
    purchaseDate: new Date().toISOString(),
    account: accountName,
    isRetirementAccount: null,
    status: "open",
  });
}

function debitPreferred(bundle: CashLotBundle, accountName: string, remaining: number): number {
  const key = accountKey(accountName);
  const index = bundle.open.findIndex((lot) => accountKey(lot.account) === key);
  if (index < 0) return remaining;
  return debitAt(bundle, index, remaining);
}

function debitAt(bundle: CashLotBundle, index: number, remaining: number): number {
  if (remaining <= EPSILON || index < 0 || index >= bundle.open.length) return remaining;
  const available = bundle.open[index].quantity;
  if (!(available > EPSILON)) return remaining;
  const take = Math.min(available, remaining);
  bundle.open[index].quantity = available - take;
  return remaining - take;
}
