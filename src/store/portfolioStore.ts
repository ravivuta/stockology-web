import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { setLocalStorageItem } from "@/lib/local-storage-quota";
import { calculateTradingLimits, etfConcentrationFactorFromGuidance, etfShareBandsForAllRisks, etfSharePercentWasSet, etfShareRangeForRisk, localCalendarDay, rankedStockSlotsForTopN, rankedTopWatchlistCandidates, recommendedWatchlistSize, selectedAnalystTarget, stockPassesRiskFilter, applyLossRotationTowardShortlist, offloadHoldingOutsideShortlistIfNeeded, preferredSymbolsForShortlistIndicator, applyOutlookCashRaise } from "@/lib/ios-recommendation";
import { patchTouchesScoreInputs, resolveHoldingScore } from "@/lib/local-score-cache";
import { getRecommendationHistoryCloses } from "@/lib/recommendation-history-cache";
import { buildRecommendation } from "@/lib/recommendation";
import type { CsvCashAdjustment, CsvImportRow, CsvImportTrade } from "@/lib/csvPortfolio";
import {
  appliedCsvCashRows,
  forgetCsvCashRows,
  queueCapitalFlow,
  queueTradeCapitalFlow,
  rememberCsvCashRows,
} from "@/lib/pending-capital-flows";
import { buildTradeJournalFromLots } from "@/lib/trade-journal-from-lots";
import { analystTargetUpsidePct } from "@/lib/marketFormat";
import { loadHistoricalPayloadForSymbol } from "@/lib/historical-price-client";
import {
  CASH_SYMBOL,
  DEFAULT_ACCOUNT,
  hasExplicitAccount,
  applyCashDelta,
  accountKey,
  cashBalanceAfter,
  setAccountCash,
  cashEquivalentShareOfInvestedPct,
  isSplitNeutralHoldingChange,
  cashLotQuantity,
  canonicalAccount,
  collapseAccountLabels,
  collapsedAccount,
  displayAccount,
  isCashSymbol,
  isSettingsSymbol,
  migrateCashLots,
  replaceCashLots,
  retirementCashAvailable,
} from "@/lib/cash-accounts";
import { knownAccountNames } from "@/lib/account-profiles";
import { fixedIncomeTotal, isFixedIncomeSymbol, sanitizeFixedIncomeByAccount } from "@/lib/fixed-income-accounts";
import { effectiveOutlookCashTargetPct, type MarketOutlook } from "@/lib/market-outlook";

export type LotStatus = "open" | "partiallySold" | "fullySold" | "washSaleRestricted";

export type TradeLot = {
  id: string;
  quantity: number;
  costBasis: number;
  purchaseDate: string;
  /** Original purchased quantity. iOS keeps this after partial sells. */
  initialQuantity?: number;
  account?: string;
  isRetirementAccount?: boolean | null;
  status: LotStatus;
};

export type SoldLot = {
  saleDate: string;
  quantity: number;
  salePrice: number;
  realizedGainLoss: number;
  account?: string;
  isRetirementAccount?: boolean | null;
};

const SOLD_LOT_RETENTION_DAYS = 30;

/** One recorded trade — used for history and LIFO undo. */
export type TradeJournalEntry = {
  id: string;
  createdAt: string;
  symbol: string;
  side: "BUY" | "SELL";
  quantity: number;
  price: number;
  tradeDate: string;
  cashBefore: number;
  quantityBefore: number;
  averageCostBefore: number;
  lastPriceBefore: number;
  /** Open lot id added on BUY (remove on undo). */
  lotId?: string;
  account?: string;
  /** False when rebuilt from tax lots (cloud sync); undo is not supported for that row. */
  undoable?: boolean;
};

export type StockHolding = {
  symbol: string;
  name?: string;
  quantity: number;
  averageCost: number;
  shortSMA: number;
  dynamicFactor: number;
  stockLimit: number;
  transactionLimit: number;
  targetPrice?: number;
  pendingOptimization: boolean;
  lastPrice?: number;
  dailyChangePercent?: number;
  recommendation?: {
    action: string;
    comments: string;
    nextBuyPrice: number;
    movingAvg: number;
    expectedReturnPct: number;
  };
  score?: number;
  upsidePercent?: number;
  syncSkip?: boolean;
  isShortlisted?: boolean;
  isVisibleInRisk?: boolean;
  isInWatchlistSize?: boolean;
  aiSentimentScore?: number;
  aiSentimentLastUpdated?: string; // ISO8601 timestamp
  supplementalDataFetchedOn?: string; // ET calendar day of latest successful fundamentals/sentiment hydration
  beta?: number;
  marketCap?: number;
  peg?: number;
  returnOnEquity?: number;
  profitMargin?: number;
  trailingPE?: number;
  debtToEquity?: number;
  moatScore?: number | null;
  dividendYield?: number | null;
  payoutRatio?: number | null;
  analystTarget?: number;
  analystTargetLow?: number;
  analystTargetMedian?: number;
  analystTargetHigh?: number;
  analystTargetMean?: number;
  analystAvg?: string;
  isETF?: boolean;
  /** SMA for the saved period. Computed once per calendar day from closes, then reused. */
  movingAvg?: number;
  movingAvgComputedOn?: string;
  movingAvgPeriod?: number;
  suppressTradeActions?: boolean;
  excludeFromShortlist?: boolean;
  includeInShortlist?: boolean;
  sector?: string | null;
  enableRSIReversalGate?: boolean;
  rsiPeriod?: number;
  rsiOversoldThreshold?: number;
  rsiOverboughtThreshold?: number;
  rsiHysteresisPoints?: number;
  rsiMinRisingDays?: number;
};

export type CsvCashMode = "snapshot" | "trades";

function valuationPrice(stock: Pick<StockHolding, "lastPrice" | "averageCost"> | undefined): number {
  if (!stock) return 0;
  if ((stock.lastPrice ?? 0) > 0) return stock.lastPrice as number;
  return Math.max(0, stock.averageCost || 0);
}

function equityValue(stocks: StockHolding[]): number {
  return stocks.reduce((sum, stock) => {
    if (stock.symbol.startsWith("$") || stock.quantity <= 0) return sum;
    return sum + stock.quantity * valuationPrice(stock);
  }, 0);
}

type LotBook = Record<string, { open: TradeLot[]; sold: SoldLot[] }>;

/** Turns removed shares into cash in each lot's account. */
function creditRemovedShares(
  lots: LotBook,
  cashBalance: number,
  stock: StockHolding | undefined,
  removed: TradeLot[],
  totalShares: number
): { lots: LotBook; cash: number } {
  const fallback = valuationPrice(stock);
  let next = lots;
  let touched = false;
  let covered = 0;
  for (const lot of removed) {
    const shares = Math.min(Math.max(0, lot.quantity), Math.max(0, totalShares - covered));
    if (shares <= 0) continue;
    covered += shares;
    const account = displayAccount(lot.account);
    const price = fallback > 0 ? fallback : lot.costBasis;
    if (!hasExplicitAccount(account) || !(price > 0)) continue;
    if (!touched) next = migrateCashLots(next, cashBalance, account) as LotBook;
    next = applyCashDelta(next, account, shares * price, { confineToAccount: true }) as LotBook;
    touched = true;
  }
  return { lots: next, cash: cashBalanceAfter(next[CASH_SYMBOL], cashBalance, touched) };
}

/** Records the change in value an import made, once prices for its holdings are loaded. */
export function recordImportCorrection(
  changes: Array<{ symbol: string; quantity: number; cost: number }>,
  cashFlow: number,
  stocks: StockHolding[]
): void {
  const bySymbol = new Map(stocks.map((stock) => [stock.symbol.toUpperCase(), stock]));
  const equity = changes.reduce((sum, change) => {
    const stock = bySymbol.get(change.symbol.toUpperCase());
    const price = (stock?.lastPrice ?? 0) > 0 ? (stock!.lastPrice as number) : change.cost;
    return sum + change.quantity * price;
  }, 0);
  queueCapitalFlow({ amount: equity + cashFlow, source: "csv_import", flowType: "correction" });
}

type State = {
  cashBalance: number;
  fixedIncomeByAccount: Record<string, number>;
  portfolioSize: number;
  riskAppetite: "Low" | "Medium" | "High";
  enableRiskFilter: boolean;
  limitWatchlistSize: boolean;
  diversifyShortlistBySector: boolean;
  guideEtfShareByRisk: boolean;
  etfShareMinPctLow: number;
  etfShareMaxPctLow: number;
  etfShareMinPctMedium: number;
  etfShareMaxPctMedium: number;
  etfShareMinPctHigh: number;
  etfShareMaxPctHigh: number;
  etfSharePercentUserSet: boolean;
  etfProfitTarget: number;
  stockProfitTarget: number;
  useAISentimentForRecommendations: boolean;
  useRSIGatingForRecommendations: boolean;
  rsiPeriodForRecommendations: number;
  rsiOversoldThresholdForRecommendations: number;
  rsiOverboughtThresholdForRecommendations: number;
  rsiHysteresisPointsForRecommendations: number;
  rsiMinRisingDaysForRecommendations: number;
  sellOnlyLongTermQualified: boolean;
  useMarketRegimeCashTilt: boolean;
  marketOutlookCashTargetRiskOn: number;
  marketOutlookCashTargetNeutral: number;
  marketOutlookCashTargetElevated: number;
  marketOutlookCashTargetRiskOff: number;
  marketOutlookCashTargetSevere: number;
  marketOutlook: MarketOutlook | null;
  traderModeEnabled: boolean;
  homeShowsAmountValues: boolean;
  timezone: string;
  region: string;
  stocks: StockHolding[];
  lotsBySymbol: Record<string, { open: TradeLot[]; sold: SoldLot[] }>;
  /** Newest last — undo only the most recent entry to keep state consistent. */
  tradeJournal: TradeJournalEntry[];
  onboardingComplete: boolean;
  optimizing: boolean;
  lastRefreshAt: string | null;
  lastLocalMutationAt: string | null;
  clearCachesOnReset: () => void;
  setCash: (n: number, account: string) => void;
  applyCashLotsEdit: (amountsByAccount: Record<string, number>) => { previousCash: number; nextCash: number; markedPending: boolean };
  applyFixedIncomeLotsEdit: (amountsByAccount: Record<string, number>, options?: { adjustCash?: boolean; skipCapitalFlow?: boolean }) => {
    previousFixedIncome: number;
    nextFixedIncome: number;
    previousCash: number;
    nextCash: number;
    markedPending: boolean;
  };
  setSettings: (
    p: Partial<Pick<State, "riskAppetite" | "enableRiskFilter" | "limitWatchlistSize" | "diversifyShortlistBySector" | "guideEtfShareByRisk" | "etfShareMinPctLow" | "etfShareMaxPctLow" | "etfShareMinPctMedium" | "etfShareMaxPctMedium" | "etfShareMinPctHigh" | "etfShareMaxPctHigh" | "etfSharePercentUserSet" | "etfProfitTarget" | "stockProfitTarget" | "useAISentimentForRecommendations" | "useRSIGatingForRecommendations" | "rsiPeriodForRecommendations" | "rsiOversoldThresholdForRecommendations" | "rsiOverboughtThresholdForRecommendations" | "rsiHysteresisPointsForRecommendations" | "rsiMinRisingDaysForRecommendations" | "sellOnlyLongTermQualified" | "useMarketRegimeCashTilt" | "marketOutlookCashTargetRiskOn" | "marketOutlookCashTargetNeutral" | "marketOutlookCashTargetElevated" | "marketOutlookCashTargetRiskOff" | "marketOutlookCashTargetSevere" | "traderModeEnabled" | "timezone" | "region">>,
    options?: { deferRecalc?: boolean }
  ) => void;
  addStock: (s: Partial<StockHolding> & { symbol: string }) => void;
  /** Merge fields into an existing symbol and rebuild recommendation. */
  updateStock: (symbol: string, patch: Partial<StockHolding>) => void;
  bulkUpdateStocks: (
    patches: { symbol: string; patch: Partial<StockHolding> }[],
    options?: { shouldRecalculateLimits?: boolean }
  ) => void;
  editOpenLot: (
    symbol: string,
    lotId: string,
    updates: {
      purchaseDate: string;
      quantity: number;
      costBasis: number;
      account?: string;
      isRetirementAccount?: boolean | null;
    }
  ) => void;
  removeOpenLot: (symbol: string, lotId: string) => void;
  removeStock: (symbol: string) => void;
  recordTrade: (
    symbol: string,
    side: "BUY" | "SELL",
    qty: number,
    price: number,
    date: string,
    options?: {
      account?: string;
      isRetirementAccount?: boolean | null;
      /** False when the shares were paid for with money from elsewhere. */
      payFromCash?: boolean;
      /** Setting up a new book, where nothing has moved yet. */
      skipCapitalFlow?: boolean;
    }
  ) => void;
  recordSellFromLot: (symbol: string, lotId: string, qty: number, price: number, date: string) => void;
  /** Reverses the last journal entry only. Returns false if nothing to undo. */
  undoLastTrade: () => boolean;
  /** Works the figures out again. Not an edit, so it never marks the book as changed. */
  recalcMetrics: (options?: { shouldRecalculateLimits?: boolean }) => void;
  clearAllHoldingsKeepingWatchlist: () => void;
  resetAll: () => void;
  setOptimizing: (v: boolean) => void;
  setOnboardingComplete: (v: boolean) => void;
  setHomeShowsAmountValues: (v: boolean) => void;
  cleanupSoldLotsOlderThanRetention: (retentionDays?: number) => { removedLots: number; cleanedSymbols: number };
  optimizeStock: (symbol: string) => Promise<{ ok: boolean; error?: string }>;
  optimizePendingStocks: () => Promise<number>;
  markAllPendingOptimization: () => number;
  importCsvRows: (
    rows: CsvImportRow[],
    mode: "portfolio" | "watchlist",
    trades?: CsvImportTrade[],
    cashAdjustments?: CsvCashAdjustment[],
    options?: { hasStatusColumn?: boolean; cashMode?: CsvCashMode; dryRun?: boolean }
  ) => {
    importType: "holdings" | "watchlist";
    importedSymbols: string[];
    importedCount: number;
    addedCount: number;
    prunedWatchlistCount: number;
    importedTradeCount: number;
    netUpdates: Array<{ symbol: string; action: "BUY" | "SELL"; qty: number; account?: string }>;
    lotDetailUpdates: string[];
    liquidationCashCredited: number;
    cashAdjustedBy: number;
    splitAdjustedSymbols: string[];
    /** Holding changes a snapshot import made, to record once prices load. */
    corrections?: Array<{ symbol: string; quantity: number; cost: number }>;
    cashFlow?: number;
  };
  /** Replace local portfolio from a cloud snapshot (e.g. mobile sync). Recomputes recommendations. */
  replaceFromCloudSync: (payload: {
    cashBalance: number;
    fixedIncomeByAccount: Record<string, number>;
    stocks: StockHolding[];
    lotsBySymbol: Record<string, { open: TradeLot[]; sold: SoldLot[] }>;
    onboardingComplete: boolean;
  }) => void;
};

function uid() {
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function defaultImportPurchaseDate(): string {
  return new Date().toISOString().slice(0, 10);
}

type OptimizedStrategyPayload = {
  shortSMA: number;
  dynamicFactor: number;
  stockLimit: number;
  transactionLimit: number;
  pendingOptimization: boolean;
};

function countValidHistoricalCloses(history: { close?: number | null }[]): number {
  return history.reduce((count, point) => {
    const close = Number(point.close);
    return Number.isFinite(close) && close > 0 ? count + 1 : count;
  }, 0);
}

// Incremented whenever an import starts, causing any in-flight optimizePendingStocks
// loop to abort after its current in-progress fetch completes.
let optimizationGeneration = 0;

function csvImportHasCustomStrategy(row: CsvImportRow | undefined): boolean {
  if (!row) return false;
  return (
    (row.shortSMA != null && row.shortSMA !== 50) ||
    (row.dynamicFactor != null && Math.abs(row.dynamicFactor - 20) > 0.01) ||
    (row.stockLimit != null && Math.abs(row.stockLimit - 10000) > 0.01) ||
    (row.transactionLimit != null && Math.abs(row.transactionLimit - 2500) > 0.01) ||
    row.targetPrice != null
  );
}

function strategyFromImportOrExisting(imported: CsvImportRow | undefined, existing: StockHolding | undefined) {
  if (csvImportHasCustomStrategy(imported)) {
    return {
      shortSMA: imported?.shortSMA ?? existing?.shortSMA ?? 50,
      dynamicFactor: imported?.dynamicFactor ?? existing?.dynamicFactor ?? 20,
      stockLimit: imported?.stockLimit ?? existing?.stockLimit ?? 10000,
      transactionLimit: imported?.transactionLimit ?? existing?.transactionLimit ?? 2500,
    };
  }
  return {
    shortSMA: existing?.shortSMA ?? imported?.shortSMA ?? 50,
    dynamicFactor: existing?.dynamicFactor ?? imported?.dynamicFactor ?? 20,
    stockLimit: existing?.stockLimit ?? imported?.stockLimit ?? 10000,
    transactionLimit: existing?.transactionLimit ?? imported?.transactionLimit ?? 2500,
  };
}

function preserveImportedMetadata(existing: StockHolding | undefined) {
  if (!existing) return {};
  return {
    dailyChangePercent: existing.dailyChangePercent,
    score: existing.score,
    upsidePercent: existing.upsidePercent,
    syncSkip: existing.syncSkip,
    isShortlisted: existing.isShortlisted,
    isVisibleInRisk: existing.isVisibleInRisk,
    isInWatchlistSize: existing.isInWatchlistSize,
    aiSentimentScore: existing.aiSentimentScore,
    aiSentimentLastUpdated: existing.aiSentimentLastUpdated,
    beta: existing.beta,
    marketCap: existing.marketCap,
    peg: existing.peg,
    analystTarget: existing.analystTarget,
    analystTargetLow: existing.analystTargetLow,
    analystTargetMedian: existing.analystTargetMedian,
    analystTargetHigh: existing.analystTargetHigh,
    analystTargetMean: existing.analystTargetMean,
    analystAvg: existing.analystAvg,
    isETF: existing.isETF,
    movingAvg: existing.movingAvg,
    suppressTradeActions: existing.suppressTradeActions,
    excludeFromShortlist: existing.excludeFromShortlist,
    includeInShortlist: existing.includeInShortlist,
    enableRSIReversalGate: existing.enableRSIReversalGate,
    rsiPeriod: existing.rsiPeriod,
    rsiOversoldThreshold: existing.rsiOversoldThreshold,
    rsiOverboughtThreshold: existing.rsiOverboughtThreshold,
    rsiHysteresisPoints: existing.rsiHysteresisPoints,
    rsiMinRisingDays: existing.rsiMinRisingDays,
  } satisfies Partial<StockHolding>;
}

function lotIdentityKey(account: string | undefined, symbol: string, purchaseDate: string | undefined, quantity: number, price: number): string {
  const normalizedAccount = normalizeAccountKey(account);
  const dateKey = canonicalLotPurchaseDate(purchaseDate);
  const fmt = (value: number) => Number.isFinite(value) ? value.toFixed(6) : "0.000000";
  return [normalizedAccount, symbol.toUpperCase(), dateKey, fmt(quantity), fmt(price)].join("|");
}

/** Open lots match on account, purchase day, remaining quantity, and cost basis. */
function openLotMatchesImported(
  lot: { account?: string; purchaseDate?: string; quantity: number; costBasis: number },
  imported: { account?: string; purchaseDate?: string; quantity: number; costBasis: number }
): boolean {
  if (normalizeAccountKey(lot.account) !== normalizeAccountKey(imported.account)) return false;
  if (Math.abs(lot.quantity - imported.quantity) > 1e-6) return false;
  if (Math.abs(lot.costBasis - imported.costBasis) > 0.01) return false;
  const importedDate = imported.purchaseDate?.trim();
  if (!importedDate) return true;
  return canonicalLotPurchaseDate(lot.purchaseDate) === canonicalLotPurchaseDate(importedDate);
}

function accountLotsMatchImportedSnapshot(
  existing: Array<{ account?: string; purchaseDate?: string; quantity: number; costBasis: number }>,
  imported: Array<{ account?: string; purchaseDate?: string; quantity: number; costBasis: number }>
): boolean {
  if (existing.length === 0 || existing.length !== imported.length) return false;
  const unused = [...existing];
  for (const lot of imported) {
    const idx = unused.findIndex((existingLot) => openLotMatchesImported(existingLot, lot));
    if (idx < 0) return false;
    unused.splice(idx, 1);
  }
  return unused.length === 0;
}

function canonicalLotPurchaseDate(value: string | undefined): string {
  const raw = value?.trim();
  if (!raw) return defaultImportPurchaseDate();

  const datePrefix = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (datePrefix) {
    const [, year, month, day] = datePrefix;
    return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  }

  const parsed = Date.parse(raw);
  if (Number.isFinite(parsed)) return new Date(parsed).toISOString().slice(0, 10);

  return raw;
}

function buildImportedOpenLots(rows: CsvImportRow[]): {
  totalQty: number;
  averageCost: number;
  template: CsvImportRow;
  openLots: TradeLot[];
} {
  let totalQty = 0;
  let totalBasis = 0;
  const openLots: TradeLot[] = [];
  const seen = new Set<string>();

  for (const row of rows) {
    const qty = Math.max(0, row.qty);
    const price = Math.max(0, row.price);
    if (qty <= 0) continue;

    const key = lotIdentityKey(row.account, row.symbol, row.purchaseDate, qty, price);
    if (seen.has(key)) continue;
    seen.add(key);

    totalQty += qty;
    totalBasis += qty * price;
    openLots.push({
      id: uid(),
      quantity: qty,
      costBasis: price,
      initialQuantity: qty,
      purchaseDate: canonicalLotPurchaseDate(row.purchaseDate),
      account: displayAccount(row.account),
      isRetirementAccount: row.isRetirementAccount ?? null,
      status: "open",
    });
  }

  return {
    totalQty,
    averageCost: totalQty > 0 ? totalBasis / totalQty : 0,
    template: rows[rows.length - 1],
    openLots: openLots.sort((a, b) => a.purchaseDate.localeCompare(b.purchaseDate)),
  };
}

function cloneTradeLot(lot: TradeLot): TradeLot {
  return { ...lot };
}

function cloneSoldLot(lot: SoldLot): SoldLot {
  return { ...lot };
}

type RecalcContext = {
  etfProfitTarget: number;
  stockProfitTarget: number;
  traderModeEnabled?: boolean;
  useAISentimentForRecommendations: boolean;
  useRSIGatingForRecommendations: boolean;
  rsiPeriodForRecommendations: number;
  rsiOversoldThresholdForRecommendations: number;
  rsiOverboughtThresholdForRecommendations: number;
  rsiHysteresisPointsForRecommendations: number;
  rsiMinRisingDaysForRecommendations: number;
  sellOnlyLongTermQualified: boolean;
  useMarketRegimeCashTilt?: boolean;
  marketOutlookPrefersCash?: boolean;
  marketOutlookCashTargetPct?: number;
  marketOutlookLabel?: string;
  cashSharePct?: number;
  availableCash?: number;
  retirementAvailableCash?: number;
  lotsBySymbol: Record<string, { open: TradeLot[]; sold: SoldLot[] }>;
  escalatingSymbols?: Set<string>;
};

type ShortlistContext = Pick<State, "riskAppetite" | "enableRiskFilter" | "limitWatchlistSize" | "diversifyShortlistBySector" | "guideEtfShareByRisk" | "etfShareMinPctLow" | "etfShareMaxPctLow" | "etfShareMinPctMedium" | "etfShareMaxPctMedium" | "etfShareMinPctHigh" | "etfShareMaxPctHigh" | "marketOutlookCashTargetRiskOn" | "marketOutlookCashTargetNeutral" | "marketOutlookCashTargetElevated" | "marketOutlookCashTargetRiskOff" | "marketOutlookCashTargetSevere" | "traderModeEnabled"> & {
  fixedIncomeByAccount?: Record<string, number>;
  useMarketRegimeCashTilt?: boolean;
  marketOutlook?: MarketOutlook | null;
};
type DeriveOptions = {
  shouldRecalculateLimits?: boolean;
  forceRecalculateAllHoldingLimits?: boolean;
};

async function requestOptimizedStrategy(
  stock: StockHolding,
  state: Pick<
    State,
    | "portfolioSize"
    | "etfProfitTarget"
    | "stockProfitTarget"
    | "useRSIGatingForRecommendations"
    | "stocks"
    | "riskAppetite"
    | "guideEtfShareByRisk"
    | "etfShareMinPctLow"
    | "etfShareMaxPctLow"
    | "etfShareMinPctMedium"
    | "etfShareMaxPctMedium"
    | "etfShareMinPctHigh"
    | "etfShareMaxPctHigh"
  >
): Promise<OptimizedStrategyPayload> {
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
  const history = await loadHistoricalPayloadForSymbol(stock.symbol, 252 * 5 + 280);
  if (countValidHistoricalCloses(history) < 252) {
    throw new Error(`Insufficient historical data for ${stock.symbol}. Need about 1 year of daily closes.`);
  }

  const response = await fetch(`${basePath}/api/python/optimization`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      symbol: stock.symbol,
      history,
      quantity: stock.quantity,
      averageCost: stock.averageCost,
      analystTarget: stock.analystTarget,
      analystAvg: stock.analystAvg,
      marketCap: stock.marketCap,
      peg: stock.peg,
      isETF: stock.isETF,
      rsiPeriod: stock.rsiPeriod,
      rsiOversoldThreshold: stock.rsiOversoldThreshold,
      rsiOverboughtThreshold: stock.rsiOverboughtThreshold,
      rsiHysteresisPoints: stock.rsiHysteresisPoints,
      rsiMinRisingDays: stock.rsiMinRisingDays,
      portfolioSize: state.portfolioSize,
      watchlistCount: recommendedWatchlistSize(state.portfolioSize),
      etfConcentrationFactor:
        stock.isETF === true
          ? etfConcentrationFactorFromGuidance(
              state.stocks.filter(
                (item) => item.isETF === true && item.excludeFromShortlist !== true && item.symbol !== "$CASH"
              ).length,
              state.portfolioSize,
              {
                riskAppetite: state.riskAppetite,
                guideEtfShareByRisk: state.guideEtfShareByRisk,
                etfShareMinPctLow: state.etfShareMinPctLow,
                etfShareMaxPctLow: state.etfShareMaxPctLow,
                etfShareMinPctMedium: state.etfShareMinPctMedium,
                etfShareMaxPctMedium: state.etfShareMaxPctMedium,
                etfShareMinPctHigh: state.etfShareMinPctHigh,
                etfShareMaxPctHigh: state.etfShareMaxPctHigh,
              }
            )
          : 1,
      etfMinPortfolioRatio:
        stock.isETF === true && state.guideEtfShareByRisk !== false
          ? Math.round(
              (etfShareRangeForRisk(state.riskAppetite, state).min +
                etfShareRangeForRisk(state.riskAppetite, state).max) /
                2
            ) / 100
          : 0,
      etfCount:
        stock.isETF === true
          ? state.stocks.filter(
              (item) => item.isETF === true && item.excludeFromShortlist !== true && item.symbol !== "$CASH"
            ).length
          : 0,
      etfProfitTargetPercent: state.etfProfitTarget,
      stockProfitTargetPercent: state.stockProfitTarget,
      useRSIGating: state.useRSIGatingForRecommendations,
    }),
  });

  const payload = (await response.json().catch(() => null)) as
    | { error?: string; strategy?: OptimizedStrategyPayload }
    | null;

  if (!response.ok || !payload?.strategy) {
    throw new Error(payload?.error || `Optimization failed for ${stock.symbol}`);
  }

  return payload.strategy;
}

function reduceOpenLotsFifo(openLots: TradeLot[], qtyToSell: number): TradeLot[] {
  let remaining = qtyToSell;
  const next = [...openLots]
    .map((lot) => ({ ...lot }))
    .sort((a, b) => a.purchaseDate.localeCompare(b.purchaseDate));

  for (let i = 0; i < next.length && remaining > 0; i += 1) {
    const lot = next[i];
    const sellQty = Math.min(remaining, lot.quantity);
    lot.quantity -= sellQty;
    lot.status = lot.quantity <= 1e-6 ? "fullySold" : "partiallySold";
    remaining -= sellQty;
  }

  return next
    .filter((lot) => lot.quantity > 1e-6)
    .sort((a, b) => a.purchaseDate.localeCompare(b.purchaseDate));
}

function parseCsvIsoDateToEpoch(value: string | undefined): number | null {
  const raw = value?.trim();
  if (!raw) return null;
  const normalized = raw.length >= 10 ? raw.slice(0, 10) : raw;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : null;
}

function reduceOpenLotsFifoForAccount(
  openLots: TradeLot[],
  qtyToSell: number,
  account: string,
  options?: { saleDate?: string }
): { openLots: TradeLot[]; sold: Array<{ quantity: number; costBasis: number; account?: string; isRetirementAccount?: boolean | null }> } {
  let remaining = Math.max(0, qtyToSell);
  const sold: Array<{ quantity: number; costBasis: number; account?: string; isRetirementAccount?: boolean | null }> = [];
  const targetKey = normalizeAccountKey(account);
  const saleDateCutoff = parseCsvIsoDateToEpoch(options?.saleDate);
  const next = [...openLots]
    .map((lot) => ({ ...lot }))
    .sort((a, b) => a.purchaseDate.localeCompare(b.purchaseDate));

  for (let i = 0; i < next.length && remaining > 0; i += 1) {
    const lot = next[i];
    if (normalizeAccountKey(lot.account) !== targetKey) continue;
    if (saleDateCutoff != null) {
      const lotDate = parseCsvIsoDateToEpoch(lot.purchaseDate);
      if (lotDate != null && lotDate > saleDateCutoff) continue;
    }

    const soldFromLot = Math.min(remaining, lot.quantity);
    if (soldFromLot <= 0) continue;

    lot.quantity -= soldFromLot;
    lot.status = lot.quantity <= 1e-6 ? "fullySold" : "partiallySold";
    remaining -= soldFromLot;
    sold.push({
      quantity: soldFromLot,
      costBasis: lot.costBasis,
      account: lot.account,
      isRetirementAccount: lot.isRetirementAccount ?? null,
    });
  }

  return {
    openLots: next
      .filter((lot) => lot.quantity > 1e-6)
      .sort((a, b) => a.purchaseDate.localeCompare(b.purchaseDate)),
    sold,
  };
}

function reduceOpenLotById(openLots: TradeLot[], lotId: string, qtyToSell: number): TradeLot[] {
  const next = openLots.map((lot) => ({ ...lot }));
  const target = next.find((lot) => lot.id === lotId);
  if (!target) return next;

  const sellQty = Math.min(qtyToSell, Math.max(0, target.quantity));
  target.quantity -= sellQty;
  target.status = target.quantity <= 1e-6 ? "fullySold" : "partiallySold";

  return next
    .filter((lot) => lot.quantity > 1e-6)
    .sort((a, b) => a.purchaseDate.localeCompare(b.purchaseDate));
}

function openLotCostBasis(openLots: TradeLot[] | undefined): number {
  if (!openLots?.length) return 0;
  return openLots.reduce((sum, lot) => sum + Math.max(0, lot.quantity) * Math.max(0, lot.costBasis), 0);
}

function holdingOpenCostBasis(
  stock: StockHolding | undefined,
  lots: { open: TradeLot[] } | undefined
): number {
  if (lots) return openLotCostBasis(lots.open);
  if (!stock) return 0;
  return Math.max(0, stock.quantity) * Math.max(0, stock.averageCost);
}

function totalOpenCostBasis(
  stockMap: Map<string, StockHolding>,
  lotsBySymbol: Record<string, { open: TradeLot[]; sold: SoldLot[] }>
): number {
  const symbols = new Set<string>([...stockMap.keys(), ...Object.keys(lotsBySymbol)]);
  let total = 0;
  for (const symbol of symbols) {
    if (isCashSymbol(symbol)) continue;
    total += holdingOpenCostBasis(stockMap.get(symbol), lotsBySymbol[symbol]);
  }
  return total;
}

function positionsByAccountSymbol(
  stockMap: Map<string, StockHolding>,
  lotsBySymbol: Record<string, { open: TradeLot[]; sold?: SoldLot[] }>
): Map<string, { name: string; qty: number; basis: number }> {
  const byKey = new Map<string, { name: string; qty: number; basis: number }>();
  const add = (account: string | undefined, symbol: string, qty: number, basis: number) => {
    if (!(qty > 1e-6)) return;
    const name = displayAccount(account);
    const key = `${name.toLowerCase()}|${symbol.toUpperCase()}`;
    const existing = byKey.get(key);
    if (existing) {
      existing.qty += qty;
      existing.basis += basis;
    } else {
      byKey.set(key, { name, qty, basis });
    }
  };

  const symbols = new Set<string>([...stockMap.keys(), ...Object.keys(lotsBySymbol)]);
  for (const symbol of symbols) {
    if (isCashSymbol(symbol)) continue;
    const openLots = lotsBySymbol[symbol]?.open;
    // An empty lot book means the position was sold. Do not recreate it from a stale
    // holding quantity, or the cash credit is clawed back as a buy in Default Account.
    if (openLots) {
      for (const lot of openLots) {
        const qty = Math.max(0, lot.quantity);
        add(lot.account, symbol, qty, qty * Math.max(0, lot.costBasis));
      }
      continue;
    }
    const stock = stockMap.get(symbol);
    const qty = Math.max(0, stock?.quantity ?? 0);
    add(undefined, symbol, qty, qty * Math.max(0, stock?.averageCost ?? 0));
  }
  return byKey;
}

function cashDeltasFromDetectedQtyChanges(
  pre: Map<string, { name: string; qty: number; basis: number }>,
  post: Map<string, { name: string; qty: number; basis: number }>,
  options?: {
    explicitSoldQtyByAccountSymbol?: Map<string, number>;
    explicitSoldProceedsByAccountSymbol?: Map<string, number>;
    lastPriceBySymbol?: Map<string, number>;
    splitAdjustedSymbols?: Set<string>;
  }
): Map<string, { name: string; delta: number }> {
  const cash = new Map<string, { name: string; delta: number }>();
  const add = (name: string, amount: number) => {
    if (Math.abs(amount) <= 1e-6) return;
    const key = name.toLowerCase();
    const existing = cash.get(key);
    if (existing) existing.delta += amount;
    else cash.set(key, { name, delta: amount });
  };

  const remainingExplicitSoldByAccountSymbol = new Map(options?.explicitSoldQtyByAccountSymbol ?? []);
  const remainingExplicitProceedsByAccountSymbol = new Map(options?.explicitSoldProceedsByAccountSymbol ?? []);
  const keys = new Set<string>([...pre.keys(), ...post.keys()]);
  for (const key of keys) {
    const before = pre.get(key);
    const after = post.get(key);
    const name = before?.name ?? after?.name ?? "";
    const symbol = (key.split("|")[1] ?? "").toUpperCase();
    const preQty = before?.qty ?? 0;
    const postQty = after?.qty ?? 0;
    const preBasis = before?.basis ?? 0;
    const postBasis = after?.basis ?? 0;
    const soldQty = Math.max(0, preQty - postQty);
    const boughtQty = Math.max(0, postQty - preQty);
    const remainingExplicitQty = remainingExplicitSoldByAccountSymbol.get(key) ?? 0;
    const claimedExplicit = Math.min(soldQty, remainingExplicitQty);
    if (claimedExplicit > 1e-6 && remainingExplicitQty > 1e-6) {
      const remainingProceeds = remainingExplicitProceedsByAccountSymbol.get(key) ?? 0;
      const explicitPrice = remainingProceeds / remainingExplicitQty;
      add(name, claimedExplicit * explicitPrice);
      remainingExplicitSoldByAccountSymbol.set(key, remainingExplicitQty - claimedExplicit);
      remainingExplicitProceedsByAccountSymbol.set(key, remainingProceeds - claimedExplicit * explicitPrice);
    }
    if (isSplitNeutralHoldingChange(preQty, postQty, preBasis, postBasis)) {
      if (symbol) options?.splitAdjustedSymbols?.add(symbol);
      continue;
    }
    const inferredSoldQty = Math.max(0, soldQty - claimedExplicit);
    if (inferredSoldQty > 1e-6 && preQty > 1e-6) {
      const lastPrice = options?.lastPriceBySymbol?.get(symbol) ?? 0;
      const creditPrice = lastPrice > 0 ? lastPrice : preBasis / preQty;
      add(name, inferredSoldQty * creditPrice);
    }
    if (boughtQty > 1e-6) {
      const addedCost = Math.max(0, postBasis - preBasis);
      const unitCost = addedCost > 1e-6 ? addedCost / boughtQty : postBasis / postQty;
      add(name, -(boughtQty * unitCost));
    }
  }
  // Do not auto-credit unmatched explicit SELL proceeds.
  // If imported trades don't correspond to an actual quantity reduction this pass
  // (for example, replaying the same CSV snapshot again), crediting leftovers would
  // inflate cash on every re-import.
  return cash;
}

function soldLotMatchesImportedTrade(
  lot: SoldLot,
  trade: { qty: number; price: number; tradeDate: string },
  account: string
): boolean {
  const lotDay = (lot.saleDate ?? "").slice(0, 10);
  const tradeDay = (trade.tradeDate ?? "").slice(0, 10);
  return (
    normalizeAccountKey(lot.account) === normalizeAccountKey(account) &&
    Math.abs(lot.quantity - trade.qty) <= 1e-6 &&
    Math.abs(lot.salePrice - trade.price) <= 0.01 &&
    lotDay === tradeDay
  );
}

function sellCoverageKey(account: string, symbol: string, tradeDate: string, price: number): string {
  return `${normalizeAccountKey(account)}|${symbol.toUpperCase()}|${(tradeDate ?? "").slice(0, 10)}|${price.toFixed(2)}`;
}

function accountHasLotHistory(
  lots: { open: TradeLot[]; sold: SoldLot[] } | undefined,
  account: string
): boolean {
  if (!lots) return false;
  const key = normalizeAccountKey(account);
  if (lots.open.some((lot) => normalizeAccountKey(lot.account) === key && lot.quantity > 1e-6)) return true;
  return lots.sold.some((lot) => normalizeAccountKey(lot.account) === key);
}

function hasOpenLotWithPurchase(
  openLots: TradeLot[],
  account: string,
  purchaseDate: string | undefined,
  price: number
): boolean {
  const key = normalizeAccountKey(account);
  const day = purchaseDate?.trim() ? canonicalLotPurchaseDate(purchaseDate) : "";
  return openLots.some((lot) => {
    if (normalizeAccountKey(lot.account) !== key || lot.quantity <= 1e-6) return false;
    if (Math.abs(lot.costBasis - price) > 0.01) return false;
    if (!day) return true;
    return canonicalLotPurchaseDate(lot.purchaseDate) === day;
  });
}

function explicitSellKey(account: string, symbol: string): string {
  return `${normalizeAccountKey(account)}|${symbol.toUpperCase()}`;
}

function accountForImportedSell(
  trade: { symbol: string; account?: string },
  pre: Map<string, { name: string; qty: number; basis: number }>,
  importedAccountsBySymbol?: Map<string, Set<string>>
): string {
  const explicit = trade.account?.trim();
  if (explicit) return displayAccount(explicit);
  const symbolKey = trade.symbol.toUpperCase();
  const importedAccounts = importedAccountsBySymbol?.get(symbolKey);
  if (importedAccounts && importedAccounts.size === 1) {
    const [onlyImportedAccount] = importedAccounts;
    if (onlyImportedAccount) {
      return onlyImportedAccount;
    }
  }
  const suffix = `|${trade.symbol.toUpperCase()}`;
  const matching = [...pre.entries()].filter(([key]) => key.endsWith(suffix));
  if (matching.length === 1) return matching[0][1].name;
  if (matching.length > 1) {
    if (importedAccounts && importedAccounts.size > 1) {
      const intersecting = matching
        .map(([, value]) => value.name)
        .filter((name) => importedAccounts.has(name));
      if (intersecting.length === 1) {
        return intersecting[0];
      }
    }

    const ranked = matching
      .map(([, value]) => value)
      .sort((lhs, rhs) => {
        if (Math.abs(lhs.qty - rhs.qty) > 1e-6) return rhs.qty - lhs.qty;
        const lhsDefault = lhs.name === DEFAULT_ACCOUNT;
        const rhsDefault = rhs.name === DEFAULT_ACCOUNT;
        if (lhsDefault !== rhsDefault) return lhsDefault ? 1 : -1;
        return lhs.name.localeCompare(rhs.name);
      });
    if (ranked[0]) return ranked[0].name;
  }
  return "";
}

function summarizeOpenLots(openLots: TradeLot[]) {
  const totalQty = openLots.reduce((sum, lot) => sum + Math.max(0, lot.quantity), 0);
  const totalBasis = openLots.reduce((sum, lot) => sum + Math.max(0, lot.quantity) * Math.max(0, lot.costBasis), 0);
  return {
    quantity: totalQty,
    averageCost: totalQty > 0 ? totalBasis / totalQty : 0,
  };
}

function normalizeAccountKey(value: string | undefined | null): string {
  return displayAccount(value).toLowerCase();
}

/** Lot + fixed-income + saved profile labels for case-insensitive reuse on writes. */
function knownPortfolioAccountNames(
  lotsBySymbol: Record<string, { open?: Array<{ account?: string | null }> } | undefined>,
  fixedIncomeByAccount?: Record<string, number> | null
): string[] {
  const extras: string[] = [];
  for (const bundle of Object.values(lotsBySymbol)) {
    for (const lot of bundle?.open ?? []) {
      extras.push(displayAccount(lot.account));
    }
  }
  for (const account of Object.keys(fixedIncomeByAccount ?? {})) {
    extras.push(account);
  }
  return knownAccountNames({ extra: extras });
}

/** Risk–return score + iOS-aligned recommendation (same as `RecommendationEngine` + `calculateScore`). */
function recalcHolding(
  s: StockHolding,
  ctx: RecalcContext
): StockHolding {
  const score = resolveHoldingScore(s);
  const selectedTarget = s.isETF ? undefined : selectedAnalystTarget(s).value;
  const price = s.lastPrice ?? 0;
  const upsidePercent =
    selectedTarget != null && selectedTarget > 0 && price > 0
      ? ((selectedTarget - price) / price) * 100
      : s.upsidePercent;
  const next = { ...s, score, upsidePercent };
  const lots = ctx.lotsBySymbol[s.symbol] ?? { open: [], sold: [] };
  const recommendation = buildRecommendation(next, {
      closes: getRecommendationHistoryCloses(next.symbol),
      etfProfitTarget: ctx.etfProfitTarget,
      stockProfitTarget: ctx.stockProfitTarget,
      useTraderMode: ctx.traderModeEnabled === true,
      useAISentiment: ctx.traderModeEnabled === true ? ctx.useAISentimentForRecommendations : false,
      useMarketRegimeCashTilt: ctx.useMarketRegimeCashTilt === true,
      // Pause BUY/ADD whenever cash is below the outlook target (tilt on).
      // Cash-raise sells still use marketOutlookPrefersCash (bearish only).
      pauseBuysForOutlook: ctx.useMarketRegimeCashTilt === true,
      marketOutlookCashTargetPct: ctx.marketOutlookCashTargetPct,
      marketOutlookLabel: ctx.marketOutlookLabel,
      cashSharePct: ctx.cashSharePct,
      availableCash: ctx.availableCash,
      useRSIGating: ctx.traderModeEnabled === true ? ctx.useRSIGatingForRecommendations : false,
      rsiPeriod: 14,
      rsiOversoldThreshold: 30,
      rsiOverboughtThreshold: 70,
      rsiHysteresisPoints: 5,
      rsiMinRisingDays: 2,
      sellOnlyLongTermQualified: ctx.sellOnlyLongTermQualified,
      escalatingEntry:
        next.isETF === true ||
        next.includeInShortlist === true ||
        ctx.escalatingSymbols?.has(next.symbol) === true,
      retirementAvailableCash: ctx.retirementAvailableCash,
      openLots: lots.open,
      soldLots: lots.sold,
    });
  const period = next.shortSMA ?? 50;
  const today = localCalendarDay();
  const alreadyToday =
    (next.movingAvg ?? 0) > 0 && next.movingAvgPeriod === period && next.movingAvgComputedOn === today;
  const movingAvg = recommendation.movingAvg > 0 ? recommendation.movingAvg : next.movingAvg;
  return {
    ...next,
    movingAvg,
    movingAvgPeriod: (movingAvg ?? 0) > 0 ? period : next.movingAvgPeriod,
    movingAvgComputedOn: alreadyToday ? today : recommendation.movingAvg > 0 ? today : next.movingAvgComputedOn,
    recommendation,
  };
}

function estimatedSpendForBuyAction(stock: StockHolding): number {
  const currentPrice = Math.max(0, stock.lastPrice ?? 0);
  if (!(currentPrice > 0)) return 0;

  const transactionLimit = Math.max(0, stock.transactionLimit ?? 2500);
  const stockLimit = Math.max(0, stock.stockLimit ?? 10_000);
  const costBasis = Math.max(0, stock.quantity) * Math.max(0, stock.averageCost);
  const maxAccumulationLimit = Math.max(stockLimit, stockLimit * 2);
  const remainingCapacity = Math.max(0, maxAccumulationLimit - costBasis);
  const cappedByTrade =
    transactionLimit > 0
      ? Math.min(transactionLimit, remainingCapacity > 0 ? remainingCapacity : transactionLimit)
      : remainingCapacity;
  const baseSpend = cappedByTrade > 0 ? cappedByTrade : Math.min(currentPrice, remainingCapacity > 0 ? remainingCapacity : currentPrice);
  return Math.max(currentPrice, baseSpend);
}

function applyCashAwareBuyPrioritization(
  stocks: StockHolding[],
  options: {
    cashEquivalentBalance: number;
    investedAmount: number;
    useMarketRegimeCashTilt: boolean;
    marketOutlookPrefersCash?: boolean;
    marketOutlookCashTargetPct?: number;
    rotationFundedSymbols?: Set<string>;
  }
): StockHolding[] {
  const candidates = stocks
    .map((stock, index) => ({ stock, index }))
    .filter(({ stock }) => stock.recommendation?.action === "BUY" || stock.recommendation?.action === "ADD")
    .map(({ stock, index }) => {
      const spend = estimatedSpendForBuyAction(stock);
      const scorePriority = stock.isETF === true ? 55 : stock.score ?? 0;
      const shortlistBoost = stock.isInWatchlistSize ? 1000 : 0;
      const expected = stock.recommendation?.expectedReturnPct ?? 0;
      return { index, spend, priority: shortlistBoost + (scorePriority * 10) + expected };
    })
    .filter((item) => item.spend > 0);

  if (candidates.length === 0) return stocks;

  const cashEquivalentBalance = Math.max(0, options.cashEquivalentBalance);
  const reserveCash = options.useMarketRegimeCashTilt && options.marketOutlookPrefersCash === true && options.marketOutlookCashTargetPct != null
    ? Math.max(
        0,
        Math.min(
          cashEquivalentBalance,
          options.investedAmount * Math.max(0, Math.min(1, options.marketOutlookCashTargetPct / 100))
        )
      )
    : 0;
  let remainingDeployableCash = Math.max(0, cashEquivalentBalance - reserveCash);

  const sorted = [...candidates].sort((a, b) => {
    if (a.priority === b.priority) {
      const symbolA = stocks[a.index]?.symbol ?? "";
      const symbolB = stocks[b.index]?.symbol ?? "";
      return symbolA.localeCompare(symbolB);
    }
    return b.priority - a.priority;
  });

  const next = [...stocks];
  for (const candidate of sorted) {
    const current = next[candidate.index];
    const rec = current?.recommendation;
    if (!current || !rec) continue;

    if (options.rotationFundedSymbols?.has(current.symbol)) {
      continue;
    }

    if (remainingDeployableCash + 0.01 >= candidate.spend) {
      remainingDeployableCash -= candidate.spend;
      continue;
    }

    const reservePct = cashEquivalentBalance > 0 ? (reserveCash / cashEquivalentBalance) * 100 : 0;
    next[candidate.index] = {
      ...current,
      recommendation: {
        ...rec,
        action: rec.action === "BUY" ? "WAIT_BUY" : "WAIT_ADD",
        comments:
          `Cash-aware prioritization deferred this buy to avoid over-consuming deployable cash. ` +
          `Reserved ${reservePct.toFixed(0)}% cash-equivalent buffer for outlook and higher-ranked buys first.`,
      },
    };
  }

  return next;
}

function derivePortfolioState(
  stocksInput: StockHolding[],
  cashBalance: number,
  recalcCtx: RecalcContext,
  shortlistCtx: ShortlistContext,
  options?: DeriveOptions
): { stocks: StockHolding[]; portfolioSize: number } {
  const shouldRecalculateLimits = options?.shouldRecalculateLimits ?? true;

  const scoredStocks = stocksInput
    .filter((stock) => stock.symbol.trim().toUpperCase() !== "$CASH")
    .map((stock) => {
    const bundle = recalcCtx.lotsBySymbol[stock.symbol];
    if (!bundle) return { ...stock, score: resolveHoldingScore(stock) };
    const summary = summarizeOpenLots(bundle.open);
    const quantity = summary.quantity;
    const averageCost = quantity > 0 ? summary.averageCost : 0;
    const synced = { ...stock, quantity, averageCost };
    return { ...synced, score: resolveHoldingScore(synced) };
  });
  const portfolioSize =
    scoredStocks.reduce((sum, stock) => sum + stock.quantity * (stock.lastPrice ?? 0), 0) +
    cashBalance +
    fixedIncomeTotal(shortlistCtx.fixedIncomeByAccount);
  const idealWatchlistSize = recommendedWatchlistSize(portfolioSize);

  let stocksWithLimits = scoredStocks;
  const etfCount = stocksWithLimits.filter(
    (stock) => stock.isETF === true && stock.excludeFromShortlist !== true && stock.symbol !== "$CASH"
  ).length;
  const etfRange = etfShareRangeForRisk(shortlistCtx.riskAppetite, shortlistCtx);
  const etfMinRatio =
    shortlistCtx.guideEtfShareByRisk === false ? 0 : Math.round((etfRange.min + etfRange.max) / 2) / 100;
  const etfFactor = etfConcentrationFactorFromGuidance(etfCount, portfolioSize, {
    riskAppetite: shortlistCtx.riskAppetite,
    guideEtfShareByRisk: shortlistCtx.guideEtfShareByRisk,
    etfShareMinPctLow: shortlistCtx.etfShareMinPctLow,
    etfShareMaxPctLow: shortlistCtx.etfShareMaxPctLow,
    etfShareMinPctMedium: shortlistCtx.etfShareMinPctMedium,
    etfShareMaxPctMedium: shortlistCtx.etfShareMaxPctMedium,
    etfShareMinPctHigh: shortlistCtx.etfShareMinPctHigh,
    etfShareMaxPctHigh: shortlistCtx.etfShareMaxPctHigh,
  });
  if (shouldRecalculateLimits) {
    const recommendedWatchlistSizeForLimits = shortlistCtx.limitWatchlistSize
      ? idealWatchlistSize
      : Math.max(stocksWithLimits.filter((stock) => stock.excludeFromShortlist !== true).length, 1);

    stocksWithLimits = stocksWithLimits.map((stock) => {
      const limits = calculateTradingLimits(
        portfolioSize,
        stock.isETF,
        stock.score,
        recommendedWatchlistSizeForLimits,
        stock.marketCap,
        stock.beta,
        stock.isETF === true ? etfFactor : 1,
        stock.isETF === true ? etfMinRatio : 0,
        stock.isETF === true ? etfCount : 0
      );
      return {
        ...stock,
        stockLimit: limits.stockLimit,
        transactionLimit: limits.transactionLimit,
      };
    });
  }

  const cashEquivalent = cashBalance + fixedIncomeTotal(shortlistCtx.fixedIncomeByAccount);
  const holdingsCostBasis = scoredStocks.reduce(
    (sum, stock) => sum + Math.max(0, stock.quantity) * Math.max(0, stock.averageCost ?? 0),
    0
  );
  const investedAmount = holdingsCostBasis + cashEquivalent;
  const outlookCtx: RecalcContext = {
    ...recalcCtx,
    traderModeEnabled: shortlistCtx.traderModeEnabled === true,
    useMarketRegimeCashTilt: shortlistCtx.useMarketRegimeCashTilt === true,
    marketOutlookPrefersCash: shortlistCtx.marketOutlook?.preferCash === true,
    marketOutlookCashTargetPct: shortlistCtx.marketOutlook && !shortlistCtx.marketOutlook.stale
      ? effectiveOutlookCashTargetPct(shortlistCtx.marketOutlook, {
          riskOn: shortlistCtx.marketOutlookCashTargetRiskOn ?? 10,
          neutral: shortlistCtx.marketOutlookCashTargetNeutral ?? 30,
          elevated: shortlistCtx.marketOutlookCashTargetElevated ?? 25,
          riskOff: shortlistCtx.marketOutlookCashTargetRiskOff ?? 35,
          severe: shortlistCtx.marketOutlookCashTargetSevere ?? 50,
        })
      : undefined,
    marketOutlookLabel: shortlistCtx.marketOutlook && !shortlistCtx.marketOutlook.stale
      ? shortlistCtx.marketOutlook.label
      : undefined,
    cashSharePct: cashEquivalentShareOfInvestedPct(
      cashBalance,
      fixedIncomeTotal(shortlistCtx.fixedIncomeByAccount),
      holdingsCostBasis
    ),
    availableCash: cashEquivalent,
    retirementAvailableCash: retirementCashAvailable(recalcCtx.lotsBySymbol),
    escalatingSymbols: preferredSymbolsForShortlistIndicator(stocksWithLimits, {
      limitWatchlistSize: shortlistCtx.limitWatchlistSize,
      enableRiskFilter: shortlistCtx.enableRiskFilter,
      riskAppetite: shortlistCtx.riskAppetite,
      portfolioSize,
      diversifyShortlistBySector: shortlistCtx.diversifyShortlistBySector !== false,
      guideEtfShareByRisk: shortlistCtx.guideEtfShareByRisk,
      etfShareMinPctLow: shortlistCtx.etfShareMinPctLow,
      etfShareMaxPctLow: shortlistCtx.etfShareMaxPctLow,
      etfShareMinPctMedium: shortlistCtx.etfShareMinPctMedium,
      etfShareMaxPctMedium: shortlistCtx.etfShareMaxPctMedium,
      etfShareMinPctHigh: shortlistCtx.etfShareMinPctHigh,
      etfShareMaxPctHigh: shortlistCtx.etfShareMaxPctHigh,
    }),
  };
  const recalcedStocks = stocksWithLimits.map((s) => recalcHolding(s, outlookCtx));

  const stocksWithRisk = recalcedStocks.map((stock) => ({
    ...stock,
    isVisibleInRisk: stockPassesRiskFilter(
      stock,
      shortlistCtx.riskAppetite,
      shortlistCtx.enableRiskFilter,
      analystTargetUpsidePct(stock.lastPrice, selectedAnalystTarget(stock).value)
    ),
  }));

  const shortlistedSymbols = new Set<string>();
  const preferredShortlistSymbols = preferredSymbolsForShortlistIndicator(stocksWithRisk, {
    limitWatchlistSize: shortlistCtx.limitWatchlistSize,
    enableRiskFilter: shortlistCtx.enableRiskFilter,
    riskAppetite: shortlistCtx.riskAppetite,
    portfolioSize,
    diversifyShortlistBySector: shortlistCtx.diversifyShortlistBySector !== false,
    guideEtfShareByRisk: shortlistCtx.guideEtfShareByRisk,
    etfShareMinPctLow: shortlistCtx.etfShareMinPctLow,
    etfShareMaxPctLow: shortlistCtx.etfShareMaxPctLow,
    etfShareMinPctMedium: shortlistCtx.etfShareMinPctMedium,
    etfShareMaxPctMedium: shortlistCtx.etfShareMaxPctMedium,
    etfShareMinPctHigh: shortlistCtx.etfShareMinPctHigh,
    etfShareMaxPctHigh: shortlistCtx.etfShareMaxPctHigh,
  });

  if (shortlistCtx.limitWatchlistSize) {
    const holdingSymbols = stocksWithRisk.filter((stock) => stock.quantity > 0 && stock.excludeFromShortlist !== true);
    const etfSymbols = stocksWithRisk.filter(
      (stock) => stock.isETF === true && stock.excludeFromShortlist !== true
    );
    const forceIncluded = stocksWithRisk
      .filter(
        (stock) =>
          stock.isETF !== true &&
          stock.excludeFromShortlist !== true &&
          stock.includeInShortlist === true
      )
      .sort((a, b) => a.symbol.localeCompare(b.symbol));
    const forceIncludedSymbols = new Set(forceIncluded.map((stock) => stock.symbol));
    const topN = rankedTopWatchlistCandidates(stocksWithRisk, {
      enableRiskFilter: shortlistCtx.enableRiskFilter,
      riskAppetite: shortlistCtx.riskAppetite,
      portfolioSize,
      diversifyBySector: shortlistCtx.diversifyShortlistBySector !== false,
      guideEtfShareByRisk: shortlistCtx.guideEtfShareByRisk,
      etfShareMinPctLow: shortlistCtx.etfShareMinPctLow,
      etfShareMaxPctLow: shortlistCtx.etfShareMaxPctLow,
      etfShareMinPctMedium: shortlistCtx.etfShareMinPctMedium,
      etfShareMaxPctMedium: shortlistCtx.etfShareMaxPctMedium,
      etfShareMinPctHigh: shortlistCtx.etfShareMinPctHigh,
      etfShareMaxPctHigh: shortlistCtx.etfShareMaxPctHigh,
    })
      .filter((stock) => !forceIncludedSymbols.has(stock.symbol))
      .slice(0, Math.max(rankedStockSlotsForTopN(stocksWithRisk, portfolioSize, shortlistCtx) - forceIncluded.length, 0));

    for (const stock of holdingSymbols) shortlistedSymbols.add(stock.symbol);
    for (const stock of etfSymbols) shortlistedSymbols.add(stock.symbol);
    for (const stock of forceIncluded) shortlistedSymbols.add(stock.symbol);
    for (const stock of topN) shortlistedSymbols.add(stock.symbol);
  } else {
    for (const stock of stocksWithRisk) {
      if (stock.excludeFromShortlist === true) continue;
      if (stock.quantity > 0 || stock.isETF === true || stock.isVisibleInRisk) {
        shortlistedSymbols.add(stock.symbol);
      }
    }
  }

  const stocks = stocksWithRisk.map((stock) => {
    const isShortlisted = shortlistedSymbols.has(stock.symbol);
    const isInWatchlistSize = shortlistCtx.limitWatchlistSize
      ? preferredShortlistSymbols.has(stock.symbol)
      : true;
    const gatedRec = isShortlisted
      ? offloadHoldingOutsideShortlistIfNeeded(stock.recommendation, stock, {
            enableRiskFilter: shortlistCtx.enableRiskFilter,
            limitWatchlistSize: shortlistCtx.limitWatchlistSize,
            diversifyShortlistBySector: shortlistCtx.diversifyShortlistBySector !== false,
            guideEtfShareByRisk: shortlistCtx.guideEtfShareByRisk,
            etfShareMinPctLow: shortlistCtx.etfShareMinPctLow,
            etfShareMaxPctLow: shortlistCtx.etfShareMaxPctLow,
            etfShareMinPctMedium: shortlistCtx.etfShareMinPctMedium,
            etfShareMaxPctMedium: shortlistCtx.etfShareMaxPctMedium,
            etfShareMinPctHigh: shortlistCtx.etfShareMinPctHigh,
            etfShareMaxPctHigh: shortlistCtx.etfShareMaxPctHigh,
            riskAppetite: shortlistCtx.riskAppetite,
            portfolioSize,
            cashBalance: cashEquivalent,
            cashSharePct: outlookCtx.cashSharePct,
            useMarketRegimeCashTilt: outlookCtx.useMarketRegimeCashTilt,
            marketOutlookPrefersCash: shortlistCtx.marketOutlook?.preferCash === true,
            marketOutlookCashTargetPct: outlookCtx.marketOutlookCashTargetPct,
            marketOutlookLabel: outlookCtx.marketOutlookLabel,
            allStocks: stocksWithRisk,
          }, { sellOnlyLongTermQualified: recalcCtx.sellOnlyLongTermQualified })
      : undefined;
    return {
      ...stock,
      isShortlisted,
      isInWatchlistSize,
      recommendation: gatedRec,
    };
  });

  const cashRaised = applyOutlookCashRaise(stocks, {
    enableRiskFilter: shortlistCtx.enableRiskFilter,
    limitWatchlistSize: shortlistCtx.limitWatchlistSize,
    diversifyShortlistBySector: shortlistCtx.diversifyShortlistBySector !== false,
    guideEtfShareByRisk: shortlistCtx.guideEtfShareByRisk,
    etfShareMinPctLow: shortlistCtx.etfShareMinPctLow,
    etfShareMaxPctLow: shortlistCtx.etfShareMaxPctLow,
    etfShareMinPctMedium: shortlistCtx.etfShareMinPctMedium,
    etfShareMaxPctMedium: shortlistCtx.etfShareMaxPctMedium,
    etfShareMinPctHigh: shortlistCtx.etfShareMinPctHigh,
    etfShareMaxPctHigh: shortlistCtx.etfShareMaxPctHigh,
    riskAppetite: shortlistCtx.riskAppetite,
    portfolioSize,
    cashBalance: cashEquivalent,
    cashSharePct: outlookCtx.cashSharePct,
    useMarketRegimeCashTilt: outlookCtx.useMarketRegimeCashTilt,
    marketOutlookPrefersCash: shortlistCtx.marketOutlook?.preferCash === true,
    marketOutlookCashTargetPct: outlookCtx.marketOutlookCashTargetPct,
    marketOutlookLabel: outlookCtx.marketOutlookLabel,
    allStocks: stocks,
  }, { sellOnlyLongTermQualified: recalcCtx.sellOnlyLongTermQualified });
  const rotated = applyLossRotationTowardShortlist(cashRaised, {
    limitWatchlistSize: shortlistCtx.limitWatchlistSize,
    enableRiskFilter: shortlistCtx.enableRiskFilter,
    riskAppetite: shortlistCtx.riskAppetite,
    portfolioSize,
    diversifyShortlistBySector: shortlistCtx.diversifyShortlistBySector !== false,
    guideEtfShareByRisk: shortlistCtx.guideEtfShareByRisk,
    etfShareMinPctLow: shortlistCtx.etfShareMinPctLow,
    etfShareMaxPctLow: shortlistCtx.etfShareMaxPctLow,
    etfShareMinPctMedium: shortlistCtx.etfShareMinPctMedium,
    etfShareMaxPctMedium: shortlistCtx.etfShareMaxPctMedium,
    etfShareMinPctHigh: shortlistCtx.etfShareMinPctHigh,
    etfShareMaxPctHigh: shortlistCtx.etfShareMaxPctHigh,
  });
  const minShareStocks =
    etfMinRatio > 0 && etfCount > 0
      ? rotated.stocks.map((stock) => {
          if (stock.isETF !== true) return stock;
          const stockLimit = (Math.max(0, portfolioSize) * etfMinRatio) / etfCount;
          return { ...stock, stockLimit, transactionLimit: stockLimit * 0.25 };
        })
      : rotated.stocks;
  const budgetedStocks = applyCashAwareBuyPrioritization(minShareStocks, {
    cashEquivalentBalance: cashEquivalent,
    investedAmount,
    useMarketRegimeCashTilt: outlookCtx.useMarketRegimeCashTilt === true,
    marketOutlookPrefersCash: shortlistCtx.marketOutlook?.preferCash === true,
    marketOutlookCashTargetPct: outlookCtx.marketOutlookCashTargetPct,
    rotationFundedSymbols: rotated.rotationFundedSymbols,
  });

  return { stocks: budgetedStocks, portfolioSize };
}

const defaultStock = (partial: Partial<StockHolding> & { symbol: string }): StockHolding => ({
  symbol: partial.symbol,
  name: partial.name,
  quantity: partial.quantity ?? 0,
  averageCost: partial.averageCost ?? 0,
  shortSMA: partial.shortSMA ?? 50,
  dynamicFactor: partial.dynamicFactor ?? 20,
  stockLimit: partial.stockLimit ?? 10000,
  transactionLimit: partial.transactionLimit ?? 2500,
  targetPrice: partial.targetPrice,
  pendingOptimization: partial.pendingOptimization ?? true,
  lastPrice: partial.lastPrice ?? partial.averageCost ?? 100,
  dailyChangePercent: partial.dailyChangePercent ?? 0,
  score: partial.score,
  upsidePercent: partial.upsidePercent,
  syncSkip: partial.syncSkip,
  isShortlisted: partial.isShortlisted ?? false,
  isVisibleInRisk: partial.isVisibleInRisk ?? false,
  isInWatchlistSize: partial.isInWatchlistSize ?? false,
  analystTarget: partial.analystTarget,
  analystTargetLow: partial.analystTargetLow,
  analystTargetMedian: partial.analystTargetMedian,
  analystTargetHigh: partial.analystTargetHigh,
  analystTargetMean: partial.analystTargetMean,
  analystAvg: partial.analystAvg ?? "4.2",
  beta: partial.beta ?? 1.1,
  marketCap: partial.marketCap,
  peg: partial.peg ?? 1.5,
  isETF: partial.isETF,
  movingAvg: partial.movingAvg,
  suppressTradeActions: partial.suppressTradeActions ?? false,
  excludeFromShortlist: partial.excludeFromShortlist ?? false,
  includeInShortlist: partial.includeInShortlist ?? false,
  enableRSIReversalGate: partial.enableRSIReversalGate ?? true,
  rsiPeriod: partial.rsiPeriod ?? 14,
  rsiOversoldThreshold: partial.rsiOversoldThreshold ?? 30,
  rsiOverboughtThreshold: partial.rsiOverboughtThreshold ?? 70,
  rsiHysteresisPoints: partial.rsiHysteresisPoints ?? 5,
  rsiMinRisingDays: partial.rsiMinRisingDays ?? 2,
  recommendation: undefined,
});

let localSettingsDirty = false;

/** True while Settings has unsaved edits that must not be overwritten by a cloud reload. */
export function localSettingsAreDirty(): boolean {
  return localSettingsDirty;
}

export function markLocalSettingsDirty(): void {
  localSettingsDirty = true;
}

export function clearLocalSettingsDirty(): void {
  localSettingsDirty = false;
}

export const usePortfolioStore = create<State>()(
  persist(
    (set, get) => ({
      cashBalance: 0,
      fixedIncomeByAccount: {},
      portfolioSize: 0,
      riskAppetite: "Medium",
      enableRiskFilter: true,
      limitWatchlistSize: true,
      diversifyShortlistBySector: false,
      guideEtfShareByRisk: true,
      etfShareMinPctLow: 52,
      etfShareMaxPctLow: 72,
      etfShareMinPctMedium: 28,
      etfShareMaxPctMedium: 48,
      etfShareMinPctHigh: 2,
      etfShareMaxPctHigh: 22,
      etfSharePercentUserSet: false,
      etfProfitTarget: 50,
      stockProfitTarget: 50,
      useAISentimentForRecommendations: false,
      useRSIGatingForRecommendations: false,
      rsiPeriodForRecommendations: 14,
      rsiOversoldThresholdForRecommendations: 30,
      rsiOverboughtThresholdForRecommendations: 70,
      rsiHysteresisPointsForRecommendations: 5,
      rsiMinRisingDaysForRecommendations: 2,
      sellOnlyLongTermQualified: false,
      useMarketRegimeCashTilt: false,
      marketOutlookCashTargetRiskOn: 10,
      marketOutlookCashTargetNeutral: 30,
      marketOutlookCashTargetElevated: 25,
      marketOutlookCashTargetRiskOff: 35,
      marketOutlookCashTargetSevere: 50,
      marketOutlook: null,
      traderModeEnabled: false,
      homeShowsAmountValues: true,
      timezone: "America/New_York",
      region: "US",
      stocks: [],
      lotsBySymbol: {},
      tradeJournal: [],
      onboardingComplete: false,
      optimizing: false,
      lastRefreshAt: null,
      lastLocalMutationAt: null,
      clearCachesOnReset: () => {
        if (typeof window !== "undefined") {
          localStorage.removeItem("stocks-pm-portfolio");
        }
      },
      setCash: (n, account) =>
        set((st) => {
          if (!hasExplicitAccount(account)) return {};
          const mutationAt = new Date().toISOString();
          const lots = replaceCashLots(migrateCashLots(st.lotsBySymbol, st.cashBalance), { [account.trim()]: n });
          const nextCash = cashLotQuantity(lots[CASH_SYMBOL]);
          const recalcCtx: RecalcContext = {
            etfProfitTarget: st.etfProfitTarget,
            stockProfitTarget: st.stockProfitTarget,
            useAISentimentForRecommendations: st.useAISentimentForRecommendations,
            useRSIGatingForRecommendations: st.useRSIGatingForRecommendations,
            rsiPeriodForRecommendations: st.rsiPeriodForRecommendations,
            rsiOversoldThresholdForRecommendations: st.rsiOversoldThresholdForRecommendations,
            rsiOverboughtThresholdForRecommendations: st.rsiOverboughtThresholdForRecommendations,
            rsiHysteresisPointsForRecommendations: st.rsiHysteresisPointsForRecommendations,
            rsiMinRisingDaysForRecommendations: st.rsiMinRisingDaysForRecommendations,
            sellOnlyLongTermQualified: st.sellOnlyLongTermQualified,
            lotsBySymbol: lots,
          };
          const fixedIncome = fixedIncomeTotal(st.fixedIncomeByAccount);
          const currentPortfolioSize =
            st.stocks.filter((s) => !isCashSymbol(s.symbol)).reduce((sum, s) => sum + s.quantity * (s.lastPrice ?? 0), 0) +
            st.cashBalance +
            fixedIncome;
          const newPortfolioSize =
            st.stocks.filter((s) => !isCashSymbol(s.symbol)).reduce((sum, s) => sum + s.quantity * (s.lastPrice ?? 0), 0) +
            nextCash +
            fixedIncome;
          const drift = currentPortfolioSize > 0 ? Math.abs(newPortfolioSize - currentPortfolioSize) / currentPortfolioSize : 0;
          const markPending = drift > 0.10;
          const derived = derivePortfolioState(st.stocks, nextCash, recalcCtx, st, {
            shouldRecalculateLimits: true,
            forceRecalculateAllHoldingLimits: drift > 0.10,
          });
          return {
            cashBalance: nextCash,
            lotsBySymbol: lots,
            stocks: markPending
              ? derived.stocks.map((stock) => ({ ...stock, pendingOptimization: true }))
              : derived.stocks,
            portfolioSize: derived.portfolioSize,
            lastLocalMutationAt: mutationAt,
          };
        }),
      applyCashLotsEdit: (amountsByAccount) => {
        let previousCash = 0;
        let nextCash = 0;
        let markedPending = false;
        set((st) => {
          const mutationAt = new Date().toISOString();
          previousCash = st.cashBalance;
          const incomingTotal = Object.values(amountsByAccount).reduce((sum, amount) => sum + Math.max(0, Number(amount) || 0), 0);
          const hasCashLots = (st.lotsBySymbol[CASH_SYMBOL]?.open ?? []).some((lot) => Math.abs(Number(lot.quantity) || 0) > 0.005);
          if (!hasCashLots && st.cashBalance > 0.005 && incomingTotal <= 0.005) {
            nextCash = st.cashBalance;
            return {};
          }
          const lots = replaceCashLots(migrateCashLots(st.lotsBySymbol, st.cashBalance), amountsByAccount);
          nextCash = cashLotQuantity(lots[CASH_SYMBOL]);
          const recalcCtx: RecalcContext = {
            etfProfitTarget: st.etfProfitTarget,
            stockProfitTarget: st.stockProfitTarget,
            useAISentimentForRecommendations: st.useAISentimentForRecommendations,
            useRSIGatingForRecommendations: st.useRSIGatingForRecommendations,
            rsiPeriodForRecommendations: st.rsiPeriodForRecommendations,
            rsiOversoldThresholdForRecommendations: st.rsiOversoldThresholdForRecommendations,
            rsiOverboughtThresholdForRecommendations: st.rsiOverboughtThresholdForRecommendations,
            rsiHysteresisPointsForRecommendations: st.rsiHysteresisPointsForRecommendations,
            rsiMinRisingDaysForRecommendations: st.rsiMinRisingDaysForRecommendations,
            sellOnlyLongTermQualified: st.sellOnlyLongTermQualified,
            lotsBySymbol: lots,
          };
          const fixedIncome = fixedIncomeTotal(st.fixedIncomeByAccount);
          const currentPortfolioSize =
            st.stocks.filter((s) => !isCashSymbol(s.symbol)).reduce((sum, s) => sum + s.quantity * (s.lastPrice ?? 0), 0) +
            st.cashBalance +
            fixedIncome;
          const newPortfolioSize =
            st.stocks.filter((s) => !isCashSymbol(s.symbol)).reduce((sum, s) => sum + s.quantity * (s.lastPrice ?? 0), 0) +
            nextCash +
            fixedIncome;
          const drift = currentPortfolioSize > 0 ? Math.abs(newPortfolioSize - currentPortfolioSize) / currentPortfolioSize : 0;
          markedPending = drift > 0.10;
          const derived = derivePortfolioState(st.stocks, nextCash, recalcCtx, st, {
            shouldRecalculateLimits: true,
            forceRecalculateAllHoldingLimits: drift > 0.10,
          });
          return {
            cashBalance: nextCash,
            lotsBySymbol: lots,
            stocks: markedPending
              ? derived.stocks.map((stock) => ({ ...stock, pendingOptimization: true }))
              : derived.stocks,
            portfolioSize: derived.portfolioSize,
            lastLocalMutationAt: mutationAt,
          };
        });
        return { previousCash, nextCash, markedPending };
      },
      applyFixedIncomeLotsEdit: (amountsByAccount, options) => {
        let previousFixedIncome = 0;
        let nextFixedIncome = 0;
        let previousCash = 0;
        let nextCash = 0;
        let markedPending = false;
        set((st) => {
          const mutationAt = new Date().toISOString();
          const previousByAccount = sanitizeFixedIncomeByAccount(st.fixedIncomeByAccount);
          previousFixedIncome = fixedIncomeTotal(previousByAccount);
          previousCash = st.cashBalance;
          const normalizedFixedIncome = sanitizeFixedIncomeByAccount(amountsByAccount);
          nextFixedIncome = fixedIncomeTotal(normalizedFixedIncome);
          // iOS Home treats this as a move between cash and fixed income for the same account.
          // Trading limits stay as they are, and holdings are not marked pending.
          let nextLots = migrateCashLots(st.lotsBySymbol, st.cashBalance);
          let cashTouched = false;
          const allAccounts = new Set<string>([
            ...Object.keys(previousByAccount),
            ...Object.keys(normalizedFixedIncome),
          ]);
          const fixedDeltas = new Map<string, { account: string; delta: number }>();
          for (const account of allAccounts) {
            const key = accountKey(account);
            const delta = (normalizedFixedIncome[account] ?? 0) - (previousByAccount[account] ?? 0);
            const current = fixedDeltas.get(key);
            fixedDeltas.set(key, { account: current?.account ?? account, delta: (current?.delta ?? 0) + delta });
          }
          // Release cash from reductions before funding increases.
          for (const { account, delta: fixedDelta } of [...fixedDeltas.values()].sort((a, b) => a.delta - b.delta)) {
            if (Math.abs(fixedDelta) < 0.005) continue;
            if (options?.adjustCash !== false) {
              nextLots = migrateCashLots(nextLots, st.cashBalance, account);
              nextLots = applyCashDelta(nextLots, account, -fixedDelta);
              if (hasExplicitAccount(account)) cashTouched = true;
            }
          }
          nextCash = cashBalanceAfter(nextLots[CASH_SYMBOL], st.cashBalance, cashTouched);
          if (!options?.skipCapitalFlow) {
            queueCapitalFlow({
              amount: nextFixedIncome - previousFixedIncome + (nextCash - previousCash),
              source: "fixed_income_edit",
              balanceBefore: previousCash,
              balanceAfter: nextCash,
            });
          }
          const recalcCtx: RecalcContext = {
            etfProfitTarget: st.etfProfitTarget,
            stockProfitTarget: st.stockProfitTarget,
            useAISentimentForRecommendations: st.useAISentimentForRecommendations,
            useRSIGatingForRecommendations: st.useRSIGatingForRecommendations,
            rsiPeriodForRecommendations: st.rsiPeriodForRecommendations,
            rsiOversoldThresholdForRecommendations: st.rsiOversoldThresholdForRecommendations,
            rsiOverboughtThresholdForRecommendations: st.rsiOverboughtThresholdForRecommendations,
            rsiHysteresisPointsForRecommendations: st.rsiHysteresisPointsForRecommendations,
            rsiMinRisingDaysForRecommendations: st.rsiMinRisingDaysForRecommendations,
            sellOnlyLongTermQualified: st.sellOnlyLongTermQualified,
            lotsBySymbol: nextLots,
          };
          markedPending = false;
          const derived = derivePortfolioState(st.stocks, nextCash, recalcCtx, {
            ...st,
            fixedIncomeByAccount: normalizedFixedIncome,
          }, {
            shouldRecalculateLimits: false,
          });
          return {
            cashBalance: nextCash,
            lotsBySymbol: nextLots,
            fixedIncomeByAccount: normalizedFixedIncome,
            stocks: derived.stocks,
            portfolioSize: derived.portfolioSize,
            lastLocalMutationAt: mutationAt,
          };
        });
        return { previousFixedIncome, nextFixedIncome, previousCash, nextCash, markedPending };
      },
      setSettings: (p, options) =>
        set((st) => {
          const mutationAt = new Date().toISOString();
          const userSet = etfSharePercentWasSet(p.etfSharePercentUserSet ?? st.etfSharePercentUserSet, st);
          const riskChanged = p.riskAppetite != null && p.riskAppetite !== st.riskAppetite;
          const patchHasBands =
            p.etfShareMinPctLow != null ||
            p.etfShareMaxPctLow != null ||
            p.etfShareMinPctMedium != null ||
            p.etfShareMaxPctMedium != null ||
            p.etfShareMinPctHigh != null ||
            p.etfShareMaxPctHigh != null;
          const preserved =
            riskChanged && userSet && !patchHasBands
              ? {
                  ...p,
                  ...etfShareBandsForAllRisks(etfShareRangeForRisk(st.riskAppetite, st)),
                  etfSharePercentUserSet: true,
                }
              : p;
          if (options?.deferRecalc) {
            return { ...preserved, lastLocalMutationAt: mutationAt };
          }
          const nextState = { ...st, ...preserved };
          const ctx: RecalcContext = {
            etfProfitTarget: nextState.etfProfitTarget,
            stockProfitTarget: nextState.stockProfitTarget,
            useAISentimentForRecommendations: nextState.useAISentimentForRecommendations,
            useRSIGatingForRecommendations: nextState.useRSIGatingForRecommendations,
            rsiPeriodForRecommendations: nextState.rsiPeriodForRecommendations,
            rsiOversoldThresholdForRecommendations: nextState.rsiOversoldThresholdForRecommendations,
            rsiOverboughtThresholdForRecommendations: nextState.rsiOverboughtThresholdForRecommendations,
            rsiHysteresisPointsForRecommendations: nextState.rsiHysteresisPointsForRecommendations,
            rsiMinRisingDaysForRecommendations: nextState.rsiMinRisingDaysForRecommendations,
            sellOnlyLongTermQualified: nextState.sellOnlyLongTermQualified,
            lotsBySymbol: st.lotsBySymbol,
          };
          const derived = derivePortfolioState(st.stocks, st.cashBalance, ctx, nextState, {
            shouldRecalculateLimits: true,
            forceRecalculateAllHoldingLimits:
              (preserved.limitWatchlistSize != null && preserved.limitWatchlistSize !== st.limitWatchlistSize) ||
              (preserved.diversifyShortlistBySector != null && preserved.diversifyShortlistBySector !== st.diversifyShortlistBySector) ||
              (preserved.guideEtfShareByRisk != null && preserved.guideEtfShareByRisk !== st.guideEtfShareByRisk) ||
              (preserved.etfShareMinPctLow != null && preserved.etfShareMinPctLow !== st.etfShareMinPctLow) ||
              (preserved.etfShareMaxPctLow != null && preserved.etfShareMaxPctLow !== st.etfShareMaxPctLow) ||
              (preserved.etfShareMinPctMedium != null && preserved.etfShareMinPctMedium !== st.etfShareMinPctMedium) ||
              (preserved.etfShareMaxPctMedium != null && preserved.etfShareMaxPctMedium !== st.etfShareMaxPctMedium) ||
              (preserved.etfShareMinPctHigh != null && preserved.etfShareMinPctHigh !== st.etfShareMinPctHigh) ||
              (preserved.etfShareMaxPctHigh != null && preserved.etfShareMaxPctHigh !== st.etfShareMaxPctHigh),
          });
          return { ...preserved, stocks: derived.stocks, portfolioSize: derived.portfolioSize, lastLocalMutationAt: mutationAt };
        }),
      addStock: (s) =>
        set((st) => {
          if (isCashSymbol(s.symbol)) return {};
          const mutationAt = new Date().toISOString();
          const ctx: RecalcContext = {
            etfProfitTarget: st.etfProfitTarget,
            stockProfitTarget: st.stockProfitTarget,
            useAISentimentForRecommendations: st.useAISentimentForRecommendations,
            useRSIGatingForRecommendations: st.useRSIGatingForRecommendations,
            rsiPeriodForRecommendations: st.rsiPeriodForRecommendations,
            rsiOversoldThresholdForRecommendations: st.rsiOversoldThresholdForRecommendations,
            rsiOverboughtThresholdForRecommendations: st.rsiOverboughtThresholdForRecommendations,
            rsiHysteresisPointsForRecommendations: st.rsiHysteresisPointsForRecommendations,
            rsiMinRisingDaysForRecommendations: st.rsiMinRisingDaysForRecommendations,
            sellOnlyLongTermQualified: st.sellOnlyLongTermQualified,
            lotsBySymbol: st.lotsBySymbol,
          };
          const stocks = [...st.stocks.filter((x) => x.symbol !== s.symbol.toUpperCase()), defaultStock({ ...s, symbol: s.symbol.toUpperCase() })];
          const derived = derivePortfolioState(stocks, st.cashBalance, ctx, st);
          return { stocks: derived.stocks, portfolioSize: derived.portfolioSize, lastLocalMutationAt: mutationAt };
        }),
      updateStock: (symbol, patch) =>
        set((st) => {
          const sym = symbol.toUpperCase();
          const mutationAt = new Date().toISOString();
          const ctx: RecalcContext = {
            etfProfitTarget: st.etfProfitTarget,
            stockProfitTarget: st.stockProfitTarget,
            useAISentimentForRecommendations: st.useAISentimentForRecommendations,
            useRSIGatingForRecommendations: st.useRSIGatingForRecommendations,
            rsiPeriodForRecommendations: st.rsiPeriodForRecommendations,
            rsiOversoldThresholdForRecommendations: st.rsiOversoldThresholdForRecommendations,
            rsiOverboughtThresholdForRecommendations: st.rsiOverboughtThresholdForRecommendations,
            rsiHysteresisPointsForRecommendations: st.rsiHysteresisPointsForRecommendations,
            rsiMinRisingDaysForRecommendations: st.rsiMinRisingDaysForRecommendations,
            sellOnlyLongTermQualified: st.sellOnlyLongTermQualified,
            lotsBySymbol: st.lotsBySymbol,
          };
          const stocks = st.stocks.map((s) => {
            if (s.symbol !== sym) return s;
            const next = { ...s, ...patch, symbol: sym };
            if (patchTouchesScoreInputs(patch)) next.score = undefined;
            return next;
          });
          const derived = derivePortfolioState(stocks, st.cashBalance, ctx, st);
          return { stocks: derived.stocks, portfolioSize: derived.portfolioSize, lastLocalMutationAt: mutationAt };
        }),
      bulkUpdateStocks: (patches, options) =>
        set((st) => {
          if (patches.length === 0) return {};
          const patchMap = new Map<string, Partial<StockHolding>>();
          for (const item of patches) {
            const symbol = item.symbol.trim().toUpperCase();
            if (!symbol || Object.keys(item.patch).length === 0) continue;
            const prev = patchMap.get(symbol);
            patchMap.set(symbol, prev ? { ...prev, ...item.patch } : item.patch);
          }
          if (patchMap.size === 0) return {};

          const ctx: RecalcContext = {
            etfProfitTarget: st.etfProfitTarget,
            stockProfitTarget: st.stockProfitTarget,
            useAISentimentForRecommendations: st.useAISentimentForRecommendations,
            useRSIGatingForRecommendations: st.useRSIGatingForRecommendations,
            rsiPeriodForRecommendations: st.rsiPeriodForRecommendations,
            rsiOversoldThresholdForRecommendations: st.rsiOversoldThresholdForRecommendations,
            rsiOverboughtThresholdForRecommendations: st.rsiOverboughtThresholdForRecommendations,
            rsiHysteresisPointsForRecommendations: st.rsiHysteresisPointsForRecommendations,
            rsiMinRisingDaysForRecommendations: st.rsiMinRisingDaysForRecommendations,
            sellOnlyLongTermQualified: st.sellOnlyLongTermQualified,
            lotsBySymbol: st.lotsBySymbol,
          };
          let etfClassChanged = false;
          const stocks = st.stocks.map((stock) => {
            const patch = patchMap.get(stock.symbol);
            if (!patch) return stock;
            if (patch.isETF !== undefined && patch.isETF !== stock.isETF) etfClassChanged = true;
            const next = { ...stock, ...patch, symbol: stock.symbol };
            if (patchTouchesScoreInputs(patch)) next.score = undefined;
            return next;
          });
          const derived = derivePortfolioState(stocks, st.cashBalance, ctx, st, {
            shouldRecalculateLimits: options?.shouldRecalculateLimits !== false || etfClassChanged,
          });
          return {
            stocks: derived.stocks,
            portfolioSize: derived.portfolioSize,
            ...(etfClassChanged ? { lastLocalMutationAt: new Date().toISOString() } : {}),
          };
        }),
      editOpenLot: (symbol, lotId, updates) =>
        set((st) => {
          const sym = symbol.trim().toUpperCase();
          const quantity = Number(updates.quantity);
          const costBasis = Number(updates.costBasis);
          const purchaseDate = updates.purchaseDate.trim();
          if (!sym || !lotId || quantity <= 0 || !Number.isFinite(quantity) || costBasis <= 0 || !Number.isFinite(costBasis) || !purchaseDate) {
            return {};
          }

          const existing = st.stocks.find((item) => item.symbol === sym);
          if (!existing) return {};

          const bundle = st.lotsBySymbol[sym];
          if (!bundle || bundle.open.length === 0) return {};

          const previous = bundle.open.find((lot) => lot.id === lotId);
          if (!previous) return {};
          const oldCost = previous.quantity * previous.costBasis;
          const cashDelta = oldCost - quantity * costBasis;

          const knownAccounts = knownPortfolioAccountNames(st.lotsBySymbol, st.fixedIncomeByAccount);
          const nextAccountRaw = updates.account?.trim() || "";
          if (!hasExplicitAccount(nextAccountRaw)) return {};
          const nextAccount = canonicalAccount(nextAccountRaw, knownAccounts);
          const openLots = bundle.open.map((lot) =>
            lot.id === lotId
              ? {
                  ...lot,
                  purchaseDate,
                  quantity,
                  costBasis,
                  account: nextAccount,
                  isRetirementAccount:
                    updates.isRetirementAccount == null ? null : Boolean(updates.isRetirementAccount),
                }
              : lot
          );

          openLots.sort((a, b) => a.purchaseDate.localeCompare(b.purchaseDate));
          let lots = {
            ...st.lotsBySymbol,
            [sym]: {
              open: openLots,
              sold: bundle.sold.map((lot) => ({ ...lot })),
            },
          };
          if (Math.abs(cashDelta) >= 0.005) {
            lots = migrateCashLots(lots, st.cashBalance, nextAccount);
            lots = applyCashDelta(lots, nextAccount, cashDelta, { confineToAccount: true });
          }
          const nextCash = Math.abs(cashDelta) >= 0.005 ? cashLotQuantity(lots[CASH_SYMBOL]) : st.cashBalance;
          const syncedHolding = summarizeOpenLots(openLots);
          const valueBefore = existing.quantity * valuationPrice(existing);
          const valueAfter = syncedHolding.quantity * valuationPrice({ lastPrice: existing.lastPrice, averageCost: syncedHolding.averageCost });
          queueCapitalFlow({
            amount: valueAfter - valueBefore + (nextCash - st.cashBalance),
            source: "lot_edit",
            flowType: "correction",
            balanceBefore: st.cashBalance,
            balanceAfter: nextCash,
          });
          const mutationAt = new Date().toISOString();
          const ctx: RecalcContext = {
            etfProfitTarget: st.etfProfitTarget,
            stockProfitTarget: st.stockProfitTarget,
            useAISentimentForRecommendations: st.useAISentimentForRecommendations,
            useRSIGatingForRecommendations: st.useRSIGatingForRecommendations,
            rsiPeriodForRecommendations: st.rsiPeriodForRecommendations,
            rsiOversoldThresholdForRecommendations: st.rsiOversoldThresholdForRecommendations,
            rsiOverboughtThresholdForRecommendations: st.rsiOverboughtThresholdForRecommendations,
            rsiHysteresisPointsForRecommendations: st.rsiHysteresisPointsForRecommendations,
            rsiMinRisingDaysForRecommendations: st.rsiMinRisingDaysForRecommendations,
            sellOnlyLongTermQualified: st.sellOnlyLongTermQualified,
            lotsBySymbol: lots,
          };
          const stocks = st.stocks.map((item) =>
            item.symbol === sym
              ? {
                  ...item,
                  quantity: syncedHolding.quantity,
                  averageCost: syncedHolding.quantity > 0 ? syncedHolding.averageCost : item.averageCost,
                }
              : item
          );
          const derived = derivePortfolioState(stocks, nextCash, ctx, st);
          return {
            stocks: derived.stocks,
            lotsBySymbol: lots,
            cashBalance: nextCash,
            portfolioSize: derived.portfolioSize,
            lastLocalMutationAt: mutationAt,
          };
        }),
      removeOpenLot: (symbol, lotId) =>
        set((st) => {
          const sym = symbol.trim().toUpperCase();
          if (!sym || !lotId) return {};

          const existing = st.stocks.find((item) => item.symbol === sym);
          if (!existing) return {};

          const bundle = st.lotsBySymbol[sym];
          if (!bundle || bundle.open.length === 0) return {};

          const openLots = bundle.open.filter((lot) => lot.id !== lotId);
          if (openLots.length === bundle.open.length) return {};

          const removedLot = bundle.open.find((lot) => lot.id === lotId)!;
          const credited = creditRemovedShares(
            {
              ...st.lotsBySymbol,
              [sym]: {
                open: openLots.sort((a, b) => a.purchaseDate.localeCompare(b.purchaseDate)),
                sold: bundle.sold.map((lot) => ({ ...lot })),
              },
            },
            st.cashBalance,
            existing,
            [removedLot],
            Math.max(0, removedLot.quantity)
          );
          const lots = credited.lots;
          const nextCash = credited.cash;

          const syncedHolding = summarizeOpenLots(openLots);
          const valueBefore = existing.quantity * valuationPrice(existing);
          const valueAfter = syncedHolding.quantity * valuationPrice({ lastPrice: existing.lastPrice, averageCost: syncedHolding.averageCost });
          queueCapitalFlow({
            amount: valueAfter - valueBefore + (nextCash - st.cashBalance),
            source: "lot_remove",
            flowType: "correction",
            balanceBefore: st.cashBalance,
            balanceAfter: nextCash,
          });
          const mutationAt = new Date().toISOString();
          const ctx: RecalcContext = {
            etfProfitTarget: st.etfProfitTarget,
            stockProfitTarget: st.stockProfitTarget,
            useAISentimentForRecommendations: st.useAISentimentForRecommendations,
            useRSIGatingForRecommendations: st.useRSIGatingForRecommendations,
            rsiPeriodForRecommendations: st.rsiPeriodForRecommendations,
            rsiOversoldThresholdForRecommendations: st.rsiOversoldThresholdForRecommendations,
            rsiOverboughtThresholdForRecommendations: st.rsiOverboughtThresholdForRecommendations,
            rsiHysteresisPointsForRecommendations: st.rsiHysteresisPointsForRecommendations,
            rsiMinRisingDaysForRecommendations: st.rsiMinRisingDaysForRecommendations,
            sellOnlyLongTermQualified: st.sellOnlyLongTermQualified,
            lotsBySymbol: lots,
          };
          const stocks = st.stocks.map((item) =>
            item.symbol === sym
              ? {
                  ...item,
                  quantity: syncedHolding.quantity,
                  averageCost: syncedHolding.quantity > 0 ? syncedHolding.averageCost : item.averageCost,
                }
              : item
          );
          const derived = derivePortfolioState(stocks, nextCash, ctx, st);
          return {
            stocks: derived.stocks,
            lotsBySymbol: lots,
            cashBalance: nextCash,
            portfolioSize: derived.portfolioSize,
            lastLocalMutationAt: mutationAt,
          };
        }),
      removeStock: (symbol) =>
        set((st) => {
          const mutationAt = new Date().toISOString();
          const sym = symbol.toUpperCase();
          const stocks = st.stocks.filter((s) => s.symbol.toUpperCase() !== sym);
          const removed = st.stocks.find((s) => s.symbol.toUpperCase() === sym);
          const kept = { ...st.lotsBySymbol };
          const removedLots: TradeLot[] = [];
          for (const key of Object.keys(kept)) {
            if (key.toUpperCase() === sym) {
              removedLots.push(...kept[key].open);
              delete kept[key];
            }
          }
          const shares = Math.max(0, removed?.quantity ?? 0);
          const { lots, cash: nextCash } = creditRemovedShares(kept, st.cashBalance, removed, removedLots, shares);
          queueCapitalFlow({
            amount: -shares * valuationPrice(removed) + (nextCash - st.cashBalance),
            source: "holding_remove",
            flowType: "correction",
            balanceBefore: st.cashBalance,
            balanceAfter: nextCash,
          });
          const ctx: RecalcContext = {
            etfProfitTarget: st.etfProfitTarget,
            stockProfitTarget: st.stockProfitTarget,
            useAISentimentForRecommendations: st.useAISentimentForRecommendations,
            useRSIGatingForRecommendations: st.useRSIGatingForRecommendations,
            rsiPeriodForRecommendations: st.rsiPeriodForRecommendations,
            rsiOversoldThresholdForRecommendations: st.rsiOversoldThresholdForRecommendations,
            rsiOverboughtThresholdForRecommendations: st.rsiOverboughtThresholdForRecommendations,
            rsiHysteresisPointsForRecommendations: st.rsiHysteresisPointsForRecommendations,
            rsiMinRisingDaysForRecommendations: st.rsiMinRisingDaysForRecommendations,
            sellOnlyLongTermQualified: st.sellOnlyLongTermQualified,
            lotsBySymbol: lots,
          };
          const derived = derivePortfolioState(stocks, nextCash, ctx, st);
          return {
            stocks: derived.stocks,
            lotsBySymbol: lots,
            cashBalance: nextCash,
            portfolioSize: derived.portfolioSize,
            lastLocalMutationAt: mutationAt,
          };
        }),
      recordTrade: (symbol, side, qty, price, date, options) => {
        if (qty <= 0 || !Number.isFinite(price)) return;
        if (!hasExplicitAccount(options?.account)) return;
        const sym = symbol.toUpperCase();
        set((st) => {
          const mutationAt = new Date().toISOString();
          const existing = st.stocks.find((s) => s.symbol === sym);
          const cashBefore = st.cashBalance;
          const journalBase = {
            id: uid(),
            createdAt: new Date().toISOString(),
            symbol: sym,
            quantity: qty,
            price,
            tradeDate: date,
            cashBefore,
            quantityBefore: existing?.quantity ?? 0,
            averageCostBefore: existing?.averageCost ?? 0,
            lastPriceBefore: existing?.lastPrice ?? price,
          };

          if (side === "BUY") {
            const cost = qty * price;
            const knownAccounts = knownPortfolioAccountNames(st.lotsBySymbol, st.fixedIncomeByAccount);
            const accountName = canonicalAccount(options?.account, knownAccounts);
            let lots = { ...st.lotsBySymbol };
            let newCash = st.cashBalance;
            if (options?.payFromCash === false) {
              if (!options.skipCapitalFlow) {
                const known = existing?.lastPrice ?? 0;
                queueTradeCapitalFlow({ amount: qty * (known > 0 ? known : price), source: "add_holding" });
              }
            } else {
              lots = applyCashDelta(migrateCashLots(lots, st.cashBalance, accountName), accountName, -cost) as LotBook;
              newCash = cashLotQuantity(lots[CASH_SYMBOL]);
              if (!options?.skipCapitalFlow) {
                queueTradeCapitalFlow({
                  amount: newCash - st.cashBalance + cost,
                  source: "trade_shortfall",
                  balanceBefore: st.cashBalance,
                  balanceAfter: newCash,
                });
              }
            }
            const lotId = uid();
            const cur = { ...(lots[sym] || { open: [], sold: [] }) };
            cur.open = [
              ...cur.open,
              {
                id: lotId,
                quantity: qty,
                costBasis: price,
                initialQuantity: qty,
                purchaseDate: date,
                account: accountName,
                isRetirementAccount: options?.isRetirementAccount ?? null,
                status: "open" as const,
              },
            ].sort((a, b) => a.purchaseDate.localeCompare(b.purchaseDate));
            lots[sym] = cur;
            const ctx: RecalcContext = {
              etfProfitTarget: st.etfProfitTarget,
              stockProfitTarget: st.stockProfitTarget,
              useAISentimentForRecommendations: st.useAISentimentForRecommendations,
              useRSIGatingForRecommendations: st.useRSIGatingForRecommendations,
              rsiPeriodForRecommendations: st.rsiPeriodForRecommendations,
              rsiOversoldThresholdForRecommendations: st.rsiOversoldThresholdForRecommendations,
              rsiOverboughtThresholdForRecommendations: st.rsiOverboughtThresholdForRecommendations,
              rsiHysteresisPointsForRecommendations: st.rsiHysteresisPointsForRecommendations,
              rsiMinRisingDaysForRecommendations: st.rsiMinRisingDaysForRecommendations,
              sellOnlyLongTermQualified: st.sellOnlyLongTermQualified,
              lotsBySymbol: lots,
            };
            let stocks: StockHolding[];
            if (!existing) {
              stocks = [
                ...st.stocks,
                defaultStock({
                  symbol: sym,
                  quantity: qty,
                  averageCost: price,
                  excludeFromShortlist: false,
                  includeInShortlist: false,
                  pendingOptimization: true,
                }),
              ];
            } else {
              stocks = st.stocks.map((s) => {
                if (s.symbol !== sym) return s;
                const q0 = s.quantity;
                const avg0 = s.averageCost;
                const costBasis = q0 * avg0 + qty * price;
                const q1 = q0 + qty;
                const avg1 = q1 > 0 ? costBasis / q1 : 0;
                return {
                  ...s,
                  quantity: q1,
                  averageCost: avg1,
                  pendingOptimization: q0 > 0 ? s.pendingOptimization : true,
                };
              });
            }
            const entry: TradeJournalEntry = { ...journalBase, side: "BUY", lotId, account: accountName };
            const journal = [...st.tradeJournal, entry].slice(-200);
            const derived = derivePortfolioState(stocks, newCash, ctx, st, { shouldRecalculateLimits: false });
            return {
              stocks: derived.stocks,
              lotsBySymbol: lots,
              cashBalance: newCash,
              tradeJournal: journal,
              portfolioSize: derived.portfolioSize,
              lastLocalMutationAt: mutationAt,
            };
          }

          /* SELL */
          if (!existing || existing.quantity <= 0) return {};
          let lots = migrateCashLots({ ...st.lotsBySymbol }, st.cashBalance);
          const knownAccounts = knownPortfolioAccountNames(st.lotsBySymbol, st.fixedIncomeByAccount);
          const creditAccount = canonicalAccount(options?.account, knownAccounts);
          const cur = { ...(lots[sym] || { open: [], sold: [] }) };
          const reduced = reduceOpenLotsFifoForAccount(cur.open, qty, creditAccount);
          const sellQty = reduced.sold.reduce((sum, lot) => sum + lot.quantity, 0);
          if (sellQty <= 0) return {};
          const proceeds = sellQty * price;
          lots = applyCashDelta(migrateCashLots(lots, st.cashBalance, creditAccount), creditAccount, proceeds);
          const newCash = cashLotQuantity(lots[CASH_SYMBOL]);
          if (!options?.skipCapitalFlow) {
            queueTradeCapitalFlow({ amount: newCash - st.cashBalance - proceeds, source: "trade_shortfall" });
          }
          cur.open = reduced.openLots;
          cur.sold = [
            ...reduced.sold.map((lot) => ({
              saleDate: date,
              quantity: lot.quantity,
              salePrice: price,
              realizedGainLoss: (price - lot.costBasis) * lot.quantity,
              account: displayAccount(lot.account ?? creditAccount),
              isRetirementAccount: lot.isRetirementAccount ?? null,
            })),
            ...cur.sold,
          ];
          lots[sym] = cur;
          const remainingQty = cur.open.reduce((sum, lot) => sum + Math.max(0, lot.quantity), 0);
          const remainingCost = openLotCostBasis(cur.open);
          const ctx: RecalcContext = {
            etfProfitTarget: st.etfProfitTarget,
            stockProfitTarget: st.stockProfitTarget,
            useAISentimentForRecommendations: st.useAISentimentForRecommendations,
            useRSIGatingForRecommendations: st.useRSIGatingForRecommendations,
            rsiPeriodForRecommendations: st.rsiPeriodForRecommendations,
            rsiOversoldThresholdForRecommendations: st.rsiOversoldThresholdForRecommendations,
            rsiOverboughtThresholdForRecommendations: st.rsiOverboughtThresholdForRecommendations,
            rsiHysteresisPointsForRecommendations: st.rsiHysteresisPointsForRecommendations,
            rsiMinRisingDaysForRecommendations: st.rsiMinRisingDaysForRecommendations,
            sellOnlyLongTermQualified: st.sellOnlyLongTermQualified,
            lotsBySymbol: lots,
          };
          const stocks = st.stocks.map((s) => {
            if (s.symbol !== sym) return s;
            return {
              ...s,
              quantity: remainingQty,
              averageCost: remainingQty > 0 ? remainingCost / remainingQty : 0,
            };
          });
          const entry: TradeJournalEntry = { ...journalBase, side: "SELL", quantity: sellQty, account: creditAccount };
          const journal = [...st.tradeJournal, entry].slice(-200);
          const derived = derivePortfolioState(stocks, newCash, ctx, st, { shouldRecalculateLimits: false });
          return {
            stocks: derived.stocks,
            lotsBySymbol: lots,
            cashBalance: newCash,
            tradeJournal: journal,
            portfolioSize: derived.portfolioSize,
            lastLocalMutationAt: mutationAt,
          };
        });
      },
      recordSellFromLot: (symbol, lotId, qty, price, date) => {
        if (qty <= 0 || !Number.isFinite(price)) return;
        const sym = symbol.toUpperCase();

        set((st) => {
          const mutationAt = new Date().toISOString();
          const existing = st.stocks.find((s) => s.symbol === sym);
          if (!existing || existing.quantity <= 0) return {};

          const lots = migrateCashLots({ ...st.lotsBySymbol }, st.cashBalance);
          const cur = { ...(lots[sym] || { open: [], sold: [] }) };
          const targetLot = cur.open.find((lot) => lot.id === lotId);
          if (!targetLot || targetLot.quantity <= 0) return {};
          if (!hasExplicitAccount(targetLot.account)) return {};

          const sellQty = Math.min(qty, targetLot.quantity, existing.quantity);
          if (sellQty <= 0) return {};

          const proceeds = sellQty * price;
          const accountName = displayAccount(targetLot.account);
          const nextLots = applyCashDelta(migrateCashLots(lots, st.cashBalance, accountName), accountName, proceeds);
          const newCash = cashLotQuantity(nextLots[CASH_SYMBOL]);
          queueTradeCapitalFlow({ amount: newCash - st.cashBalance - proceeds, source: "trade_shortfall" });
          const realizedGainLoss = (price - targetLot.costBasis) * sellQty;

          const updated = { ...(nextLots[sym] || { open: [], sold: [] }) };
          updated.open = reduceOpenLotById(updated.open, lotId, sellQty);
          updated.sold = [
            {
              saleDate: date,
              quantity: sellQty,
              salePrice: price,
              realizedGainLoss,
              account: accountName,
              isRetirementAccount: targetLot.isRetirementAccount ?? null,
            },
            ...updated.sold,
          ];
          nextLots[sym] = updated;

          const stocks = st.stocks.map((s) => {
            if (s.symbol !== sym) return s;
            const q1 = Math.max(0, s.quantity - sellQty);
            return { ...s, quantity: q1, averageCost: q1 > 0 ? s.averageCost : 0 };
          });

          const entry: TradeJournalEntry = {
            id: uid(),
            createdAt: new Date().toISOString(),
            symbol: sym,
            side: "SELL",
            quantity: sellQty,
            price,
            tradeDate: date,
            cashBefore: st.cashBalance,
            quantityBefore: existing.quantity,
            averageCostBefore: existing.averageCost,
            lastPriceBefore: existing.lastPrice ?? price,
            account: displayAccount(targetLot.account),
          };

          const ctx: RecalcContext = {
            etfProfitTarget: st.etfProfitTarget,
            stockProfitTarget: st.stockProfitTarget,
            useAISentimentForRecommendations: st.useAISentimentForRecommendations,
            useRSIGatingForRecommendations: st.useRSIGatingForRecommendations,
            rsiPeriodForRecommendations: st.rsiPeriodForRecommendations,
            rsiOversoldThresholdForRecommendations: st.rsiOversoldThresholdForRecommendations,
            rsiOverboughtThresholdForRecommendations: st.rsiOverboughtThresholdForRecommendations,
            rsiHysteresisPointsForRecommendations: st.rsiHysteresisPointsForRecommendations,
            rsiMinRisingDaysForRecommendations: st.rsiMinRisingDaysForRecommendations,
            sellOnlyLongTermQualified: st.sellOnlyLongTermQualified,
            lotsBySymbol: nextLots,
          };
          const journal = [...st.tradeJournal, entry].slice(-200);
          const derived = derivePortfolioState(stocks, newCash, ctx, st, { shouldRecalculateLimits: false });
          return {
            stocks: derived.stocks,
            lotsBySymbol: nextLots,
            cashBalance: newCash,
            tradeJournal: journal,
            portfolioSize: derived.portfolioSize,
            lastLocalMutationAt: mutationAt,
          };
        });
      },
      undoLastTrade: () => {
        const st = get();
        const entry = st.tradeJournal[st.tradeJournal.length - 1];
        if (!entry || entry.undoable === false) return false;
        set((s) => {
          const mutationAt = new Date().toISOString();
          const sym = entry.symbol;
          const journal = s.tradeJournal.slice(0, -1);
          const cashDelta = entry.cashBefore - s.cashBalance;
          if (entry.side === "BUY") {
            const lots = applyCashDelta(migrateCashLots({ ...s.lotsBySymbol }, s.cashBalance), entry.account, cashDelta);
            const newCash = cashLotQuantity(lots[CASH_SYMBOL]);
            const cur = { ...(lots[sym] || { open: [], sold: [] }) };
            if (entry.lotId) {
              cur.open = cur.open.filter((l) => l.id !== entry.lotId);
            }
            lots[sym] = cur;
            const ctx: RecalcContext = {
              etfProfitTarget: s.etfProfitTarget,
              stockProfitTarget: s.stockProfitTarget,
              useAISentimentForRecommendations: s.useAISentimentForRecommendations,
              useRSIGatingForRecommendations: s.useRSIGatingForRecommendations,
              rsiPeriodForRecommendations: s.rsiPeriodForRecommendations,
              rsiOversoldThresholdForRecommendations: s.rsiOversoldThresholdForRecommendations,
              rsiOverboughtThresholdForRecommendations: s.rsiOverboughtThresholdForRecommendations,
              rsiHysteresisPointsForRecommendations: s.rsiHysteresisPointsForRecommendations,
              rsiMinRisingDaysForRecommendations: s.rsiMinRisingDaysForRecommendations,
              sellOnlyLongTermQualified: s.sellOnlyLongTermQualified,
              lotsBySymbol: lots,
            };
            let stocks: StockHolding[];
            if (entry.quantityBefore === 0) {
              stocks = s.stocks.filter((x) => x.symbol !== sym);
              delete lots[sym];
            } else {
              stocks = s.stocks.map((x) => {
                if (x.symbol !== sym) return x;
                return {
                  ...x,
                  quantity: entry.quantityBefore,
                  averageCost: entry.averageCostBefore,
                  lastPrice: entry.lastPriceBefore,
                };
              });
            }
            const derived = derivePortfolioState(stocks, newCash, ctx, s);
            return {
              stocks: derived.stocks,
              lotsBySymbol: lots,
              cashBalance: newCash,
              tradeJournal: journal,
              portfolioSize: derived.portfolioSize,
              lastLocalMutationAt: mutationAt,
            };
          }
          /* undo SELL */
          const lots = applyCashDelta(migrateCashLots({ ...s.lotsBySymbol }, s.cashBalance), entry.account, cashDelta);
          const newCash = cashLotQuantity(lots[CASH_SYMBOL]);
          const cur = { ...(lots[sym] || { open: [], sold: [] }) };
          const [head, ...restSold] = cur.sold;
          if (
            head &&
            head.quantity === entry.quantity &&
            head.salePrice === entry.price &&
            head.saleDate === entry.tradeDate
          ) {
            cur.sold = restSold;
          } else {
            cur.sold = cur.sold.filter(
              (sl) =>
                !(
                  sl.quantity === entry.quantity &&
                  sl.salePrice === entry.price &&
                  sl.saleDate === entry.tradeDate
                )
            );
          }
          lots[sym] = cur;
          const ctx: RecalcContext = {
            etfProfitTarget: s.etfProfitTarget,
            stockProfitTarget: s.stockProfitTarget,
            useAISentimentForRecommendations: s.useAISentimentForRecommendations,
            useRSIGatingForRecommendations: s.useRSIGatingForRecommendations,
            rsiPeriodForRecommendations: s.rsiPeriodForRecommendations,
            rsiOversoldThresholdForRecommendations: s.rsiOversoldThresholdForRecommendations,
            rsiOverboughtThresholdForRecommendations: s.rsiOverboughtThresholdForRecommendations,
            rsiHysteresisPointsForRecommendations: s.rsiHysteresisPointsForRecommendations,
            rsiMinRisingDaysForRecommendations: s.rsiMinRisingDaysForRecommendations,
            sellOnlyLongTermQualified: s.sellOnlyLongTermQualified,
            lotsBySymbol: lots,
          };
          const stocks = s.stocks.map((x) => {
            if (x.symbol !== sym) return x;
            return {
              ...x,
              quantity: entry.quantityBefore,
              averageCost: entry.averageCostBefore,
              lastPrice: entry.lastPriceBefore,
            };
          });
          const derived = derivePortfolioState(stocks, newCash, ctx, s);
          return {
            stocks: derived.stocks,
            lotsBySymbol: lots,
            cashBalance: newCash,
            tradeJournal: journal,
            portfolioSize: derived.portfolioSize,
            lastLocalMutationAt: mutationAt,
          };
        });
        return true;
      },
      recalcMetrics: (options) =>
        set((st) => {
          const ctx: RecalcContext = {
            etfProfitTarget: st.etfProfitTarget,
            stockProfitTarget: st.stockProfitTarget,
            useAISentimentForRecommendations: st.useAISentimentForRecommendations,
            useRSIGatingForRecommendations: st.useRSIGatingForRecommendations,
            rsiPeriodForRecommendations: st.rsiPeriodForRecommendations,
            rsiOversoldThresholdForRecommendations: st.rsiOversoldThresholdForRecommendations,
            rsiOverboughtThresholdForRecommendations: st.rsiOverboughtThresholdForRecommendations,
            rsiHysteresisPointsForRecommendations: st.rsiHysteresisPointsForRecommendations,
            rsiMinRisingDaysForRecommendations: st.rsiMinRisingDaysForRecommendations,
            sellOnlyLongTermQualified: st.sellOnlyLongTermQualified,
            lotsBySymbol: st.lotsBySymbol,
          };
          const derived = derivePortfolioState(st.stocks, st.cashBalance, ctx, st, {
            shouldRecalculateLimits: options?.shouldRecalculateLimits !== false,
          });
          return {
            stocks: derived.stocks,
            portfolioSize: derived.portfolioSize,
          };
        }),
      clearAllHoldingsKeepingWatchlist: () => {
        // Bump generation so any in-flight optimizePendingStocks loop aborts immediately.
        optimizationGeneration += 1;
        set((st) => {
          const mutationAt = new Date().toISOString();
          let lots: Record<string, { open: TradeLot[]; sold: SoldLot[] }> = migrateCashLots(
            { ...st.lotsBySymbol },
            st.cashBalance
          );
          const cleared = new Set<string>();

          // Always drop open and closed equity lots, including symbols with no current shares.
          for (const symbol of Object.keys(lots)) {
            if (isCashSymbol(symbol) || isFixedIncomeSymbol(symbol)) continue;
            const bundle = lots[symbol];
            if (!bundle || (bundle.open.length === 0 && bundle.sold.length === 0)) continue;
            cleared.add(symbol.trim().toUpperCase());
          }

          let nextCash = st.cashBalance;
          for (const stock of st.stocks) {
            if (isCashSymbol(stock.symbol) || isFixedIncomeSymbol(stock.symbol)) continue;
            const symbol = stock.symbol.trim().toUpperCase();
            const open = lots[symbol]?.open ?? lots[stock.symbol]?.open ?? [];
            const holdingQty = Math.max(0, stock.quantity);
            if (holdingQty <= 0 && !cleared.has(symbol)) continue;
            const credited = creditRemovedShares(lots, nextCash, stock, open, holdingQty);
            lots = credited.lots;
            nextCash = credited.cash;
            cleared.add(symbol);
          }

          for (const symbol of Object.keys(lots)) {
            if (isCashSymbol(symbol) || isFixedIncomeSymbol(symbol)) continue;
            delete lots[symbol];
          }

          const stocks = st.stocks.map((stock) => {
            const symbol = stock.symbol.trim().toUpperCase();
            if (!cleared.has(symbol)) return stock;
            return { ...stock, quantity: 0, averageCost: 0 };
          });
          const ctx: RecalcContext = {
            etfProfitTarget: st.etfProfitTarget,
            stockProfitTarget: st.stockProfitTarget,
            useAISentimentForRecommendations: st.useAISentimentForRecommendations,
            useRSIGatingForRecommendations: st.useRSIGatingForRecommendations,
            rsiPeriodForRecommendations: st.rsiPeriodForRecommendations,
            rsiOversoldThresholdForRecommendations: st.rsiOversoldThresholdForRecommendations,
            rsiOverboughtThresholdForRecommendations: st.rsiOverboughtThresholdForRecommendations,
            rsiHysteresisPointsForRecommendations: st.rsiHysteresisPointsForRecommendations,
            rsiMinRisingDaysForRecommendations: st.rsiMinRisingDaysForRecommendations,
            sellOnlyLongTermQualified: st.sellOnlyLongTermQualified,
            lotsBySymbol: lots,
          };
          queueCapitalFlow({
            amount: equityValue(stocks) - equityValue(st.stocks) + (nextCash - st.cashBalance),
            source: "clear_holdings",
            flowType: "correction",
            balanceBefore: st.cashBalance,
            balanceAfter: nextCash,
          });
          forgetCsvCashRows();
          const derived = derivePortfolioState(stocks, nextCash, ctx, st, { shouldRecalculateLimits: false });
          return {
            stocks: derived.stocks,
            lotsBySymbol: lots,
            cashBalance: nextCash,
            tradeJournal: st.tradeJournal.filter((entry) => !cleared.has(entry.symbol.trim().toUpperCase())),
            portfolioSize: derived.portfolioSize,
            lastLocalMutationAt: mutationAt,
            optimizing: false,
          };
        });
      },
      resetAll: () => {
        get().clearCachesOnReset();
        // Bump generation so any in-flight optimizePendingStocks loop aborts immediately.
        optimizationGeneration += 1;
        const mutationAt = new Date().toISOString();
        // Preserve watchlist-only stocks (quantity === 0, no open lots) — the user
        // only wants to clear actual holdings, not their watch list.
        const currentState = get();
        const watchlistStocks = currentState.stocks.filter((s) => {
          if (s.quantity > 0) return false;
          const lots = currentState.lotsBySymbol[s.symbol];
          return !lots || lots.open.length === 0;
        });
        // Keep lot entries only for preserved watchlist symbols (should be empty,
        // but guard against orphaned entries).
        const watchlistSymbolSet = new Set(watchlistStocks.map((s) => s.symbol));
        const remainingLots = Object.fromEntries(
          Object.entries(currentState.lotsBySymbol).filter(([sym]) => watchlistSymbolSet.has(sym))
        );
        set({
          cashBalance: 0,
          fixedIncomeByAccount: {},
          portfolioSize: 0,
          stocks: watchlistStocks,
          lotsBySymbol: remainingLots,
          tradeJournal: [],
          onboardingComplete: watchlistStocks.length > 0,
          lastRefreshAt: null,
          lastLocalMutationAt: mutationAt,
          optimizing: false,
        });
      },
      setOptimizing: (v) => set({ optimizing: v }),
      setOnboardingComplete: (v) => set({ onboardingComplete: v }),
      setHomeShowsAmountValues: (v) => set({ homeShowsAmountValues: v }),
      cleanupSoldLotsOlderThanRetention: (retentionDays = SOLD_LOT_RETENTION_DAYS) => {
        const validDays = Number.isFinite(retentionDays) && retentionDays > 0 ? retentionDays : SOLD_LOT_RETENTION_DAYS;
        const cutoffMs = Date.now() - validDays * 24 * 60 * 60 * 1000;
        let removedLots = 0;
        let cleanedSymbols = 0;

        set((st) => {
          let changed = false;
          const nextLotsBySymbol: State["lotsBySymbol"] = { ...st.lotsBySymbol };

          for (const [symbol, bundle] of Object.entries(st.lotsBySymbol)) {
            if (!bundle.sold.length) continue;

            const filteredSold = bundle.sold.filter((lot) => {
              const saleMs = Date.parse(lot.saleDate);
              if (!Number.isFinite(saleMs)) return true;
              return saleMs >= cutoffMs;
            });

            const removedForSymbol = bundle.sold.length - filteredSold.length;
            if (removedForSymbol <= 0) continue;

            removedLots += removedForSymbol;
            cleanedSymbols += 1;
            changed = true;
            nextLotsBySymbol[symbol] = {
              open: bundle.open.map(cloneTradeLot),
              sold: filteredSold.map(cloneSoldLot),
            };
          }

          if (!changed) return {};
          return {
            lotsBySymbol: nextLotsBySymbol,
            lastLocalMutationAt: new Date().toISOString(),
          };
        });

        return { removedLots, cleanedSymbols };
      },
      optimizeStock: async (symbol) => {
        const sym = symbol.trim().toUpperCase();
        const current = get();
        const stock = current.stocks.find((s) => s.symbol === sym);
        if (!stock) return { ok: false, error: `Stock ${sym} was not found.` };
        if (current.optimizing) return { ok: false, error: "Optimization already running." };

        get().setOptimizing(true);
        try {
          let strategy: OptimizedStrategyPayload | null = null;
          try {
            strategy = await requestOptimizedStrategy(stock, current);
          } catch (error) {
            const message = error instanceof Error ? error.message : `Optimization failed for ${sym}`;
            set((st) => {
              const ctx: RecalcContext = {
                etfProfitTarget: st.etfProfitTarget,
                stockProfitTarget: st.stockProfitTarget,
                useAISentimentForRecommendations: st.useAISentimentForRecommendations,
                useRSIGatingForRecommendations: st.useRSIGatingForRecommendations,
                rsiPeriodForRecommendations: st.rsiPeriodForRecommendations,
                rsiOversoldThresholdForRecommendations: st.rsiOversoldThresholdForRecommendations,
                rsiOverboughtThresholdForRecommendations: st.rsiOverboughtThresholdForRecommendations,
                rsiHysteresisPointsForRecommendations: st.rsiHysteresisPointsForRecommendations,
                rsiMinRisingDaysForRecommendations: st.rsiMinRisingDaysForRecommendations,
                sellOnlyLongTermQualified: st.sellOnlyLongTermQualified,
                lotsBySymbol: st.lotsBySymbol,
              };
              const stocks = st.stocks.map((item) =>
                item.symbol === sym ? { ...item, pendingOptimization: false } : item
              );
              const derived = derivePortfolioState(stocks, st.cashBalance, ctx, st, {
                shouldRecalculateLimits: false,
              });
              return { stocks: derived.stocks, portfolioSize: derived.portfolioSize };
            });
            return { ok: false, error: message };
          }

          set((st) => {
            const mutationAt = new Date().toISOString();
            const ctx: RecalcContext = {
              etfProfitTarget: st.etfProfitTarget,
              stockProfitTarget: st.stockProfitTarget,
              useAISentimentForRecommendations: st.useAISentimentForRecommendations,
              useRSIGatingForRecommendations: st.useRSIGatingForRecommendations,
              rsiPeriodForRecommendations: st.rsiPeriodForRecommendations,
              rsiOversoldThresholdForRecommendations: st.rsiOversoldThresholdForRecommendations,
              rsiOverboughtThresholdForRecommendations: st.rsiOverboughtThresholdForRecommendations,
              rsiHysteresisPointsForRecommendations: st.rsiHysteresisPointsForRecommendations,
              rsiMinRisingDaysForRecommendations: st.rsiMinRisingDaysForRecommendations,
              sellOnlyLongTermQualified: st.sellOnlyLongTermQualified,
              lotsBySymbol: st.lotsBySymbol,
            };
            const stocks = st.stocks.map((item) =>
              item.symbol === sym ? { ...item, ...strategy } : item
            );
            const derived = derivePortfolioState(stocks, st.cashBalance, ctx, st, {
              shouldRecalculateLimits: false,
            });
            return { stocks: derived.stocks, portfolioSize: derived.portfolioSize, lastLocalMutationAt: mutationAt };
          });
          return { ok: true };
        } finally {
          get().setOptimizing(false);
        }
      },
      optimizePendingStocks: async () => {
        const state = get();
        if (state.optimizing) return 0;
        const pendingSymbols = state.stocks
          .filter((stock) => stock.pendingOptimization)
          .map((stock) => stock.symbol);
        if (pendingSymbols.length === 0) return 0;
        let optimizedCount = 0;

        const myGeneration = optimizationGeneration;
        get().setOptimizing(true);
        try {
          for (const symbol of pendingSymbols) {
            // Abort if a new import has started since this run began.
            if (optimizationGeneration !== myGeneration) break;
            const latest = get();
            const stock = latest.stocks.find((item) => item.symbol === symbol);
            if (!stock || !stock.pendingOptimization) continue;

            try {
              const strategy = await requestOptimizedStrategy(stock, latest);
              optimizedCount += 1;
              set((st) => {
                const mutationAt = new Date().toISOString();
                const ctx: RecalcContext = {
                  etfProfitTarget: st.etfProfitTarget,
                  stockProfitTarget: st.stockProfitTarget,
                  useAISentimentForRecommendations: st.useAISentimentForRecommendations,
                  useRSIGatingForRecommendations: st.useRSIGatingForRecommendations,
                  rsiPeriodForRecommendations: st.rsiPeriodForRecommendations,
                  rsiOversoldThresholdForRecommendations: st.rsiOversoldThresholdForRecommendations,
                  rsiOverboughtThresholdForRecommendations: st.rsiOverboughtThresholdForRecommendations,
                  rsiHysteresisPointsForRecommendations: st.rsiHysteresisPointsForRecommendations,
                  rsiMinRisingDaysForRecommendations: st.rsiMinRisingDaysForRecommendations,
                  sellOnlyLongTermQualified: st.sellOnlyLongTermQualified,
                  lotsBySymbol: st.lotsBySymbol,
                };
                const stocks = st.stocks.map((item) =>
                  item.symbol === symbol ? { ...item, ...strategy } : item
                );
                const derived = derivePortfolioState(stocks, st.cashBalance, ctx, st, {
                  shouldRecalculateLimits: false,
                });
                return { stocks: derived.stocks, portfolioSize: derived.portfolioSize, lastLocalMutationAt: mutationAt };
              });
            } catch {
              set((st) => {
                const ctx: RecalcContext = {
                  etfProfitTarget: st.etfProfitTarget,
                  stockProfitTarget: st.stockProfitTarget,
                  useAISentimentForRecommendations: st.useAISentimentForRecommendations,
                  useRSIGatingForRecommendations: st.useRSIGatingForRecommendations,
                  rsiPeriodForRecommendations: st.rsiPeriodForRecommendations,
                  rsiOversoldThresholdForRecommendations: st.rsiOversoldThresholdForRecommendations,
                  rsiOverboughtThresholdForRecommendations: st.rsiOverboughtThresholdForRecommendations,
                  rsiHysteresisPointsForRecommendations: st.rsiHysteresisPointsForRecommendations,
                  rsiMinRisingDaysForRecommendations: st.rsiMinRisingDaysForRecommendations,
                  sellOnlyLongTermQualified: st.sellOnlyLongTermQualified,
                  lotsBySymbol: st.lotsBySymbol,
                };
                const stocks = st.stocks.map((item) =>
                  item.symbol === symbol ? { ...item, pendingOptimization: false } : item
                );
                const derived = derivePortfolioState(stocks, st.cashBalance, ctx, st, {
                  shouldRecalculateLimits: false,
                });
                return { stocks: derived.stocks, portfolioSize: derived.portfolioSize };
              });
            }
          }
        } finally {
          get().setOptimizing(false);
        }
        return optimizedCount;
      },
      markAllPendingOptimization: () => {
        const mutationAt = new Date().toISOString();
        let marked = 0;
        set((st) => {
          marked = st.stocks.length;
          return {
            stocks: st.stocks.map((stock) => ({ ...stock, pendingOptimization: true })),
            lastLocalMutationAt: mutationAt,
          };
        });
        return marked;
      },
      importCsvRows: (rows, mode, trades = [], cashAdjustments = [], options) => {
        const hasStatusColumn = options?.hasStatusColumn === true;
        const dryRun = options?.dryRun === true;
        const cashMode: CsvCashMode = options?.cashMode ?? "trades";
        // Cancel any in-flight optimizePendingStocks loop from a previous import.
        if (!dryRun) optimizationGeneration += 1;
        const corrections: Array<{ symbol: string; quantity: number; cost: number }> = [];
        let cashFlow = 0;
        const newCashRowKeys: string[] = [];
        if (mode === "portfolio") {
          const missingAccount =
            rows.some((row) => Math.max(0, row.qty) > 0 && !hasExplicitAccount(row.account)) ||
            trades.some((trade) => !hasExplicitAccount(trade.account)) ||
            cashAdjustments.some((adj) => Math.abs(adj.amount) > 1e-6 && !hasExplicitAccount(adj.account));
          if (missingAccount) {
            return {
              importType: "holdings",
              importedSymbols: [],
              importedCount: 0,
              addedCount: 0,
              prunedWatchlistCount: 0,
              importedTradeCount: 0,
              netUpdates: [],
              lotDetailUpdates: [],
              liquidationCashCredited: 0,
              cashAdjustedBy: 0,
              splitAdjustedSymbols: [],
            };
          }
        }
        const accountLabels = collapseAccountLabels([
          ...rows.map((row) => row.account),
          ...trades.map((trade) => trade.account),
          ...cashAdjustments.map((adj) => adj.account),
        ]);
        rows = rows.map((row) => ({ ...row, account: collapsedAccount(row.account, accountLabels) }));
        trades = trades.map((trade) => ({ ...trade, account: collapsedAccount(trade.account, accountLabels) }));
        cashAdjustments = cashAdjustments.map((adj) => ({
          ...adj,
          account: collapsedAccount(adj.account, accountLabels),
        }));
        const grouped = new Map<string, CsvImportRow[]>();
        for (const row of rows) {
          const symbol = row.symbol.toUpperCase();
          const existing = grouped.get(symbol);
          if (existing) existing.push({ ...row, symbol });
          else grouped.set(symbol, [{ ...row, symbol }]);
        }

        const importedSymbols = [...new Set([...grouped.keys(), ...trades.map((trade) => trade.symbol.toUpperCase())])].sort((a, b) => a.localeCompare(b));
        const holdingsSymbols = new Set<string>();
        for (const [symbol, symbolRows] of grouped.entries()) {
          if (symbolRows.some((row) => Math.max(0, row.qty) > 0)) {
            holdingsSymbols.add(symbol);
          }
        }

        const importType =
          mode === "watchlist" || (holdingsSymbols.size === 0 && trades.length === 0 && cashAdjustments.length === 0)
            ? "watchlist"
            : "holdings";
        let addedCount = 0;
        const prunedWatchlistCount = 0;
        let importedTradeCount = 0;
        let liquidationCashCredited = 0;
        let cashAdjustedBy = 0;
        const splitAdjustedSymbols = new Set<string>();
        const importedSymbolsByAccount = new Map<string, Set<string>>();
        const importedAccountsBySymbol = new Map<string, Set<string>>();
        const netUpdatesMap = new Map<string, number>();
        const lotDetailUpdateSymbols = new Set<string>();
        const accountSaleEvents: Array<{ symbol: string; account: string; qty: number }> = [];
        const explicitSoldQtyByAccountSymbol = new Map<string, number>();
        const explicitSellProceedsByAccountSymbol = new Map<string, number>();

        if (mode === "portfolio") {
          for (const [symbol, symbolRows] of grouped.entries()) {
            for (const row of symbolRows) {
              if (Math.max(0, row.qty) <= 0) continue;
              const accountName = displayAccount(row.account);
              const key = normalizeAccountKey(accountName);
              const symbols = importedSymbolsByAccount.get(key);
              if (symbols) {
                symbols.add(symbol);
              } else {
                importedSymbolsByAccount.set(key, new Set([symbol]));
              }
              const accounts = importedAccountsBySymbol.get(symbol);
              if (accounts) {
                accounts.add(accountName);
              } else {
                importedAccountsBySymbol.set(symbol, new Set([accountName]));
              }
            }
          }
          for (const trade of trades) {
            const symbol = trade.symbol.toUpperCase();
            const explicitAccount = trade.account?.trim();
            if (!explicitAccount) continue;
            const accountName = displayAccount(explicitAccount);
            const accounts = importedAccountsBySymbol.get(symbol);
            if (accounts) {
              accounts.add(accountName);
            } else {
              importedAccountsBySymbol.set(symbol, new Set([accountName]));
            }
          }
        }

        const runImport = (st: State) => {
          const mutationAt = new Date().toISOString();
          const preImportQtyBySymbol = new Map<string, number>();
          const preImportStockMap = new Map(st.stocks.map((stock) => [stock.symbol, stock] as const));
          const preOpenCostBasis = totalOpenCostBasis(preImportStockMap, st.lotsBySymbol);
          const prePositionsByAccountSymbol = positionsByAccountSymbol(preImportStockMap, st.lotsBySymbol);

          // Do not treat trade-only rows as account snapshot membership.
          // Missing-symbol liquidation should be driven only by imported holding rows;
          // otherwise re-importing a standalone SELL row can look like a fresh account snapshot
          // and keep trying to liquidate/credit unrelated positions.

          for (const stock of st.stocks) {
            const lots = st.lotsBySymbol[stock.symbol];
            const openQty = lots?.open.reduce((sum, lot) => sum + Math.max(0, lot.quantity), 0) ?? stock.quantity;
            if (openQty > 0) preImportQtyBySymbol.set(stock.symbol, openQty);
          }

          const knownAccounts = knownPortfolioAccountNames(st.lotsBySymbol, st.fixedIncomeByAccount);

          const keepExisting = st.stocks;

          const stockMap = new Map(keepExisting.map((stock) => [stock.symbol, stock] as const));
          const lotsBySymbol: Record<string, { open: TradeLot[]; sold: SoldLot[] }> = {};
          for (const [symbol, lots] of Object.entries(st.lotsBySymbol)) {
            lotsBySymbol[symbol] = {
              open: lots.open.map(cloneTradeLot),
              sold: lots.sold.map(cloneSoldLot),
            };
          }

          const priorLotAccountSymbols = new Set<string>();
          const preImportSoldLotsBySymbol = new Map<string, SoldLot[]>();
          const preImportOpenQtyByAccountSymbol = new Map<string, number>();
          for (const [symbol, lots] of Object.entries(lotsBySymbol)) {
            const symbolKey = symbol.toUpperCase();
            preImportSoldLotsBySymbol.set(symbolKey, lots.sold.map(cloneSoldLot));
            for (const lot of lots.open) {
              if (lot.quantity > 1e-6) {
                const key = `${normalizeAccountKey(canonicalAccount(lot.account, knownAccounts))}|${symbolKey}`;
                priorLotAccountSymbols.add(key);
                preImportOpenQtyByAccountSymbol.set(key, (preImportOpenQtyByAccountSymbol.get(key) ?? 0) + lot.quantity);
              }
            }
            for (const lot of lots.sold) {
              priorLotAccountSymbols.add(`${normalizeAccountKey(canonicalAccount(lot.account, knownAccounts))}|${symbolKey}`);
            }
          }

          if (mode === "portfolio" && importedSymbolsByAccount.size > 0) {
            for (const [symbol, bundle] of Object.entries(lotsBySymbol)) {
              // Cash and fixed income are not stock rows. iOS never sells them as missing symbols.
              if (!bundle.open.length || isCashSymbol(symbol) || isFixedIncomeSymbol(symbol)) continue;
              const keptOpen: TradeLot[] = [];
              const soldLots: SoldLot[] = [...bundle.sold];
              const groupedByAccount = new Map<string, TradeLot[]>();
              for (const lot of bundle.open) {
                const key = normalizeAccountKey(lot.account);
                const list = groupedByAccount.get(key);
                if (list) list.push(lot);
                else groupedByAccount.set(key, [lot]);
              }

              for (const [accountKey, accountLots] of groupedByAccount.entries()) {
                const importedSymbolsForAccount = importedSymbolsByAccount.get(accountKey);
                if (!importedSymbolsForAccount || importedSymbolsForAccount.has(symbol)) {
                  keptOpen.push(...accountLots);
                  continue;
                }

                const removedQty = accountLots.reduce((sum, lot) => sum + Math.max(0, lot.quantity), 0);
                if (removedQty <= 0) continue;

                const removedBasis = openLotCostBasis(accountLots);
                const averageCost = removedQty > 0 ? removedBasis / removedQty : 0;
                liquidationCashCredited += removedBasis;
                const accountName = displayAccount(accountLots[0]?.account);

                soldLots.unshift({
                  saleDate: defaultImportPurchaseDate(),
                  quantity: removedQty,
                  salePrice: averageCost,
                  realizedGainLoss: 0,
                  account: accountName,
                  isRetirementAccount: accountLots[0]?.isRetirementAccount ?? null,
                });
                accountSaleEvents.push({ symbol, account: accountName, qty: removedQty });
              }

              keptOpen.sort((a, b) => a.purchaseDate.localeCompare(b.purchaseDate));
              lotsBySymbol[symbol] = {
                open: keptOpen,
                sold: soldLots,
              };
              const lotSummary = summarizeOpenLots(keptOpen);
              const existingStock = stockMap.get(symbol);
              if (existingStock) {
                stockMap.set(symbol, {
                  ...existingStock,
                  quantity: lotSummary.quantity,
                  averageCost: lotSummary.quantity > 0 ? lotSummary.averageCost : 0,
                });
              }
            }
          }

          const unusedSoldQtyByCoverage = new Map<string, number>();
          for (const [symbol, soldLots] of preImportSoldLotsBySymbol.entries()) {
            for (const sold of soldLots) {
              const key = sellCoverageKey(canonicalAccount(sold.account, knownAccounts), symbol, sold.saleDate ?? "", sold.salePrice);
              unusedSoldQtyByCoverage.set(key, (unusedSoldQtyByCoverage.get(key) ?? 0) + sold.quantity);
            }
          }
          const importedBuyQtyByAccountSymbol = new Map<string, number>();
          for (const [symbol, symbolRows] of grouped.entries()) {
            for (const row of symbolRows) {
              if (Math.max(0, row.qty) <= 0) continue;
              const account = canonicalAccount(row.account, knownAccounts);
              const key = `${normalizeAccountKey(account)}|${symbol}`;
              importedBuyQtyByAccountSymbol.set(key, (importedBuyQtyByAccountSymbol.get(key) ?? 0) + Math.max(0, row.qty));
            }
          }
          const reflectedOpenSellQty = new Map<string, number>();
          for (const [key, buyQty] of importedBuyQtyByAccountSymbol.entries()) {
            const preOpen = preImportOpenQtyByAccountSymbol.get(key) ?? 0;
            reflectedOpenSellQty.set(key, preOpen > 1e-6 ? Math.max(0, buyQty - preOpen) : 0);
          }

          const uncoveredSells: Array<{ trade: CsvImportTrade; account: string; salePrice: number; quantity: number }> = [];
          const sortedImportedTrades = [...trades].sort((lhs, rhs) => {
            const leftDate = parseCsvIsoDateToEpoch(lhs.tradeDate) ?? Number.POSITIVE_INFINITY;
            const rightDate = parseCsvIsoDateToEpoch(rhs.tradeDate) ?? Number.POSITIVE_INFINITY;
            if (leftDate !== rightDate) return leftDate - rightDate;
            return (lhs.sourceOrder ?? 0) - (rhs.sourceOrder ?? 0);
          });
          for (const trade of sortedImportedTrades) {
            const symbol = trade.symbol.toUpperCase();
            const qty = Math.max(0, trade.qty);
            if (qty <= 0) continue;
            const lastPrice = preImportStockMap.get(symbol)?.lastPrice ?? 0;
            const salePrice = trade.price > 0 ? trade.price : lastPrice;
            const sellAccount = canonicalAccount(
              accountForImportedSell(trade, prePositionsByAccountSymbol, importedAccountsBySymbol),
              knownAccounts
            );
            const accountSymbolKey = `${normalizeAccountKey(sellAccount)}|${symbol}`;
            if (trade.closedStatus !== true) {
              const reflected = reflectedOpenSellQty.get(accountSymbolKey) ?? 0;
              const alreadyReduced = Math.min(qty, reflected);
              reflectedOpenSellQty.set(accountSymbolKey, reflected - alreadyReduced);
              const stillOpen = Math.max(0, qty - alreadyReduced);
              if (stillOpen <= 1e-6) continue;
              uncoveredSells.push({ trade, account: sellAccount, salePrice, quantity: stillOpen });
              continue;
            }
            const coverageKey = sellCoverageKey(sellAccount, symbol, trade.tradeDate || defaultImportPurchaseDate(), salePrice);
            const available = unusedSoldQtyByCoverage.get(coverageKey) ?? 0;
            const covered = Math.min(qty, available);
            unusedSoldQtyByCoverage.set(coverageKey, available - covered);
            const uncovered = Math.max(0, qty - covered);
            if (uncovered <= 1e-6) continue;
            uncoveredSells.push({ trade, account: sellAccount, salePrice, quantity: uncovered });
          }
          const eventAccountSymbols = new Set<string>();
          if (mode === "portfolio") {
            for (const sell of uncoveredSells) {
              const symbol = sell.trade.symbol.toUpperCase();
              const key = `${normalizeAccountKey(sell.account)}|${symbol}`;
              const hadPriorLots = priorLotAccountSymbols.has(key) || accountHasLotHistory(lotsBySymbol[symbol], sell.account);
              const openStatusSell = sell.trade.closedStatus !== true;
              if (openStatusSell || hadPriorLots || !hasStatusColumn) eventAccountSymbols.add(key);
            }
          }

          for (const [symbol, symbolRows] of grouped.entries()) {
            const existing = stockMap.get(symbol);
            const existingLots = lotsBySymbol[symbol];
            const hasExistingLotHistory = !!existingLots && (existingLots.open.length > 0 || existingLots.sold.length > 0);
            const normalizedSymbolRows = symbolRows.map((row) => ({ ...row, account: canonicalAccount(row.account, knownAccounts) }));
            const imported = buildImportedOpenLots(normalizedSymbolRows);
            const hasImportedHoldings = imported.totalQty > 0;
            const explicitDateAccounts = new Set(
              normalizedSymbolRows
                .filter((row) => !!row.purchaseDate?.trim())
                .map((row) => normalizeAccountKey(displayAccount(row.account)))
            );

            const preferredRetirement =
              symbolRows
                .map((row) => row.isRetirementAccount)
                .find((value): value is boolean => value != null) ?? null;

            if (mode === "watchlist") {
              if (existing) continue;
              addedCount += 1;
              stockMap.set(
                symbol,
                defaultStock({
                  symbol,
                  quantity: 0,
                  averageCost: 0,
                  name: imported.template.name,
                  pendingOptimization: true,
                })
              );
              continue;
            }

            if (hasImportedHoldings) {
              const preservedOpenLots =
                existingLots?.open.map((lot) => ({
                  ...cloneTradeLot(lot),
                  purchaseDate: canonicalLotPurchaseDate(lot.purchaseDate),
                  isRetirementAccount:
                    lot.isRetirementAccount == null ? preferredRetirement : lot.isRetirementAccount,
                })) ?? [];
              const preservedSoldLots = existingLots?.sold.map(cloneSoldLot) ?? [];
              let mergedOpenLots: TradeLot[] = [];
              const mergedSoldLots: SoldLot[] = [...preservedSoldLots];

              const importedByAccount = new Map<string, TradeLot[]>();
              for (const lot of imported.openLots.map(cloneTradeLot)) {
                const key = normalizeAccountKey(lot.account);
                const list = importedByAccount.get(key);
                if (list) list.push(lot);
                else importedByAccount.set(key, [lot]);
              }

              // Keep existing accounts unless this account+symbol combo is explicitly included in import.
              mergedOpenLots = preservedOpenLots.filter((lot) => !importedByAccount.has(normalizeAccountKey(lot.account)));

              for (const [accountKey, importedLots] of importedByAccount.entries()) {
                if (importedLots.length <= 0) continue;
                if (eventAccountSymbols.has(`${accountKey}|${symbol}`)) {
                  mergedOpenLots.push(
                    ...preservedOpenLots.filter((lot) => normalizeAccountKey(lot.account) === accountKey)
                  );
                  continue;
                }

                const existingAccountLots = preservedOpenLots
                  .filter((lot) => normalizeAccountKey(lot.account) === accountKey)
                  .sort((a, b) => a.purchaseDate.localeCompare(b.purchaseDate));

                if (accountLotsMatchImportedSnapshot(existingAccountLots, importedLots)) {
                  mergedOpenLots.push(...existingAccountLots);
                  continue;
                }

                if (importedLots.length === 1) {
                  const importedLot = importedLots[0];
                  const hasExplicitPurchaseDate = explicitDateAccounts.has(accountKey);
                  const importedQty = Math.max(0, importedLot.quantity);
                  const existingQty = existingAccountLots.reduce((sum, lot) => sum + Math.max(0, lot.quantity), 0);
                  const existingBasis = existingAccountLots.reduce(
                    (sum, lot) => sum + Math.max(0, lot.quantity) * Math.max(0, lot.costBasis),
                    0
                  );
                  const existingAvg = existingQty > 0 ? existingBasis / existingQty : 0;
                  const importedPriceMatchesExisting = Math.abs(importedLot.costBasis - existingAvg) <= 0.01;
                  const existingLotKeys = new Set(
                    existingAccountLots.map((lot) =>
                      lotIdentityKey(lot.account, symbol, lot.purchaseDate, lot.quantity, lot.costBasis)
                    )
                  );
                  const importedLotKeys = new Set(
                    importedLots.map((lot) =>
                      lotIdentityKey(lot.account, symbol, lot.purchaseDate, lot.quantity, lot.costBasis)
                    )
                  );
                  const sameQtyDifferentLotSignature =
                    Math.abs(importedQty - existingQty) <= 1e-6 &&
                    importedLotKeys.size > 0 &&
                    existingLotKeys.size > 0 &&
                    (importedLotKeys.size !== existingLotKeys.size ||
                      [...importedLotKeys].some((key) => !existingLotKeys.has(key)));

                  if (existingAccountLots.length === 0) {
                    mergedOpenLots.push(importedLot);
                    continue;
                  }

                  if (hasExplicitPurchaseDate) {
                    mergedOpenLots.push(importedLot);
                    continue;
                  }

                  if (sameQtyDifferentLotSignature) {
                    mergedOpenLots.push(importedLot);
                    continue;
                  }

                  // CSV snapshot restated cost: keep stale per-lot prices only when qty AND avg still match.
                  if (!importedPriceMatchesExisting) {
                    mergedOpenLots.push(importedLot);
                    continue;
                  }

                  if (importedQty < existingQty) {
                    const reducedLots = reduceOpenLotsFifo(existingAccountLots, existingQty - importedQty).map((lot) => ({
                      ...lot,
                      account: lot.account?.trim() || importedLot.account,
                      isRetirementAccount:
                        lot.isRetirementAccount == null ? importedLot.isRetirementAccount : lot.isRetirementAccount,
                    }));
                    mergedOpenLots.push(...reducedLots);
                    continue;
                  }

                  if (importedQty > existingQty) {
                    mergedOpenLots.push(...existingAccountLots);
                    const deltaQty = importedQty - existingQty;
                    if (deltaQty > 0) {
                      mergedOpenLots.push({
                        ...importedLot,
                        quantity: deltaQty,
                        initialQuantity: deltaQty,
                      });
                    }
                    continue;
                  }

                  mergedOpenLots.push(
                    ...existingAccountLots.map((lot) => ({
                      ...lot,
                      account: lot.account?.trim() || importedLot.account,
                      isRetirementAccount:
                        lot.isRetirementAccount == null ? importedLot.isRetirementAccount : lot.isRetirementAccount,
                    }))
                  );
                  continue;
                }

                mergedOpenLots.push(...importedLots);
              }

              mergedOpenLots.sort((a, b) => a.purchaseDate.localeCompare(b.purchaseDate));

              const mergedTotalQty = mergedOpenLots.reduce((sum, lot) => sum + Math.max(0, lot.quantity), 0);
              const mergedTotalBasis = mergedOpenLots.reduce((sum, lot) => sum + Math.max(0, lot.quantity) * Math.max(0, lot.costBasis), 0);
              const mergedAverageCost = mergedTotalQty > 0 ? mergedTotalBasis / mergedTotalQty : 0;
              const strategy = strategyFromImportOrExisting(imported.template, existing);

              lotsBySymbol[symbol] = {
                open: mergedOpenLots,
                sold: mergedSoldLots,
              };
              stockMap.set(
                symbol,
                defaultStock({
                  symbol,
                  quantity: mergedTotalQty,
                  averageCost: mergedAverageCost,
                  lastPrice:
                    existing?.lastPrice && existing.lastPrice > 0
                      ? existing.lastPrice
                      : imported.template.price > 0
                        ? imported.template.price
                        : undefined,
                  shortSMA: strategy.shortSMA,
                  dynamicFactor: strategy.dynamicFactor,
                  stockLimit: strategy.stockLimit,
                  transactionLimit: strategy.transactionLimit,
                  targetPrice: imported.template.targetPrice ?? existing?.targetPrice,
                  name: imported.template.name ?? existing?.name,
                  pendingOptimization: existing?.pendingOptimization ?? true,
                  ...preserveImportedMetadata(existing),
                })
              );
              if (!existing) addedCount += 1;
              continue;
            }

            if ((existing?.quantity ?? 0) > 0 || hasExistingLotHistory) continue;

            delete lotsBySymbol[symbol];
            stockMap.set(
              symbol,
              defaultStock({
                symbol,
                quantity: 0,
                averageCost: 0,
                lastPrice: existing?.lastPrice,
                name: imported.template.name ?? existing?.name,
                pendingOptimization: true,
                ...preserveImportedMetadata(existing),
              })
            );
            if (!existing) addedCount += 1;
          }

          if (mode === "portfolio") {
            type ImportEvent =
              | { kind: "buy"; date: string; order: number; row: CsvImportRow }
              | { kind: "sell"; date: string; order: number; sell: (typeof uncoveredSells)[number] };
            const events: ImportEvent[] = [];
            let eventOrder = 0;
            for (const [symbol, symbolRows] of grouped.entries()) {
              for (const row of symbolRows) {
                const account = canonicalAccount(row.account, knownAccounts);
                const key = `${normalizeAccountKey(account)}|${symbol}`;
                if (!eventAccountSymbols.has(key) || Math.max(0, row.qty) <= 0) continue;
                events.push({
                  kind: "buy",
                  date: canonicalLotPurchaseDate(row.purchaseDate),
                  order: eventOrder,
                  row: { ...row, symbol, account },
                });
                eventOrder += 1;
              }
            }
            for (const sell of uncoveredSells) {
              const symbol = sell.trade.symbol.toUpperCase();
              const key = `${normalizeAccountKey(sell.account)}|${symbol}`;
              if (!eventAccountSymbols.has(key)) continue;
              events.push({
                kind: "sell",
                date: (sell.trade.tradeDate || defaultImportPurchaseDate()).slice(0, 10),
                order: eventOrder,
                sell,
              });
              eventOrder += 1;
            }
            events.sort((lhs, rhs) => {
              if (lhs.date !== rhs.date) return lhs.date.localeCompare(rhs.date);
              if (lhs.kind !== rhs.kind) return lhs.kind === "buy" ? -1 : 1;
              return lhs.order - rhs.order;
            });

            for (const event of events) {
              if (event.kind === "buy") {
                const symbol = event.row.symbol.toUpperCase();
                const bundle = lotsBySymbol[symbol] ?? { open: [], sold: [] };
                const account = displayAccount(event.row.account);
                if (hasOpenLotWithPurchase(bundle.open, account, event.row.purchaseDate, event.row.price)) continue;
                bundle.open.push({
                  id: uid(),
                  quantity: Math.max(0, event.row.qty),
                  costBasis: Math.max(0, event.row.price),
                  initialQuantity: Math.max(0, event.row.qty),
                  purchaseDate: canonicalLotPurchaseDate(event.row.purchaseDate),
                  account,
                  isRetirementAccount: event.row.isRetirementAccount ?? null,
                  status: "open",
                });
                bundle.open.sort((a, b) => a.purchaseDate.localeCompare(b.purchaseDate));
                lotsBySymbol[symbol] = bundle;
                continue;
              }

              const sell = event.sell;
              const symbol = sell.trade.symbol.toUpperCase();
              const bundle = lotsBySymbol[symbol] ?? { open: [], sold: [] };
              const openQty = bundle.open
                .filter((lot) => normalizeAccountKey(lot.account) === normalizeAccountKey(sell.account))
                .reduce((sum, lot) => sum + Math.max(0, lot.quantity), 0);
              if (openQty > 1e-6) {
                if (sell.trade.closedStatus !== true) {
                  const saleDay = (sell.trade.tradeDate || defaultImportPurchaseDate()).slice(0, 10);
                  let remainingHistory = sell.quantity;
                  bundle.sold = bundle.sold.filter((lot) => {
                    if (remainingHistory <= 1e-6) return true;
                    if (normalizeAccountKey(lot.account) !== normalizeAccountKey(sell.account)) return true;
                    if ((lot.saleDate ?? "").slice(0, 10) !== saleDay) return true;
                    if (Math.abs(lot.salePrice - sell.salePrice) > 0.01) return true;
                    const historyOnly = Math.abs(lot.realizedGainLoss ?? 0) <= 0.01;
                    if (!historyOnly) return true;
                    if (lot.quantity - remainingHistory > 1e-6) return true;
                    remainingHistory -= lot.quantity;
                    return false;
                  });
                }
                const reduced = reduceOpenLotsFifoForAccount(bundle.open, sell.quantity, sell.account, {
                  saleDate: sell.trade.tradeDate || defaultImportPurchaseDate(),
                });
                const soldQty = reduced.sold.reduce((sum, lot) => sum + lot.quantity, 0);
                bundle.open = reduced.openLots;
                for (const lot of reduced.sold) {
                  bundle.sold.unshift({
                    saleDate: sell.trade.tradeDate || defaultImportPurchaseDate(),
                    quantity: lot.quantity,
                    salePrice: Math.max(0, sell.salePrice),
                    realizedGainLoss: (sell.salePrice - lot.costBasis) * lot.quantity,
                    account: displayAccount(lot.account ?? sell.account),
                    isRetirementAccount: lot.isRetirementAccount ?? sell.trade.isRetirementAccount ?? null,
                  });
                }
                if (soldQty > 1e-6) {
                  importedTradeCount += 1;
                  const cashKey = explicitSellKey(reduced.sold[0]?.account ?? sell.account, symbol);
                  explicitSoldQtyByAccountSymbol.set(cashKey, (explicitSoldQtyByAccountSymbol.get(cashKey) ?? 0) + soldQty);
                  explicitSellProceedsByAccountSymbol.set(
                    cashKey,
                    (explicitSellProceedsByAccountSymbol.get(cashKey) ?? 0) + soldQty * sell.salePrice
                  );
                }
              } else {
                importedTradeCount += 1;
                bundle.sold.unshift({
                  saleDate: sell.trade.tradeDate || defaultImportPurchaseDate(),
                  quantity: sell.quantity,
                  salePrice: Math.max(0, sell.salePrice),
                  realizedGainLoss: 0,
                  account: displayAccount(sell.account),
                  isRetirementAccount: sell.trade.isRetirementAccount ?? null,
                });
              }
              lotsBySymbol[symbol] = bundle;
              const summary = summarizeOpenLots(bundle.open);
              const stock = stockMap.get(symbol);
              if (stock) {
                stockMap.set(symbol, {
                  ...stock,
                  quantity: summary.quantity,
                  averageCost: summary.quantity > 0 ? summary.averageCost : 0,
                });
              } else {
                stockMap.set(
                  symbol,
                  defaultStock({
                    symbol,
                    quantity: summary.quantity,
                    averageCost: summary.quantity > 0 ? summary.averageCost : 0,
                    pendingOptimization: true,
                  })
                );
              }
            }

            for (const sell of uncoveredSells) {
              const symbol = sell.trade.symbol.toUpperCase();
              const key = `${normalizeAccountKey(sell.account)}|${symbol}`;
              if (eventAccountSymbols.has(key)) continue;
              const bundle = lotsBySymbol[symbol] ?? { open: [], sold: [] };
              importedTradeCount += 1;
              bundle.sold.unshift({
                saleDate: sell.trade.tradeDate || defaultImportPurchaseDate(),
                quantity: sell.quantity,
                salePrice: Math.max(0, sell.salePrice),
                realizedGainLoss: 0,
                account: displayAccount(sell.account),
                isRetirementAccount: sell.trade.isRetirementAccount ?? null,
              });
              lotsBySymbol[symbol] = bundle;
            }
          }

          const ctx: RecalcContext = {
            etfProfitTarget: st.etfProfitTarget,
            stockProfitTarget: st.stockProfitTarget,
            useAISentimentForRecommendations: st.useAISentimentForRecommendations,
            useRSIGatingForRecommendations: st.useRSIGatingForRecommendations,
            rsiPeriodForRecommendations: st.rsiPeriodForRecommendations,
            rsiOversoldThresholdForRecommendations: st.rsiOversoldThresholdForRecommendations,
            rsiOverboughtThresholdForRecommendations: st.rsiOverboughtThresholdForRecommendations,
            rsiHysteresisPointsForRecommendations: st.rsiHysteresisPointsForRecommendations,
            rsiMinRisingDaysForRecommendations: st.rsiMinRisingDaysForRecommendations,
            sellOnlyLongTermQualified: st.sellOnlyLongTermQualified,
            lotsBySymbol,
          };
          const postImportQtyBySymbol = new Map<string, number>();
          for (const stock of stockMap.values()) {
            const lots = lotsBySymbol[stock.symbol];
            const openQty = lots?.open.reduce((sum, lot) => sum + Math.max(0, lot.quantity), 0) ?? stock.quantity;
            if (openQty > 0) postImportQtyBySymbol.set(stock.symbol, openQty);
          }

          const preLotSignatureMap = new Map<string, Set<string>>();
          for (const [symbol, bundle] of Object.entries(st.lotsBySymbol)) {
            const signatures = new Set(
              bundle.open.map((lot) => lotIdentityKey(lot.account, symbol, lot.purchaseDate, lot.quantity, lot.costBasis))
            );
            if (signatures.size > 0) preLotSignatureMap.set(symbol.toUpperCase(), signatures);
          }

          const postLotSignatureMap = new Map<string, Set<string>>();
          for (const [symbol, bundle] of Object.entries(lotsBySymbol)) {
            const signatures = new Set(
              bundle.open.map((lot) => lotIdentityKey(lot.account, symbol, lot.purchaseDate, lot.quantity, lot.costBasis))
            );
            if (signatures.size > 0) postLotSignatureMap.set(symbol.toUpperCase(), signatures);
          }

          const allSymbolsForDiff = new Set<string>([
            ...preImportQtyBySymbol.keys(),
            ...postImportQtyBySymbol.keys(),
          ]);
          for (const symbol of allSymbolsForDiff) {
            const beforeQty = preImportQtyBySymbol.get(symbol) ?? 0;
            const afterQty = postImportQtyBySymbol.get(symbol) ?? 0;
            const delta = afterQty - beforeQty;
            if (Math.abs(delta) > 1e-6) {
              netUpdatesMap.set(symbol, (netUpdatesMap.get(symbol) ?? 0) + delta);
            }

            const beforeSigs = preLotSignatureMap.get(symbol) ?? new Set<string>();
            const afterSigs = postLotSignatureMap.get(symbol) ?? new Set<string>();
            const sameQtyLotChange =
              Math.abs(beforeQty - afterQty) <= 1e-6 &&
              beforeSigs.size > 0 &&
              afterSigs.size > 0 &&
              (beforeSigs.size !== afterSigs.size || [...beforeSigs].some((key) => !afterSigs.has(key)));
            if (sameQtyLotChange) {
              lotDetailUpdateSymbols.add(symbol);
            }
          }

          for (const bundle of Object.values(lotsBySymbol)) {
            for (const lot of bundle.open) {
              lot.account = canonicalAccount(lot.account, knownAccounts);
            }
          }

          const postPositionsByAccountSymbol = positionsByAccountSymbol(stockMap, lotsBySymbol);
          let nextLots = migrateCashLots(lotsBySymbol, st.cashBalance);
          let runningCash = st.cashBalance;
          const moveCash = (name: string, delta: number): number => {
            if (Math.abs(delta) <= 1e-6 || !hasExplicitAccount(name)) return 0;
            nextLots = applyCashDelta(migrateCashLots(nextLots, runningCash, name), name, delta, { confineToAccount: true });
            const after = cashLotQuantity(nextLots[CASH_SYMBOL]);
            const moved = after - runningCash;
            runningCash = after;
            return moved;
          };
          const lastPriceBySymbol = new Map(
            [...stockMap.values(), ...preImportStockMap.values()]
              .filter((stock) => !isCashSymbol(stock.symbol))
              .map((stock) => [stock.symbol.toUpperCase(), stock.lastPrice ?? 0] as const)
          );
          const cashByAccount = cashDeltasFromDetectedQtyChanges(
            prePositionsByAccountSymbol,
            postPositionsByAccountSymbol,
            {
              explicitSoldQtyByAccountSymbol,
              explicitSoldProceedsByAccountSymbol: explicitSellProceedsByAccountSymbol,
              lastPriceBySymbol,
              splitAdjustedSymbols,
            }
          );
          if (mode === "portfolio" && cashMode === "trades") {
            for (const { name, delta } of cashByAccount.values()) {
              if (Math.abs(delta) <= 1e-6) continue;
              cashFlow += moveCash(name, delta) - delta;
            }
          } else if (mode === "portfolio") {
            for (const key of new Set([...prePositionsByAccountSymbol.keys(), ...postPositionsByAccountSymbol.keys()])) {
              const before = prePositionsByAccountSymbol.get(key);
              const after = postPositionsByAccountSymbol.get(key);
              const symbol = (key.split("|")[1] ?? "").toUpperCase();
              const quantity = (after?.qty ?? 0) - (before?.qty ?? 0);
              if (Math.abs(quantity) <= 1e-6 || symbol.startsWith("$")) continue;
              if (isSplitNeutralHoldingChange(before?.qty ?? 0, after?.qty ?? 0, before?.basis ?? 0, after?.basis ?? 0)) continue;
              const basisRef = after ?? before!;
              corrections.push({ symbol, quantity, cost: basisRef.basis / basisRef.qty });
            }
          }

          const seenRows = appliedCsvCashRows();
          const occurrences = new Map<string, number>();
          const balances: CsvCashAdjustment[] = [];
          const cashRows = [...cashAdjustments].sort((a, b) => (b.amount > 0 ? 1 : 0) - (a.amount > 0 ? 1 : 0));
          for (const adj of cashRows) {
            if (Math.abs(adj.amount) <= 1e-6) continue;
            const name = canonicalAccount(adj.account, knownAccounts);
            if (adj.kind === "balance") {
              balances.push({ ...adj, account: name });
              continue;
            }
            if (adj.key) {
              const base = `${accountKey(name)}|${adj.key}`;
              const n = occurrences.get(base) ?? 0;
              occurrences.set(base, n + 1);
              const rowKey = `${base}|${n}`;
              if (seenRows.has(rowKey)) continue;
              newCashRowKeys.push(rowKey);
            }
            const moved = moveCash(name, adj.amount);
            if (adj.kind !== "income") cashFlow += moved;
          }
          // A stated balance is the final word for that account.
          for (const adj of balances) {
            nextLots = setAccountCash(migrateCashLots(nextLots, runningCash, adj.account), adj.account, Math.max(0, adj.amount));
            const after = cashLotQuantity(nextLots[CASH_SYMBOL]);
            cashFlow += after - runningCash;
            runningCash = after;
          }

          cashAdjustedBy = runningCash - st.cashBalance;
          for (const [symbol, bundle] of Object.entries(nextLots)) {
            if (isCashSymbol(symbol)) continue;
            const open = bundle.open ?? [];
            const quantity = open.reduce((sum, lot) => sum + Math.max(0, lot.quantity), 0);
            const basis = open.reduce((sum, lot) => sum + Math.max(0, lot.quantity) * Math.max(0, lot.costBasis), 0);
            const stock = stockMap.get(symbol);
            if (!stock) continue;
            stockMap.set(symbol, {
              ...stock,
              quantity,
              averageCost: quantity > 0 ? basis / quantity : 0,
            });
          }
          const sortedStocks = [...stockMap.values()]
            .filter((stock) => !isCashSymbol(stock.symbol))
            .sort((a, b) => a.symbol.localeCompare(b.symbol));
          const tradeJournal = buildTradeJournalFromLots(nextLots);
          const nextCashBalance = runningCash;
          if (dryRun) return {};
          const derived = derivePortfolioState(sortedStocks, nextCashBalance, { ...ctx, lotsBySymbol: nextLots }, st);

          return {
            stocks: derived.stocks,
            lotsBySymbol: nextLots,
            tradeJournal,
            portfolioSize: derived.portfolioSize,
            cashBalance: nextCashBalance,
            lastLocalMutationAt: mutationAt,
          };
        };
        if (dryRun) runImport(get());
        else {
          set((st) => {
            const next = runImport(st);
            if (corrections.length === 0) recordImportCorrection([], cashFlow, st.stocks);
            return next;
          });
          rememberCsvCashRows(newCashRowKeys);
        }

        const netUpdates = [...netUpdatesMap.entries()]
          .filter(([, delta]) => Math.abs(delta) > 1e-6)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([symbol, delta]) => ({
            symbol,
            action: delta > 0 ? ("BUY" as const) : ("SELL" as const),
            qty: Math.abs(delta),
            account: undefined as string | undefined,
          }));
        if (accountSaleEvents.length > 0) {
          const seen = new Set(netUpdates.filter((update) => update.action === "SELL").map((update) => update.symbol));
          for (const event of accountSaleEvents) {
            if (seen.has(event.symbol)) {
              const match = netUpdates.find((update) => update.action === "SELL" && update.symbol === event.symbol && !update.account);
              if (match && !match.account) match.account = event.account;
            }
          }
        }

        return {
          importType,
          importedSymbols,
          importedCount: importedSymbols.length,
          addedCount,
          prunedWatchlistCount,
          importedTradeCount,
          netUpdates,
          lotDetailUpdates: [...lotDetailUpdateSymbols].sort((a, b) => a.localeCompare(b)),
          liquidationCashCredited,
          cashAdjustedBy,
          splitAdjustedSymbols: [...splitAdjustedSymbols].sort(),
          corrections,
          cashFlow: corrections.length > 0 ? cashFlow : 0,
        };
      },
      replaceFromCloudSync: (payload) =>
        set((st) => {
          const normalizedFixedIncome = sanitizeFixedIncomeByAccount(payload.fixedIncomeByAccount);
          const ctx: RecalcContext = {
            etfProfitTarget: st.etfProfitTarget,
            stockProfitTarget: st.stockProfitTarget,
            useAISentimentForRecommendations: st.useAISentimentForRecommendations,
            useRSIGatingForRecommendations: st.useRSIGatingForRecommendations,
            rsiPeriodForRecommendations: st.rsiPeriodForRecommendations,
            rsiOversoldThresholdForRecommendations: st.rsiOversoldThresholdForRecommendations,
            rsiOverboughtThresholdForRecommendations: st.rsiOverboughtThresholdForRecommendations,
            rsiHysteresisPointsForRecommendations: st.rsiHysteresisPointsForRecommendations,
            rsiMinRisingDaysForRecommendations: st.rsiMinRisingDaysForRecommendations,
            sellOnlyLongTermQualified: st.sellOnlyLongTermQualified,
            lotsBySymbol: payload.lotsBySymbol,
          };
          const derived = derivePortfolioState(payload.stocks, payload.cashBalance, ctx, {
            ...st,
            fixedIncomeByAccount: normalizedFixedIncome,
          }, {
            shouldRecalculateLimits: false,
          });
          const inferredJournal = buildTradeJournalFromLots(payload.lotsBySymbol);
          return {
            cashBalance: payload.cashBalance,
            fixedIncomeByAccount: normalizedFixedIncome,
            stocks: derived.stocks,
            lotsBySymbol: payload.lotsBySymbol,
            tradeJournal: inferredJournal,
            portfolioSize: derived.portfolioSize,
            onboardingComplete: payload.onboardingComplete,
          };
        }),
    }),
    {
      name: "stocks-pm-portfolio",
      storage: createJSONStorage(() => ({
        getItem: (name) => (typeof window === "undefined" ? null : localStorage.getItem(name)),
        setItem: (name, value) => {
          setLocalStorageItem(name, value);
        },
        removeItem: (name) => {
          if (typeof window === "undefined") return;
          localStorage.removeItem(name);
        },
      })),
      merge: (persisted, current) => {
        const p = persisted as Partial<Pick<State, keyof State>> | undefined;
        return {
          ...current,
          ...p,
          stocks: Array.isArray(p?.stocks) ? p.stocks.filter((stock) => !isSettingsSymbol(stock.symbol)) : current.stocks,
          guideEtfShareByRisk: typeof p?.guideEtfShareByRisk === "boolean" ? p.guideEtfShareByRisk : current.guideEtfShareByRisk,
          etfSharePercentUserSet: etfSharePercentWasSet(
            typeof p?.etfSharePercentUserSet === "boolean" ? p.etfSharePercentUserSet : undefined,
            {
              etfShareMinPctLow: p?.etfShareMinPctLow ?? current.etfShareMinPctLow,
              etfShareMaxPctLow: p?.etfShareMaxPctLow ?? current.etfShareMaxPctLow,
              etfShareMinPctMedium: p?.etfShareMinPctMedium ?? current.etfShareMinPctMedium,
              etfShareMaxPctMedium: p?.etfShareMaxPctMedium ?? current.etfShareMaxPctMedium,
              etfShareMinPctHigh: p?.etfShareMinPctHigh ?? current.etfShareMinPctHigh,
              etfShareMaxPctHigh: p?.etfShareMaxPctHigh ?? current.etfShareMaxPctHigh,
            }
          ),
          tradeJournal: Array.isArray(p?.tradeJournal) ? p.tradeJournal : current.tradeJournal,
          // Reset transient runtime flags — these should never survive a page reload.
          // If optimizing/importing was in-flight when the page was closed, the job
          // is dead; persisting true permanently locks the Import CSV button.
          optimizing: false,
        };
      },
    }
  )
);
