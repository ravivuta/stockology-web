import { computeRiskReturnScore } from "@/lib/ios-recommendation";
import { parseStockPeg } from "@/lib/stock-metric-parse";
import type { LotStatus, SoldLot, StockHolding, TradeLot } from "@/store/portfolioStore";
import { CASH_SYMBOL, canonicalAccount, cashLotQuantity, isCashSymbol, isSettingsSymbol, migrateCashLots } from "@/lib/cash-accounts";
import { knownAccountNames } from "@/lib/account-profiles";
import type { GlobalSettings } from "@/lib/portfolio-cloud-sync";
import { fixedIncomeAccountNameFromSnapshotSymbol, isFixedIncomeSymbol, sanitizeFixedIncomeByAccount } from "@/lib/fixed-income-accounts";

/** Raw holding JSON from iOS `user_portfolio_snapshots.holdings`. */
type RawHolding = {
  symbol?: string;
  quantity?: number;
  qty?: number;
  averageCost?: number;
  average_cost?: number;
  lastPrice?: number;
  last_price?: number;
  currentPrice?: number;
  current_price?: number;
  pendingOptimization?: boolean | null;
  shortSMA?: number | null;
  short_sma?: number | null;
  dynamicFactor?: number | null;
  dynamic_factor?: number | null;
  stockLimit?: number | null;
  transactionLimit?: number | null;
  targetPrice?: number | null;
  target_price?: number | null;
  isShortlisted?: boolean | null;
  syncSkip?: boolean | null;
  sync_skip?: boolean | null;
  moving_avg?: number | null;
  noAutoBuy?: boolean | null;
  excludeFromShortlist?: boolean | null;
  includeInShortlist?: boolean | null;
  enableRSIReversalGate?: boolean | null;
  rsiPeriod?: number | null;
  rsiOversoldThreshold?: number | null;
  rsiOverboughtThreshold?: number | null;
  rsiHysteresisPoints?: number | null;
  rsiMinRisingDays?: number | null;
  name?: string | null;
  analystTarget?: number | null;
  analyst_target?: number | null;
  analystTargetLow?: number | null;
  analyst_target_low?: number | null;
  analystTargetMedian?: number | null;
  analyst_target_median?: number | null;
  analystTargetHigh?: number | null;
  analyst_target_high?: number | null;
  analystTargetMean?: number | null;
  analyst_target_mean?: number | null;
  analystAvg?: string | null;
  analyst_average?: string | number | null;
  beta?: number | null;
  marketCap?: number | null;
  market_cap?: number | null;
  peg?: number | null;
  peg_ratio?: number | null;
  returnOnEquity?: number | null;
  return_on_equity?: number | null;
  profitMargin?: number | null;
  profit_margin?: number | null;
  trailingPE?: number | null;
  trailing_pe?: number | null;
  debtToEquity?: number | null;
  debt_to_equity?: number | null;
  dividendYield?: number | null;
  dividend_yield?: number | null;
  payoutRatio?: number | null;
  payout_ratio?: number | null;
  isETF?: boolean | null;
  is_etf?: boolean | null;
  lotHistory?: {
    symbol?: string;
    openLots?: RawOpenLot[];
    soldLots?: RawSoldLot[];
  } | null;
};

type RawOpenLot = {
  lotId?: string;
  symbol?: string;
  quantity?: number;
  costBasis?: number;
  purchaseDate?: unknown;
  initialQuantity?: number;
  status?: string;
  account?: string | null;
  isRetirementAccount?: boolean | null;
};

type RawSoldLot = {
  salePrice?: number;
  quantity?: number;
  originalCostBasis?: number;
  saleDateIntervalSince1970?: number;
  account?: string | null;
  isRetirementAccount?: boolean | null;
};

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function optFiniteNumber(v: unknown): number | undefined {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const n = parseFloat(v);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

/** Swift JSONEncoder often encodes `Date` as seconds since 2001-01-01 (reference date). */
function swiftReferenceDateToIso(seconds: number): string {
  const ref = Date.UTC(2001, 0, 1, 0, 0, 0, 0);
  return new Date(ref + seconds * 1000).toISOString();
}

function parsePurchaseDate(v: unknown): string | null {
  if (typeof v === "string") return v;
  if (typeof v === "number") return swiftReferenceDateToIso(v);
  return null;
}

function mapLotStatus(s: string | undefined): LotStatus {
  switch (s) {
    case "partiallySold":
      return "partiallySold";
    case "fullySold":
      return "fullySold";
    case "washSaleRestricted":
      return "washSaleRestricted";
    default:
      return "open";
  }
}

function mapOpenLot(raw: RawOpenLot, symbol: string): TradeLot | null {
  const qty = Number(raw.quantity);
  const cost = Number(raw.costBasis);
  const pd = parsePurchaseDate(raw.purchaseDate);
  if (!Number.isFinite(qty) || !Number.isFinite(cost) || !pd) return null;
  const initialQuantity = Number(raw.initialQuantity);
  return {
    id: typeof raw.lotId === "string" && raw.lotId.trim() ? raw.lotId : `${symbol}_${pd}_${cost}`,
    quantity: qty,
    costBasis: cost,
    initialQuantity: Number.isFinite(initialQuantity) && initialQuantity > 0 ? initialQuantity : qty,
    purchaseDate: pd,
    account: typeof raw.account === "string" ? raw.account : "",
    isRetirementAccount: typeof raw.isRetirementAccount === "boolean" ? raw.isRetirementAccount : null,
    status: mapLotStatus(raw.status),
  };
}

function mapSoldLot(raw: RawSoldLot): SoldLot | null {
  const interval = raw.saleDateIntervalSince1970;
  const qty = Number(raw.quantity);
  const price = Number(raw.salePrice);
  const basis = Number(raw.originalCostBasis);
  if (typeof interval !== "number" || !Number.isFinite(qty) || !Number.isFinite(price)) return null;
  const saleDate = new Date(interval * 1000).toISOString();
  const realized =
    Number.isFinite(basis) ? (price - basis) * qty : (price - price) * qty;
  return {
    saleDate,
    quantity: qty,
    salePrice: price,
    realizedGainLoss: realized,
    account: typeof raw.account === "string" ? raw.account : "",
    isRetirementAccount: typeof raw.isRetirementAccount === "boolean" ? raw.isRetirementAccount : null,
  };
}

function parseRawHolding(raw: unknown): { stock: StockHolding; lots: { open: TradeLot[]; sold: SoldLot[] } } | null {
  if (!isRecord(raw)) return null;
  const h = raw as RawHolding;
  const symbol = typeof h.symbol === "string" ? h.symbol.trim().toUpperCase() : "";
  if (!symbol || isSettingsSymbol(symbol)) return null;

  const quantity = Number(h.quantity ?? h.qty) || 0;
  const averageCost = Number(h.averageCost ?? h.average_cost) || 0;
  const lastPrice = Number(h.lastPrice ?? h.last_price ?? h.currentPrice ?? h.current_price) || averageCost || 0;

  const shortSMARaw = h.shortSMA ?? h.short_sma;
  const factorRaw = h.dynamicFactor ?? h.dynamic_factor;
  const shortSMA =
    shortSMARaw != null && Number.isFinite(Number(shortSMARaw)) ? Math.round(Number(shortSMARaw)) : 50;
  const dynamicFactor =
    factorRaw != null && Number.isFinite(Number(factorRaw)) ? Number(factorRaw) : 20;
  const hasStrategy =
    shortSMARaw != null &&
    Number.isFinite(Number(shortSMARaw)) &&
    factorRaw != null &&
    Number.isFinite(Number(factorRaw));
  const stockLimit = h.stockLimit != null && Number.isFinite(Number(h.stockLimit)) ? Number(h.stockLimit) : 10000;
  const transactionLimit =
    h.transactionLimit != null && Number.isFinite(Number(h.transactionLimit)) ? Number(h.transactionLimit) : 2500;
  const targetRaw = h.targetPrice ?? h.target_price;
  const targetPrice = targetRaw != null && Number.isFinite(Number(targetRaw)) ? Number(targetRaw) : undefined;

  const stock: StockHolding = {
    symbol,
    quantity,
    averageCost,
    shortSMA,
    dynamicFactor,
    stockLimit,
    transactionLimit,
    targetPrice,
    pendingOptimization: typeof h.pendingOptimization === "boolean" ? h.pendingOptimization : !hasStrategy,
    lastPrice,
    dailyChangePercent: 0,
    isShortlisted: h.isShortlisted === true,
    syncSkip: h.syncSkip === true || h.sync_skip === true,
    isVisibleInRisk: true,
    isInWatchlistSize: true,
    suppressTradeActions: h.noAutoBuy === true,
    excludeFromShortlist: h.excludeFromShortlist === true,
    includeInShortlist: h.includeInShortlist === true,
    enableRSIReversalGate: h.enableRSIReversalGate ?? true,
    rsiPeriod: h.rsiPeriod != null && Number.isFinite(Number(h.rsiPeriod)) ? Math.round(Number(h.rsiPeriod)) : 14,
    rsiOversoldThreshold:
      h.rsiOversoldThreshold != null && Number.isFinite(Number(h.rsiOversoldThreshold)) ? Number(h.rsiOversoldThreshold) : 30,
    rsiOverboughtThreshold:
      h.rsiOverboughtThreshold != null && Number.isFinite(Number(h.rsiOverboughtThreshold)) ? Number(h.rsiOverboughtThreshold) : 70,
    rsiHysteresisPoints:
      h.rsiHysteresisPoints != null && Number.isFinite(Number(h.rsiHysteresisPoints)) ? Number(h.rsiHysteresisPoints) : 5,
    rsiMinRisingDays:
      h.rsiMinRisingDays != null && Number.isFinite(Number(h.rsiMinRisingDays)) ? Math.round(Number(h.rsiMinRisingDays)) : 2,
    recommendation: undefined,
  };

  const nm = typeof h.name === "string" ? h.name.trim() : "";
  if (nm) stock.name = nm;

  const at = optFiniteNumber(h.analystTarget ?? h.analyst_target);
  if (at != null && at > 0) stock.analystTarget = at;
  const atLow = optFiniteNumber(h.analystTargetLow ?? h.analyst_target_low);
  if (atLow != null && atLow > 0) stock.analystTargetLow = atLow;
  const atMedian = optFiniteNumber(h.analystTargetMedian ?? h.analyst_target_median);
  if (atMedian != null && atMedian > 0) stock.analystTargetMedian = atMedian;
  const atHigh = optFiniteNumber(h.analystTargetHigh ?? h.analyst_target_high);
  if (atHigh != null && atHigh > 0) stock.analystTargetHigh = atHigh;
  const atMean = optFiniteNumber(h.analystTargetMean ?? h.analyst_target_mean);
  if (atMean != null && atMean > 0) stock.analystTargetMean = atMean;

  const aa = h.analystAvg ?? h.analyst_average;
  if (typeof aa === "string" && aa.trim()) stock.analystAvg = aa.trim();
  else if (typeof aa === "number" && Number.isFinite(aa)) stock.analystAvg = aa.toFixed(2);

  const b = optFiniteNumber(h.beta);
  if (b != null) stock.beta = b;

  const mc = optFiniteNumber(h.marketCap ?? h.market_cap);
  if (mc != null && mc > 0) stock.marketCap = mc;

  const peg = parseStockPeg(h.peg ?? h.peg_ratio);
  if (peg !== undefined) stock.peg = peg;

  const roe = optFiniteNumber(h.returnOnEquity ?? h.return_on_equity);
  if (roe != null) stock.returnOnEquity = roe;

  const margin = optFiniteNumber(h.profitMargin ?? h.profit_margin);
  if (margin != null) stock.profitMargin = margin;

  const trailingPe = optFiniteNumber(h.trailingPE ?? h.trailing_pe);
  if (trailingPe != null && trailingPe > 0) stock.trailingPE = trailingPe;

  const debtToEquity = optFiniteNumber(h.debtToEquity ?? h.debt_to_equity);
  if (debtToEquity != null && debtToEquity >= 0) stock.debtToEquity = debtToEquity;

  // Dividend yield / payout come from ticker_data, not snapshot holdings.
  // Do not restore cached snapshot values; a later null from ticker_data must win.

  if (h.isETF === true || h.is_etf === true) stock.isETF = true;
  else if (h.isETF === false || h.is_etf === false) stock.isETF = false;

  const ma = optFiniteNumber(h.moving_avg);
  if (ma != null && ma > 0) stock.movingAvg = ma;

  const open: TradeLot[] = [];
  const sold: SoldLot[] = [];
  const lh = h.lotHistory;
  if (lh && typeof lh === "object" && lh.openLots && Array.isArray(lh.openLots)) {
    for (const ol of lh.openLots) {
      if (!isRecord(ol)) continue;
      const lot = mapOpenLot(ol as RawOpenLot, symbol);
      if (lot) open.push(lot);
    }
  }
  if (quantity <= 1e-6) {
    open.length = 0;
  }
  if (lh && typeof lh === "object" && lh.soldLots && Array.isArray(lh.soldLots)) {
    for (const sl of lh.soldLots) {
      if (!isRecord(sl)) continue;
      const s = mapSoldLot(sl as RawSoldLot);
      if (s) sold.push(s);
    }
  }

  // Backward/stale snapshot safety: synthesize a single open lot from holding-level quantity/cost.
  // Do not do this for $CASH — a missing lotHistory would collapse every account into Default Account.
  if (open.length === 0 && quantity > 0 && averageCost > 0 && !isCashSymbol(symbol)) {
    open.push({
      id: `${symbol}_fallback_${Math.round(averageCost * 100)}_${Math.round(quantity * 1000)}`,
      quantity,
      costBasis: averageCost,
      purchaseDate: new Date().toISOString(),
      account: "",
      isRetirementAccount: null,
      status: "open",
    });
  }

  stock.score = stock.isETF ? undefined : computeRiskReturnScore(stock);

  return { stock, lots: { open, sold } };
}

export type CloudSnapshotHydrationInput = {
  holdings: unknown;
  cash_balance: unknown;
};

export function parseCloudSnapshotForStore(row: CloudSnapshotHydrationInput): {
  cashBalance: number;
  stocks: StockHolding[];
  lotsBySymbol: Record<string, { open: TradeLot[]; sold: SoldLot[] }>;
  fixedIncomeByAccount: Record<string, number>;
  globalSettings: GlobalSettings | null;
} {
  const cashBalance = Number(row.cash_balance) || 0;
  const holdings = row.holdings;
  if (!Array.isArray(holdings)) {
    const lotsBySymbol = migrateCashLots({}, cashBalance);
    return {
      cashBalance: cashLotQuantity(lotsBySymbol[CASH_SYMBOL]) || cashBalance,
      stocks: [],
      lotsBySymbol,
      fixedIncomeByAccount: {},
      globalSettings: null,
    };
  }

  const stocks: StockHolding[] = [];
  let lotsBySymbol: Record<string, { open: TradeLot[]; sold: SoldLot[] }> = {};
  const fixedIncomeByAccount: Record<string, number> = {};
  let globalSettings: GlobalSettings | null = null;

  for (const item of holdings) {
    if (isRecord(item) && isSettingsSymbol(typeof item.symbol === "string" ? item.symbol : "")) {
      const nested = item.globalSettings;
      if (isRecord(nested)) {
        globalSettings = nested as GlobalSettings;
      }
      continue;
    }
    const parsed = parseRawHolding(item);
    if (!parsed) continue;
    if (isFixedIncomeSymbol(parsed.stock.symbol)) {
      const account = fixedIncomeAccountNameFromSnapshotSymbol(parsed.stock.symbol);
      if (account) {
        fixedIncomeByAccount[account] = (fixedIncomeByAccount[account] ?? 0) + Math.max(0, parsed.stock.quantity);
      }
      continue;
    }
    if (isCashSymbol(parsed.stock.symbol)) {
      lotsBySymbol[CASH_SYMBOL] = parsed.lots;
      continue;
    }
    stocks.push(parsed.stock);
    if (parsed.lots.open.length > 0 || parsed.lots.sold.length > 0) {
      lotsBySymbol[parsed.stock.symbol] = parsed.lots;
    }
  }

  lotsBySymbol = migrateCashLots(lotsBySymbol, cashBalance);
  const cashLots = lotsBySymbol[CASH_SYMBOL];
  const cashFromLots = (cashLots?.open ?? []).reduce((sum, lot) => sum + Math.max(0, Number(lot.quantity) || 0), 0);
  const resolvedCash = cashFromLots > 0.005 ? cashFromLots : cashBalance;

  stocks.sort((a, b) => a.symbol.localeCompare(b.symbol));
  const knownAccounts = knownAccountNames({
    extra: [
      ...Object.values(lotsBySymbol).flatMap((bundle) => (bundle.open ?? []).map((lot) => lot.account ?? "")),
      ...Object.keys(fixedIncomeByAccount ?? {}),
    ],
  });
  for (const bundle of Object.values(lotsBySymbol)) {
    for (const lot of bundle.open ?? []) {
      lot.account = canonicalAccount(lot.account, knownAccounts);
    }
  }
  const alignedFixedIncome: Record<string, number> = {};
  for (const [account, amount] of Object.entries(sanitizeFixedIncomeByAccount(fixedIncomeByAccount))) {
    const name = canonicalAccount(account, knownAccounts);
    alignedFixedIncome[name] = (alignedFixedIncome[name] ?? 0) + amount;
  }
  return {
    cashBalance: resolvedCash,
    stocks,
    lotsBySymbol,
    fixedIncomeByAccount: alignedFixedIncome,
    globalSettings,
  };
}
