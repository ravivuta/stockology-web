/**
 * Risk-return score and recommendation rules aligned with the current iOS app:
 * `UnifiedDataStore.calculateScore` + `RecommendationEngine.compute`.
 */

import { formatCurrency } from "@/lib/numberFormat";

export type IosOpenLot = {
  purchaseDate?: string;
  quantity?: number;
  costBasis?: number;
  status?: string;
  isRetirementAccount?: boolean | null;
};

export type IosSoldLot = {
  saleDate?: string;
  quantity?: number;
  salePrice?: number;
  realizedGainLoss?: number;
  isRetirementAccount?: boolean | null;
};

export type IosStockInput = {
  symbol: string;
  quantity: number;
  averageCost: number;
  lastPrice?: number;
  shortSMA: number;
  dynamicFactor: number;
  stockLimit: number;
  transactionLimit: number;
  isETF?: boolean;
  analystTarget?: number;
  analystTargetLow?: number;
  analystTargetMedian?: number;
  analystTargetHigh?: number;
  analystTargetMean?: number;
  analystAvg?: string;
  marketCap?: number;
  peg?: number;
  trailingPE?: number | null;
  beta?: number | null;
  returnOnEquity?: number;
  profitMargin?: number;
  debtToEquity?: number;
  moatScore?: number | null;
  dividendYield?: number | null;
  payoutRatio?: number | null;
  score?: number;
  /** Stored leftover upside used when no analyst target is available. */
  upsidePercent?: number;
  /** iOS market-data sync skip. Skipped names stay out of shortlist ranking. */
  syncSkip?: boolean;
  aiSentimentScore?: number;
  aiSentimentLastUpdated?: string; // ISO8601 timestamp
  movingAvg?: number;
  /** Calendar day (YYYY-MM-DD) and SMA period of `movingAvg`. History is static during the day. */
  movingAvgComputedOn?: string;
  movingAvgPeriod?: number;
  isShortlisted?: boolean;
  isInWatchlistSize?: boolean;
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
  openLots?: IosOpenLot[];
  soldLots?: IosSoldLot[];
};

export type AnalystTargetTier =
  | "high"
  | "median"
  | "low"
  | "mean"
  | "legacy"
  | "fallback";

export function selectedAnalystTarget(
  stock: Pick<
    IosStockInput,
    | "isETF"
    | "analystAvg"
    | "moatScore"
    | "analystTarget"
    | "analystTargetLow"
    | "analystTargetMedian"
    | "analystTargetHigh"
    | "analystTargetMean"
  >,
  analystTargetOverride?: number
): { value: number | undefined; tier: AnalystTargetTier } {
  if (stock.isETF === true) return { value: undefined, tier: "fallback" };

  const candidateHigh = stock.analystTargetHigh;
  const candidateMedian = stock.analystTargetMedian;
  const candidateLow = stock.analystTargetLow;
  const candidateMean = stock.analystTargetMean;
  const candidateLegacy = analystTargetOverride ?? stock.analystTarget;

  const firstValid = (
    candidates: Array<[number | undefined, Exclude<AnalystTargetTier, "fallback">]>
  ): { value: number | undefined; tier: AnalystTargetTier } => {
    for (const [value, tier] of candidates) {
      if ((value ?? 0) > 0) return { value, tier };
    }
    return { value: undefined, tier: "fallback" };
  };

  // High target is a quality choice. It does not follow the composite score,
  // because that score includes leftover upside and moves with the stock price.
  const analystText = stock.analystAvg?.trim() ?? "";
  const analystRating = analystText === "" ? Number.NaN : Number.parseFloat(analystText);
  const usesHighTarget = Number.isFinite(analystRating)
    ? analystRating >= 4.5
    : stock.moatScore != null && Number.isFinite(stock.moatScore) && stock.moatScore >= 80;

  if (usesHighTarget) {
    return firstValid([
      [candidateHigh, "high"],
      [candidateMedian, "median"],
      [candidateMean, "mean"],
      [candidateLegacy, "legacy"],
      [candidateLow, "low"],
    ]);
  }

  return firstValid([
    [candidateMedian, "median"],
    [candidateMean, "mean"],
    [candidateLegacy, "legacy"],
    [candidateHigh, "high"],
    [candidateLow, "low"],
  ]);
}

export const MANUAL_PROFIT_TARGET_HELP =
  "Uses the manual profit target because no analyst target is available.";

/** Live expected return uses the manual profit percent only when no analyst target was selected and a cost basis exists. */
export function expectedReturnUsesManualProfitTarget(
  stock: Pick<IosStockInput, "isETF" | "analystAvg" | "moatScore" | "analystTarget" | "analystTargetLow" | "analystTargetMedian" | "analystTargetHigh" | "analystTargetMean" | "averageCost" | "lastPrice">
): boolean {
  const selected = selectedAnalystTarget(stock);
  if (selected.value != null && selected.value > 0) return false;
  const averageCost = stock.averageCost ?? 0;
  const lastPrice = stock.lastPrice ?? 0;
  return averageCost > 0 && lastPrice > 0;
}

export function analystTargetSourceLabel(tier: AnalystTargetTier): string {
  switch (tier) {
    case "high":
      return "Analyst High";
    case "median":
      return "Analyst Median";
    case "low":
      return "Analyst Low";
    case "mean":
      return "Analyst Mean";
    case "legacy":
      return "Legacy Analyst Target";
    case "fallback":
      return "Fallback";
  }
}

const QUALITY_ROE_SHARE = 0.35;
const QUALITY_DEBT_SHARE = 0.3;
const QUALITY_MARGIN_SHARE = 0.2;
const QUALITY_PEG_SHARE = 0.15;

/** PEG, or PEGY when payout is under 51%. Growth% = P/E ÷ PEG; PEGY = P/E / (growth% + yield%). */
export function valuationRatio(
  peg: number,
  trailingPE?: number | null,
  dividendYield?: number | null,
  payout?: number | null
): { ratio: number; includesYield: boolean; label: "PEG" | "PEGY" } {
  if (!(peg > 0)) return { ratio: peg, includesYield: false, label: "PEG" };
  if (trailingPE == null || !Number.isFinite(trailingPE) || trailingPE <= 0) {
    return { ratio: peg, includesYield: false, label: "PEG" };
  }
  if (dividendYield == null || !Number.isFinite(dividendYield) || dividendYield <= 0) {
    return { ratio: peg, includesYield: false, label: "PEG" };
  }
  if (payout == null || !Number.isFinite(payout)) return { ratio: peg, includesYield: false, label: "PEG" };
  const payoutDecimal = payout > 2 ? payout / 100 : payout;
  if (payoutDecimal < 0 || payoutDecimal >= 0.51) return { ratio: peg, includesYield: false, label: "PEG" };
  const yieldPercent = dividendYield > 1 ? dividendYield : dividendYield * 100;
  const growthPercent = trailingPE / peg;
  const expected = growthPercent + yieldPercent;
  if (!(expected > 0)) return { ratio: peg, includesYield: false, label: "PEG" };
  return { ratio: trailingPE / expected, includesYield: true, label: "PEGY" };
}

function pegNormalized(pegRatio: number): number {
  if (pegRatio < 1) return 1.0;
  if (pegRatio < 1.5) return 0.8;
  if (pegRatio < 2) return 0.6;
  if (pegRatio < 3) return 0.4;
  if (pegRatio < 5) return 0.2;
  return 0.05;
}

function roeNormalized(roe: number): number {
  const value = roe > 2 ? roe / 100 : roe;
  if (value >= 0.3) return 1.0;
  if (value >= 0.2) return 0.9;
  if (value >= 0.15) return 0.7;
  if (value >= 0.1) return 0.35;
  return 0.0;
}

function marginNormalized(margin: number): number {
  const value = margin > 2 || margin < -2 ? margin / 100 : margin;
  if (value >= 0.4) return 1.0;
  if (value >= 0.25) return 0.9;
  if (value >= 0.15) return 0.75;
  if (value >= 0.08) return 0.45;
  if (value >= 0) return 0.0;
  if (value >= -0.1) return -0.1;
  if (value >= -0.2) return -0.25;
  return -0.5;
}

function debtToEquityNormalized(debtToEquity: number): number {
  const ratio = debtToEquity > 1 ? debtToEquity / 100 : debtToEquity;
  if (ratio < 0.25) return 1.0;
  if (ratio < 0.5) return 0.85;
  if (ratio < 0.8) return 0.55;
  if (ratio <= 1) return 0.2;
  if (ratio <= 1.8) return -0.25;
  if (ratio <= 3) return -0.65;
  return -1.0;
}

function weightedQualityNormalized(components: Array<{ normalized: number; share: number }>): number {
  const shareSum = components.reduce((sum, item) => sum + item.share, 0);
  if (shareSum <= 0) return 0;
  return components.reduce((sum, item) => sum + item.normalized * item.share, 0) / shareSum;
}

export function dividendYieldPercent(value: number): number {
  return value > 1 ? value : value * 100;
}

export function payoutRatioDecimal(value: number): number {
  return value > 2 ? value / 100 : value;
}

export type IosRecOut = {
  action: string;
  comments: string;
  nextBuyPrice: number;
  movingAvg: number;
  expectedReturnPct: number;
};

export type IosRecOptions = {
  closes?: number[];
  etfProfitTargetPercent?: number;
  stockProfitTargetPercent?: number;
  skipWashSaleCheck?: boolean;
  relaxScoreRequirement?: boolean;
  useAISentiment?: boolean;
  useRSIGating?: boolean;
  rsiPeriod?: number;
  rsiOversoldThreshold?: number;
  rsiOverboughtThreshold?: number;
  rsiHysteresisPoints?: number;
  rsiMinRisingDays?: number;
  sellOnlyLongTermQualified?: boolean;
  useTraderMode?: boolean;
  useMarketRegimeCashTilt?: boolean;
  pauseBuysForOutlook?: boolean;
  marketOutlookCashTargetPct?: number;
  marketOutlookLabel?: string;
  cashSharePct?: number;
  /** Cash plus fixed income, same buying power iOS passes as available cash. */
  availableCash?: number;
  retirementAvailableCash?: number;
  escalatingEntry?: boolean;
};

export type WashSaleInfo = {
  canBuy: boolean;
  restrictedUntil: Date | null;
  daysRemaining: number;
  restrictingLoss: number | null;
  displayText: string;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const UNKNOWN_PURCHASE_DATE_MAX_MS = 2 * DAY_MS;

export function localCalendarDay(date = new Date()): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export function sma(values: number[], window: number): number {
  if (window <= 0 || values.length === 0) return 0;
  const w = Math.min(window, values.length);
  const slice = values.slice(-w);
  return slice.reduce((a, b) => a + b, 0) / slice.length;
}

/** iOS appends the live price to RSI closes from 9:30 until 16:30 America/New_York on weekdays. */
export function closesWithIntradayLivePoint(closes: number[], currentPrice: number, now = new Date()): number[] {
  if (!Number.isFinite(currentPrice) || currentPrice <= 0) return closes;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    hour: "numeric",
    minute: "numeric",
    hourCycle: "h23",
  }).formatToParts(now);
  const weekday = parts.find((part) => part.type === "weekday")?.value;
  if (weekday === "Sat" || weekday === "Sun") return closes;
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? "0");
  const minute = Number(parts.find((part) => part.type === "minute")?.value ?? "0");
  const totalMinutes = hour * 60 + minute;
  if (totalMinutes < 9 * 60 + 30 || totalMinutes >= 16 * 60 + 30) return closes;
  const lastClose = closes.at(-1);
  if (lastClose != null && Number.isFinite(lastClose) && lastClose > 0) {
    if (Math.abs(lastClose - currentPrice) / Math.max(lastClose, 0.0001) < 0.0001) return closes;
  } else if (closes.length === 0) {
    return [currentPrice];
  }
  return [...closes, currentPrice];
}

export function rsiSeries(values: number[], period: number): number[] {
  if (period <= 1 || values.length <= period) return [];

  const gains: number[] = [];
  const losses: number[] = [];
  for (let i = 1; i < values.length; i += 1) {
    const delta = values[i] - values[i - 1];
    gains.push(Math.max(delta, 0));
    losses.push(Math.max(-delta, 0));
  }

  let avgGain = gains.slice(0, period).reduce((a, b) => a + b, 0) / period;
  let avgLoss = losses.slice(0, period).reduce((a, b) => a + b, 0) / period;

  const out: number[] = [];
  const firstRsi = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  out.push(firstRsi);

  for (let i = period; i < gains.length; i += 1) {
    avgGain = ((avgGain * (period - 1)) + gains[i]) / period;
    avgLoss = ((avgLoss * (period - 1)) + losses[i]) / period;
    const rsi = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    out.push(rsi);
  }

  return out;
}

export function passesRSIReversalWithHysteresis(
  closes: number[],
  period: number,
  oversoldThreshold: number,
  hysteresisPoints: number,
  minRisingDays: number
): boolean {
  const safePeriod = Math.max(2, period);
  const safeRisingDays = Math.max(1, minRisingDays);
  const safeHysteresis = Math.max(0, hysteresisPoints);
  const series = rsiSeries(closes, safePeriod);
  if (series.length < safeRisingDays + 1) return false;

  const lookback = Math.min(series.length, Math.max(10, safePeriod * 2));
  const recent = series.slice(-lookback);
  let troughIndex = -1;
  for (let i = recent.length - 1; i >= 0; i -= 1) {
    if (recent[i] < oversoldThreshold) {
      troughIndex = i;
      break;
    }
  }
  if (troughIndex < 0) return false;

  const trough = recent[troughIndex];
  const postTrough = recent.slice(troughIndex);
  if (postTrough.length < safeRisingDays + 1) return false;

  const currentRSI = postTrough[postTrough.length - 1] ?? 0;
  const amplitudeRecovered = currentRSI - trough >= safeHysteresis;

  for (let offset = 0; offset < safeRisingDays; offset += 1) {
    const right = postTrough.length - 1 - offset;
    const left = right - 1;
    if (postTrough[right] <= postTrough[left]) return false;
  }
  return amplitudeRecovered;
}

/** Confirmed oversold RSI reversal on an index. */
export function passesIndexOversoldRecovery(closes: number[]): boolean {
  if (passesRSIReversalWithHysteresis(closes, 14, 30, 5, 2)) return true;
  return passesRSIReversalWithHysteresis(closes, 14, 40, 8, 1);
}

/** Live ≥2% bounce from RSI under 40. Eases a drawdown only — not a stretched-tape buy. */
export function passesIndexThrustBounce(closes: number[]): boolean {
  if (closes.length < 3) return false;
  const prevClose = closes[closes.length - 2] ?? 0;
  const lastClose = closes[closes.length - 1] ?? 0;
  if (prevClose <= 0 || lastClose <= 0) return false;
  const dayReturn = (lastClose - prevClose) / prevClose;
  const series = rsiSeries(closes, 14);
  if (series.length < 2) return false;
  const rsiNow = series[series.length - 1] ?? 0;
  const rsiPrev = series[series.length - 2] ?? 0;
  const recentMin = Math.min(...series.slice(-10));
  return dayReturn >= 0.02 && rsiNow > rsiPrev && recentMin < 40;
}

/** Index-level ease-cash signal. Stock BUY/ADD still uses the strict oversold-30 gate. */
export function passesIndexMarketRecovery(closes: number[]): boolean {
  return passesIndexOversoldRecovery(closes) || passesIndexThrustBounce(closes);
}

export function deriveMarketRegimeNowcast(
  macroScore: number | null,
  spyVsSma200Pct: number | undefined,
  iwmVsSma200Pct: number | undefined,
  oversoldRecovery: boolean,
  thrustBounce: boolean
): { regime: "risk_on" | "neutral" | "elevated" | "risk_off"; cashTargetPct: number } {
  const deepDrawdown = (spyVsSma200Pct ?? 100) <= -5 || (iwmVsSma200Pct ?? 100) <= -5;
  const overextended = (spyVsSma200Pct ?? -100) >= 6 || (iwmVsSma200Pct ?? -100) >= 6;
  const mildlyExtended = (spyVsSma200Pct ?? -100) >= 3 || (iwmVsSma200Pct ?? -100) >= 3;
  const easeDefensive = oversoldRecovery || thrustBounce;

  if (macroScore != null) {
    if (macroScore <= 20) return { regime: "risk_off", cashTargetPct: 50 };
    if (macroScore <= 35 || (macroScore <= 45 && overextended)) {
      return easeDefensive
        ? { regime: "elevated", cashTargetPct: 25 }
        : { regime: "risk_off", cashTargetPct: 35 };
    }
  }
  if (deepDrawdown) {
    return easeDefensive
      ? { regime: "elevated", cashTargetPct: 25 }
      : { regime: "risk_off", cashTargetPct: 35 };
  }
  if (overextended) {
    return { regime: "elevated", cashTargetPct: 25 };
  }
  if (macroScore == null) {
    if (mildlyExtended) return { regime: "elevated", cashTargetPct: 25 };
    if (oversoldRecovery) return { regime: "risk_on", cashTargetPct: 10 };
    return { regime: "neutral", cashTargetPct: 30 };
  }
  if (macroScore <= 50 || (macroScore < 55 && mildlyExtended)) {
    if (oversoldRecovery && macroScore >= 45) return { regime: "neutral", cashTargetPct: 30 };
    return { regime: "elevated", cashTargetPct: 25 };
  }
  if (macroScore >= 65 || (oversoldRecovery && macroScore >= 55)) {
    return { regime: "risk_on", cashTargetPct: 10 };
  }
  return { regime: "neutral", cashTargetPct: 30 };
}

export function passesRSISellSignalWithHysteresis(
  closes: number[],
  period: number,
  overboughtThreshold: number,
  hysteresisPoints: number,
  minFallingDays: number
): boolean {
  const safePeriod = Math.max(2, period);
  const safeFallingDays = Math.max(1, minFallingDays);
  const safeHysteresis = Math.max(0, hysteresisPoints);
  const series = rsiSeries(closes, safePeriod);
  if (series.length < safeFallingDays + 1) return false;

  const lookback = Math.min(series.length, Math.max(10, safePeriod * 2));
  const recent = series.slice(-lookback);
  let peakIndex = -1;
  for (let i = recent.length - 1; i >= 0; i -= 1) {
    if (recent[i] > overboughtThreshold) {
      peakIndex = i;
      break;
    }
  }
  if (peakIndex < 0) return false;

  const peak = recent[peakIndex];
  const postPeak = recent.slice(peakIndex);
  if (postPeak.length < safeFallingDays + 1) return false;

  const currentRSI = postPeak[postPeak.length - 1] ?? 100;
  const amplitudeDeclined = peak - currentRSI >= safeHysteresis;

  for (let offset = 0; offset < safeFallingDays; offset += 1) {
    const right = postPeak.length - 1 - offset;
    const left = right - 1;
    if (postPeak[right] >= postPeak[left]) return false;
  }
  return amplitudeDeclined;
}

function getEasternOffsetMinutesFor(date: Date): number {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    timeZoneName: "shortOffset",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });

  const match = formatter.formatToParts(date).find((part) => part.type === "timeZoneName")?.value ?? "GMT";
  const offsetMatch = match.match(/GMT([+-])(\d{1,2})(?::?(\d{2}))?/);
  if (!offsetMatch) return 0;

  const sign = offsetMatch[1] === "-" ? -1 : 1;
  const hours = Number(offsetMatch[2] ?? 0);
  const minutes = Number(offsetMatch[3] ?? 0);
  return sign * (hours * 60 + minutes);
}

function parseDate(value: string | undefined): Date | null {
  if (!value) return null;

  const trimmed = value.trim();
  const isoMatch = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    const middayUtc = Date.UTC(year, month - 1, day, 12, 0, 0);
    const offsetMinutes = getEasternOffsetMinutesFor(new Date(middayUtc));
    return new Date(middayUtc - offsetMinutes * 60 * 1000);
  }

  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms);
}

export function isUnknownPurchaseDate(date: Date | null): boolean {
  if (!date) return true;
  return date.getTime() < UNKNOWN_PURCHASE_DATE_MAX_MS;
}

export function getOldestOpenLotDate(stock: IosStockInput): Date | null {
  const dates = (stock.openLots ?? [])
    .map((lot) => parseDate(lot.purchaseDate))
    .filter((date): date is Date => date != null)
    .sort((a, b) => a.getTime() - b.getTime());
  return dates[0] ?? null;
}

export function getOldestTaxableGainLotDate(stock: IosStockInput, currentPrice: number): Date | null {
  const dates = (stock.openLots ?? [])
    .filter((lot) => lot.isRetirementAccount !== true && typeof lot.costBasis === "number" && lot.costBasis < currentPrice)
    .map((lot) => parseDate(lot.purchaseDate))
    .filter((date): date is Date => date != null)
    .sort((a, b) => a.getTime() - b.getTime());
  return dates[0] ?? null;
}

export function retirementOpenQuantity(stock: IosStockInput): number {
  return (stock.openLots ?? [])
    .filter((lot) => lot.isRetirementAccount === true)
    .reduce((sum, lot) => sum + Math.max(0, lot.quantity ?? 0), 0);
}

function isLongTermLot(lot: IosOpenLot, now = Date.now()): boolean {
  const date = parseDate(lot.purchaseDate);
  if (!date || isUnknownPurchaseDate(date)) return false;
  return now - date.getTime() > 365 * DAY_MS;
}

export function taxAwareEligibleReduceQuantity(stock: IosStockInput, currentPrice: number): number {
  return (stock.openLots ?? [])
    .filter((lot) => (lot.quantity ?? 0) > 1e-6)
    .reduce((sum, lot) => {
      const qty = Math.max(0, lot.quantity ?? 0);
      if (lot.isRetirementAccount === true) return sum + qty;
      const cost = lot.costBasis;
      if (typeof cost === "number" && cost > currentPrice) return sum + qty;
      if (isLongTermLot(lot)) return sum + qty;
      return sum;
    }, 0);
}

export function passesLongTermCheckForReduce(
  stock: IosStockInput,
  currentPrice: number,
  reduceQty: number,
  sellOnlyLongTermQualified: boolean
): boolean {
  if (!sellOnlyLongTermQualified) return true;
  if (reduceQty <= 1e-6) return true;
  return taxAwareEligibleReduceQuantity(stock, currentPrice) + 1e-6 >= reduceQty;
}

function washSaleWindowLabel(info: Pick<WashSaleInfo, "restrictedUntil" | "daysRemaining">): string {
  if (info.restrictedUntil) {
    const until = info.restrictedUntil.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
    return `until ${until} (${info.daysRemaining} days)`;
  }
  return "for the 30-day window";
}

export function washSaleAllowsRetirementPurchaseComment(info: WashSaleInfo): string {
  return `Wash sale flag is on ${washSaleWindowLabel(info)}. Buy is allowed in a retirement account only.`;
}

export function washSaleNeedsRetirementCashComment(info: WashSaleInfo): string {
  return `Wash sale flag is on ${washSaleWindowLabel(info)}. Taxable repurchase is restricted. Buy/add is allowed in a retirement account when retirement cash can cover at least one share.`;
}

export function getWashSaleInfo(stock: IosStockInput, now = new Date()): WashSaleInfo {
  const washSaleRestrictionDays = 30;
  const soldLotRetentionDays = 90;

  let restrictedUntil: Date | null = null;
  let restrictingLoss: number | null = null;

  for (const sold of stock.soldLots ?? []) {
    // IRA/401(k) losses are not deductible, so they do not create a wash-sale buy restriction.
    if (sold.isRetirementAccount === true) continue;
    const saleDate = parseDate(sold.saleDate);
    const realized = Number(sold.realizedGainLoss ?? 0);
    if (!saleDate || !Number.isFinite(realized) || realized >= 0) continue;
    const ageMs = now.getTime() - saleDate.getTime();
    if (ageMs < 0 || ageMs > soldLotRetentionDays * DAY_MS) continue;
    const end = new Date(saleDate.getTime() + washSaleRestrictionDays * DAY_MS);
    if (end.getTime() > now.getTime() && (!restrictedUntil || end.getTime() > restrictedUntil.getTime())) {
      restrictedUntil = end;
      restrictingLoss = realized;
    }
  }

  const canBuy = restrictedUntil == null;
  const daysRemaining =
    restrictedUntil == null ? 0 : Math.max(0, Math.ceil((restrictedUntil.getTime() - now.getTime()) / DAY_MS));
  let displayText = "✅ Can buy (no wash sale restriction)";
  if (!canBuy && restrictedUntil && restrictingLoss != null) {
    displayText = `🚫 Cannot buy until ${restrictedUntil.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    })} (Wash sale rule - loss of ${formatCurrency(Math.abs(restrictingLoss))})\nDays remaining: ${daysRemaining}`;
  } else if (!canBuy) {
    displayText = "🚫 Cannot buy (wash sale restriction active)";
  }

  return { canBuy, restrictedUntil, daysRemaining, restrictingLoss, displayText };
}

/** Any loss sale in the 30-day window, including retirement lots — used for BUY/ADD comments. */
export function getRecentLossSaleWindow(stock: IosStockInput, now = new Date()): WashSaleInfo {
  const washSaleRestrictionDays = 30;
  const soldLotRetentionDays = 90;
  let restrictedUntil: Date | null = null;
  let restrictingLoss: number | null = null;

  for (const sold of stock.soldLots ?? []) {
    const saleDate = parseDate(sold.saleDate);
    const realized = Number(sold.realizedGainLoss ?? 0);
    if (!saleDate || !Number.isFinite(realized) || realized >= 0) continue;
    const ageMs = now.getTime() - saleDate.getTime();
    if (ageMs < 0 || ageMs > soldLotRetentionDays * DAY_MS) continue;
    const end = new Date(saleDate.getTime() + washSaleRestrictionDays * DAY_MS);
    if (end.getTime() > now.getTime() && (!restrictedUntil || end.getTime() > restrictedUntil.getTime())) {
      restrictedUntil = end;
      restrictingLoss = realized;
    }
  }

  const canBuy = restrictedUntil == null;
  const daysRemaining =
    restrictedUntil == null ? 0 : Math.max(0, Math.ceil((restrictedUntil.getTime() - now.getTime()) / DAY_MS));
  return {
    canBuy,
    restrictedUntil,
    daysRemaining,
    restrictingLoss,
    displayText: canBuy ? "✅ Can buy (no wash sale restriction)" : "Wash sale window active",
  };
}

/**
 * 0-100 composite; ETFs return undefined (matches iOS metrics).
 * Leftover upside vs the analyst target is not scored; it remains a BUY/ADD gate.
 * With quality metrics: Analyst 25 + Market Cap 15 + Quality 60.
 * Quality legs: ROE 35, D/E 30, margin 20, PEG or PEGY 15 (renormalized if a leg is missing).
 * PEGY is used when payout is under 51%.
 * Fallback: Analyst 60 + Market Cap 40.
 */
export function computeRiskReturnScore(stock: IosStockInput): number | undefined {
  if (stock.isETF) return undefined;
  if (stock.moatScore != null && Number.isFinite(stock.moatScore)) {
    return Math.min(100, moatAwareScore(stock, Math.min(100, Math.max(0, stock.moatScore))));
  }

  let total = 0;
  const qualityComponents: Array<{ normalized: number; share: number }> = [];
  if (stock.returnOnEquity != null && Number.isFinite(stock.returnOnEquity)) {
    qualityComponents.push({ normalized: roeNormalized(stock.returnOnEquity), share: QUALITY_ROE_SHARE });
  }
  if (stock.debtToEquity != null && Number.isFinite(stock.debtToEquity) && stock.debtToEquity >= 0) {
    qualityComponents.push({ normalized: debtToEquityNormalized(stock.debtToEquity), share: QUALITY_DEBT_SHARE });
  }
  if (stock.profitMargin != null && Number.isFinite(stock.profitMargin)) {
    qualityComponents.push({ normalized: marginNormalized(stock.profitMargin), share: QUALITY_MARGIN_SHARE });
  }
  const peg = stock.peg ?? 0;
  if (peg > 0) {
    const valuation = valuationRatio(peg, stock.trailingPE, stock.dividendYield, stock.payoutRatio);
    qualityComponents.push({ normalized: pegNormalized(valuation.ratio), share: QUALITY_PEG_SHARE });
  }

  const hasQualityBucket = qualityComponents.length > 0;
  const analystWeight = hasQualityBucket ? 25 : 60;
  const marketCapWeight = hasQualityBucket ? 15 : 40;
  const qualityWeight = hasQualityBucket ? 60 : 0;

  const analystAvg = stock.analystAvg?.trim();
  if (analystAvg) {
    const avgRating = parseFloat(analystAvg);
    if (Number.isFinite(avgRating)) total += (avgRating / 5) * analystWeight;
  }

  const marketCap = stock.marketCap;
  if (marketCap != null && marketCap > 0) {
    if (marketCap >= 200_000_000_000) total += marketCapWeight;
    else if (marketCap >= 50_000_000_000) total += marketCapWeight * 0.75;
    else if (marketCap >= 10_000_000_000) total += marketCapWeight * 0.5;
    else if (marketCap >= 1_000_000_000) total += marketCapWeight * 0.25;
  }

  if (qualityWeight > 0 && qualityComponents.length > 0) {
    total += weightedQualityNormalized(qualityComponents) * qualityWeight;
  }

  return Math.min(100, total);
}

/** Moat-path weights (total 100). */
const MOAT_WEIGHT = 20;
const MOAT_ROE_WEIGHT = 15;
const MOAT_DEBT_WEIGHT = 10;
const MOAT_PEG_WEIGHT = 10;
const MOAT_UPSIDE_WEIGHT = 25;
const MOAT_ANALYST_WEIGHT = 15;
const MOAT_CAP_WEIGHT = 5;

function moatPathUpsidePercent(stock: IosStockInput): number | null {
  const price = stock.lastPrice ?? 0;
  const target = selectedAnalystTarget(stock).value;
  if (target == null || price <= 0) return null;
  return ((target - price) / price) * 100;
}

function upsidePoints(stock: IosStockInput, weight = MOAT_UPSIDE_WEIGHT): number {
  const upside = moatPathUpsidePercent(stock);
  if (upside == null) return 0;
  return Math.min(1, Math.max(0, upside / 40)) * weight;
}

function marketCapPoints(marketCap: number | null | undefined, weight: number): number {
  if (marketCap == null || marketCap <= 0) return 0;
  if (marketCap >= 200_000_000_000) return weight;
  if (marketCap >= 50_000_000_000) return weight * 0.75;
  if (marketCap >= 10_000_000_000) return weight * 0.5;
  if (marketCap >= 1_000_000_000) return weight * 0.25;
  return 0;
}

/** Moat 20, ROE 15, debt 10, PEG or PEGY 10, upside 25, analyst 15, market cap 5. */
function moatAwareScore(stock: IosStockInput, moat: number): number {
  let total = (moat / 100) * MOAT_WEIGHT;
  if (stock.returnOnEquity != null && Number.isFinite(stock.returnOnEquity)) {
    total += roeNormalized(stock.returnOnEquity) * MOAT_ROE_WEIGHT;
  }
  if (stock.debtToEquity != null && Number.isFinite(stock.debtToEquity) && stock.debtToEquity >= 0) {
    total += debtToEquityNormalized(stock.debtToEquity) * MOAT_DEBT_WEIGHT;
  }
  const peg = stock.peg ?? 0;
  if (peg > 0) {
    const valuation = valuationRatio(peg, stock.trailingPE, stock.dividendYield, stock.payoutRatio);
    total += pegNormalized(valuation.ratio) * MOAT_PEG_WEIGHT;
  }
  total += upsidePoints(stock);
  const analystAvg = stock.analystAvg?.trim();
  if (analystAvg) {
    const rating = Number.parseFloat(analystAvg);
    if (Number.isFinite(rating)) total += (rating / 5) * MOAT_ANALYST_WEIGHT;
  }
  total += marketCapPoints(stock.marketCap, MOAT_CAP_WEIGHT);
  return total;
}

export function ratingTextForScore(score: number): string {
  if (score >= 90) return "Excellent";
  if (score >= 80) return "Very Good";
  if (score >= 70) return "Good";
  if (score >= 60) return "Fair";
  if (score >= 50) return "Poor";
  if (score >= 0) return "Very Poor";
  return "Unknown";
}

export function sentimentLabelForScore(score: number): string {
  if (score >= 70) return "Bullish";
  if (score >= 55) return "Mildly Bullish";
  if (score >= 45) return "Neutral";
  if (score >= 30) return "Mildly Bearish";
  return "Bearish";
}

export function estimateReduceQty(
  currentPrice: number,
  costBasis: number,
  stockLimit: number,
  transactionLimit: number,
  unrealizedGain: number
): number {
  const moneyToFree = costBasis - stockLimit;
  if (
    moneyToFree > transactionLimit &&
    unrealizedGain > moneyToFree / 2
  ) {
    return Math.round(unrealizedGain / Math.max(currentPrice, 0.0001));
  }
  return 0;
}

function lotDateMs(lot: IosOpenLot): number {
  const date = parseDate(lot.purchaseDate);
  if (!date || isUnknownPurchaseDate(date)) return 0;
  return date.getTime();
}

function formatShareCount(qty: number): string {
  if (!Number.isFinite(qty)) return "0";
  if (Math.abs(qty - Math.round(qty)) < 1e-6) return String(Math.round(qty));
  return qty.toFixed(2);
}

function formatLotDate(lot: IosOpenLot): string {
  const date = parseDate(lot.purchaseDate);
  if (!date || isUnknownPurchaseDate(date)) return "missing date";
  return date.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
}

function generateReduceComment(stock: IosStockInput, reduceQty: number, taxAware = false): string {
  const currentPrice = stock.lastPrice ?? stock.averageCost;
  const openLots = (stock.openLots ?? []).filter((lot) => (lot.quantity ?? 0) > 1e-6);

  const retirementLots = openLots
    .filter((lot) => lot.isRetirementAccount === true)
    .sort((a, b) => lotDateMs(a) - lotDateMs(b));
  const taxableLots = openLots
    .filter((lot) => lot.isRetirementAccount !== true)
    .sort((a, b) => lotDateMs(a) - lotDateMs(b));

  let comment = `Consider diversifying. Reduce your holding size by selling some stocks - sell ${formatShareCount(reduceQty)} shares to reduce cost basis`;

  const lotsToSell: Array<{ lot: IosOpenLot; qtyFromLot: number; bucket: string }> = [];
  let remainingQty = reduceQty;

  const take = (lots: IosOpenLot[], bucket: string) => {
    for (const lot of lots) {
      if (remainingQty <= 1e-6) return;
      const qtyFromThisLot = Math.min(remainingQty, lot.quantity ?? 0);
      lotsToSell.push({ lot, qtyFromLot: qtyFromThisLot, bucket });
      remainingQty -= qtyFromThisLot;
    }
  };

  take(retirementLots, "retirement");
  if (remainingQty > 1e-6) {
    if (taxAware) {
      take(
        taxableLots.filter((lot) => typeof lot.costBasis === "number" && lot.costBasis > currentPrice),
        "taxableLoss"
      );
      take(
        taxableLots.filter(
          (lot) => !(typeof lot.costBasis === "number" && lot.costBasis > currentPrice) && isLongTermLot(lot)
        ),
        "taxableLongTerm"
      );
    } else {
      take(taxableLots, "taxable");
    }
  }

  const qtyIn = (bucket: string) =>
    lotsToSell.filter((item) => item.bucket === bucket).reduce((sum, item) => sum + item.qtyFromLot, 0);
  const firstIn = (bucket: string) => lotsToSell.find((item) => item.bucket === bucket)?.lot;

  const parts: string[] = [];
  const retirementQty = qtyIn("retirement");
  const taxableLossQty = qtyIn("taxableLoss");
  const taxableLongTermQty = qtyIn("taxableLongTerm");
  const taxableOtherQty = qtyIn("taxable");

  if (retirementQty > 1e-6) {
    const firstRetirement = firstIn("retirement");
    const dateNote = firstRetirement ? ` from ${formatLotDate(firstRetirement)}` : "";
    parts.push(`${formatShareCount(retirementQty)} retirement shares first (no tax)${dateNote}`);
  }
  if (taxableLossQty > 1e-6) {
    const firstLoss = firstIn("taxableLoss");
    const dateNote = firstLoss ? formatLotDate(firstLoss) : "missing date";
    const prefix = parts.length > 0 ? "then " : "";
    parts.push(`${prefix}${formatShareCount(taxableLossQty)} taxable loss shares from ${dateNote}`);
  }
  if (taxableLongTermQty > 1e-6) {
    const firstLongTerm = firstIn("taxableLongTerm");
    const dateNote = firstLongTerm ? formatLotDate(firstLongTerm) : "missing date";
    const prefix = parts.length > 0 ? "then " : "";
    parts.push(`${prefix}${formatShareCount(taxableLongTermQty)} oldest long-term taxable shares from ${dateNote}`);
  }
  if (taxableOtherQty > 1e-6) {
    const firstTaxable = firstIn("taxable");
    const dateNote = firstTaxable ? formatLotDate(firstTaxable) : "missing date";
    const prefix = parts.length > 0 ? "then " : "";
    parts.push(`${prefix}${formatShareCount(taxableOtherQty)} oldest taxable shares from ${dateNote}`);
  }
  if (parts.length > 0) {
    comment += `. Target lots: ${parts.join(", ")}`;
  }

  const durationLot =
    lotsToSell.find((item) => item.lot.isRetirementAccount !== true)?.lot ?? lotsToSell[0]?.lot;
  const durationDate = durationLot ? parseDate(durationLot.purchaseDate) : null;
  if (durationDate && !isUnknownPurchaseDate(durationDate)) {
    const isLongTerm = Date.now() - durationDate.getTime() > 365 * DAY_MS;
    comment = `${isLongTerm ? "Long-Term Holding" : "Short-Term Holding"}: ${comment}`;
  }

  return comment;
}

function generateSellComment(stock: IosStockInput, targetPrice: number): string {
  let comment = `Price above target sell price ${formatCurrency(targetPrice)}`;
  const oldest = getOldestOpenLotDate(stock);
  if (oldest && !isUnknownPurchaseDate(oldest)) {
    const isLongTerm = Date.now() - oldest.getTime() > 365 * DAY_MS;
    comment = `${isLongTerm ? "Long-Term Holding" : "Short-Term Holding"}: ${comment}`;
  }
  return comment;
}

/**
 * Mirrors `filterStocksByRiskAppetite(..., includeScoreThreshold: false)` for a single stock.
 */
export function stockPassesRiskAppetiteOnly(
  stock: IosStockInput,
  risk: "Low" | "Medium" | "High",
  upsidePercent?: number | null,
  includeScoreThreshold = false
): boolean {
  const marketCap = stock.marketCap ?? 0;
  const analystRating = parseFloat(stock.analystAvg ?? "0") || 0;
  const score = stock.score ?? 0;
  const lowCap = 50_000_000_000;
  const mediumCap = 10_000_000_000;
  const up = upsidePercent ?? 0;
  const scoreOk = (minimum: number) => !includeScoreThreshold || score === 0 || score >= minimum;

  switch (risk) {
    case "Low":
      return marketCap >= lowCap && analystRating >= 4.5;
    case "Medium": {
      const meetsLow = marketCap >= lowCap && analystRating >= 4.5;
      const meetsMedium = marketCap >= mediumCap && analystRating >= 4 && scoreOk(50);
      return meetsLow || meetsMedium;
    }
    case "High": {
      const meetsLow = marketCap >= lowCap && analystRating >= 4.5;
      const meetsMedium = marketCap >= mediumCap && analystRating >= 4 && scoreOk(50);
      const hasHighUpside = up > 25;
      const smallerCapOk = marketCap >= 10_000_000_000 && analystRating >= 3.5;
      const meetsHigh = (hasHighUpside || smallerCapOk) && scoreOk(40);
      return meetsLow || meetsMedium || meetsHigh;
    }
    default:
      return true;
  }
}

export function stockPassesRiskFilter(
  stock: IosStockInput,
  risk: "Low" | "Medium" | "High",
  enableRiskFilter: boolean,
  upsidePercent?: number | null
): boolean {
  if (!enableRiskFilter) return true;
  const isHolding = stock.quantity > 0;
  const isETF = stock.isETF === true;
  if (isHolding || isETF) return true;
  return stockPassesRiskAppetiteOnly(stock, risk, upsidePercent);
}

export function recommendedWatchlistSize(portfolioSize: number): number {
  const clamped = Math.max(10000, Math.min(1000000, portfolioSize));
  const stocks = 7 + ((clamped - 10000) / 990000) * 68;
  return Math.max(7, Math.min(75, Math.round(stocks)));
}

export const UNKNOWN_TICKER_SECTOR = "Unknown";

export function normalizedTickerSector(sector?: string | null): string {
  const trimmed = (sector ?? "").trim();
  return trimmed || UNKNOWN_TICKER_SECTOR;
}

/** Sector-focused ETFs have a real Yahoo/GICS label. Broad or unknown ETFs do not count toward caps. */
export function focusedTickerSector(sector?: string | null): string | null {
  const trimmed = (sector ?? "").trim();
  if (!trimmed || trimmed.toLowerCase() === UNKNOWN_TICKER_SECTOR.toLowerCase()) return null;
  return trimmed;
}

export function maxNamesPerSectorForShortlist(stockSlots: number): number {
  return Math.max(1, Math.ceil(Math.max(0, stockSlots) * 0.25));
}

/** Greedy 25% per-sector cap. Force-included names always stay first and count toward the cap. */
export function diversifyRankedWatchlistBySector<T extends { sector?: string | null }>(
  forceIncluded: T[],
  ranked: T[],
  stockSlots: number,
  enabled: boolean,
  seedCounts?: Record<string, number>
): T[] {
  if (!enabled || stockSlots <= 0) return [...forceIncluded, ...ranked];
  const maxPerSector = maxNamesPerSectorForShortlist(stockSlots);
  const counts = new Map<string, number>();
  for (const [sector, count] of Object.entries(seedCounts ?? {})) {
    if (count > 0) counts.set(sector, count);
  }
  const accepted: T[] = [];
  const deferred: T[] = [];
  for (const stock of forceIncluded) {
    accepted.push(stock);
    const key = normalizedTickerSector(stock.sector);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const stock of ranked) {
    const key = normalizedTickerSector(stock.sector);
    const used = counts.get(key) ?? 0;
    if (used < maxPerSector) {
      accepted.push(stock);
      counts.set(key, used + 1);
    } else {
      deferred.push(stock);
    }
  }
  return [...accepted, ...deferred];
}

export function shortlistNonETFSectorCounts(
  stocks: Array<{ symbol: string; sector?: string | null; isETF?: boolean }>,
  preferred: Set<string>
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const stock of stocks) {
    if (!preferred.has(stock.symbol)) continue;
    if (stock.isETF === true) {
      const focused = focusedTickerSector(stock.sector);
      if (!focused) continue;
      counts[focused] = (counts[focused] ?? 0) + 1;
      continue;
    }
    const key = normalizedTickerSector(stock.sector);
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

export function sectorFocusedEtfCounts(
  stocks: Array<{ sector?: string | null; isETF?: boolean; excludeFromShortlist?: boolean; symbol?: string }>
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const stock of stocks) {
    if (stock.isETF !== true || stock.excludeFromShortlist === true) continue;
    if (stock.symbol === "$CASH") continue;
    const focused = focusedTickerSector(stock.sector);
    if (!focused) continue;
    counts[focused] = (counts[focused] ?? 0) + 1;
  }
  return counts;
}

/** Open-sector names first so the underfilled picker prefers names that can still take a diversified slot. */
export function prioritizeStockPickerByOpenSectors<T>(
  candidates: T[],
  sectorOf: (candidate: T) => string | null | undefined,
  currentCounts: Record<string, number>,
  stockSlots: number,
  enabled: boolean
): T[] {
  if (!enabled || stockSlots <= 0 || candidates.length === 0) return candidates;
  const maxPerSector = maxNamesPerSectorForShortlist(stockSlots);
  const open: T[] = [];
  const full: T[] = [];
  for (const candidate of candidates) {
    const key = normalizedTickerSector(sectorOf(candidate));
    if ((currentCounts[key] ?? 0) < maxPerSector) open.push(candidate);
    else full.push(candidate);
  }
  return [...open, ...full];
}

/** Sector mix line for Watchlist. Caller should pass only in-scope symbols (active heart/filter set). */
export function shortlistSectorMixLine(
  stocks: Array<{ symbol: string; sector?: string | null; isETF?: boolean }>,
  preferred: Set<string>
): string {
  const counts = shortlistNonETFSectorCounts(stocks, preferred);
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
  if (total <= 0) return "";
  const ranked = Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const top = ranked.slice(0, 4);
  const restCount = ranked.slice(4).reduce((sum, [, count]) => sum + count, 0);
  const parts = top.map(([name, count]) => `${name} ${Math.round((count / total) * 100)}%`);
  if (restCount > 0) parts.push(`Other ${Math.round((restCount / total) * 100)}%`);
  return parts.join(" · ");
}

export type AddGateContext = {
  enableRiskFilter: boolean;
  limitWatchlistSize: boolean;
  diversifyShortlistBySector?: boolean;
  guideEtfShareByRisk?: boolean;
  etfShareMinPctLow?: number;
  etfShareMaxPctLow?: number;
  etfShareMinPctMedium?: number;
  etfShareMaxPctMedium?: number;
  etfShareMinPctHigh?: number;
  etfShareMaxPctHigh?: number;
  riskAppetite: "Low" | "Medium" | "High";
  portfolioSize: number;
  cashBalance?: number;
  cashSharePct?: number;
  useMarketRegimeCashTilt?: boolean;
  marketOutlookPrefersCash?: boolean;
  marketOutlookCashTargetPct?: number;
  marketOutlookLabel?: string;
  allStocks: IosStockInput[];
};

export type ShortlistCapacityAlertLevel = "none" | "info" | "warning" | "critical";

export type ShortlistCapacityDiagnostics = {
  idealWatchlistSize: number;
  etfPenaltyMultiplier: number;
  effectiveETFCount: number;
  etfPenaltySlots: number;
  etfMinTargetRatio: number;
  etfMaxTargetRatio: number;
  etfsNeededForMinimum: number;
  targetStockSlots: number;
  qualifiedNonETFSlots: number;
  stockSlotShortfall: number;
  shortlistFillRate: number;
  etfPressureRatio: number;
  isBelowETFMinimumRange: boolean;
  isAboveETFMaximumRange: boolean;
  alertLevel: ShortlistCapacityAlertLevel;
  isUnderfilled: boolean;
};

export type ShortlistCapacityAlertCopy = {
  title: string;
  body: string;
  recommendation: string | null;
  showPickStocks: boolean;
  showPickEtfs: boolean;
};

/** Watchlist capacity card: one body line, qualify rules in parentheses, no repeated "qualified stocks". */
export function shortlistCapacityAlertCopy(
  diagnostics: ShortlistCapacityDiagnostics,
  options: { enableRiskFilter: boolean; riskAppetite: "Low" | "Medium" | "High" }
): ShortlistCapacityAlertCopy {
  const criteria = options.enableRiskFilter
    ? `score > 50, ${options.riskAppetite} risk`
    : "score > 50";
  const etfMaxPct = Math.round(diagnostics.etfMaxTargetRatio * 100);
  const etfMinPct = Math.round(diagnostics.etfMinTargetRatio * 100);
  const etfsToRemove = etfsToRemoveToMeetCap(diagnostics);
  const removeEtfNoun = etfsToRemove === 1 ? "ETF" : "ETFs";
  const overEtfCap =
    !diagnostics.isBelowETFMinimumRange &&
    (diagnostics.alertLevel === "warning" ||
      diagnostics.alertLevel === "critical" ||
      diagnostics.isAboveETFMaximumRange);

  let title: string;
  if (diagnostics.isBelowETFMinimumRange) {
    title = diagnostics.effectiveETFCount > 0 ? "ETF limits cover the min share" : "ETF share is below the min";
  }
  else if (diagnostics.alertLevel === "critical") title = "ETFs fill the shortlist";
  else if (diagnostics.alertLevel === "warning" || diagnostics.isAboveETFMaximumRange) {
    title = "ETF share is above the cap";
  } else if (diagnostics.isUnderfilled) title = "Need more qualifying stocks";
  else title = "Shortlist capacity";

  let body: string;
  if (diagnostics.isBelowETFMinimumRange) {
    body =
      diagnostics.effectiveETFCount > 0
        ? `${diagnostics.effectiveETFCount} ETF${diagnostics.effectiveETFCount === 1 ? "" : "s"} cover the ${etfMinPct}% min by raising stock and trade limits on those ETFs. More ETF names are not required.`
        : `No ETFs yet for the ${etfMinPct}% min. Add at least 1 ETF. After that, limits scale instead of asking for more names.`;
  } else if (diagnostics.effectiveETFCount > 0 && diagnostics.targetStockSlots <= 0) {
    body = `${diagnostics.effectiveETFCount} ETFs leave 0 stock slots.`;
  } else if (diagnostics.isUnderfilled) {
    body = `${diagnostics.effectiveETFCount} ETFs · ${diagnostics.qualifiedNonETFSlots}/${diagnostics.targetStockSlots} stock slots filled. Add ${diagnostics.stockSlotShortfall} more (${criteria}).`;
  } else {
    body = `${diagnostics.effectiveETFCount} ETFs · ${diagnostics.qualifiedNonETFSlots}/${diagnostics.targetStockSlots} stock slots filled.`;
  }

  let recommendation: string | null = null;
  if (diagnostics.isBelowETFMinimumRange) {
    recommendation =
      diagnostics.effectiveETFCount === 0
        ? "Add at least 1 ETF. Existing ETFs then take a larger stock and trade limit instead of requiring more names."
        : null;
  } else if (diagnostics.isUnderfilled && overEtfCap) {
    recommendation = `Or remove ${etfsToRemove} ${removeEtfNoun} (keep ETF slots under ${etfMaxPct}%).`;
  } else if (overEtfCap) {
    recommendation = `Remove ${etfsToRemove} ${removeEtfNoun} to keep ETF slots under ${etfMaxPct}%.`;
  }

  return {
    title,
    body,
    recommendation,
    showPickStocks: diagnostics.isUnderfilled && !diagnostics.isBelowETFMinimumRange,
    showPickEtfs: diagnostics.isBelowETFMinimumRange && diagnostics.effectiveETFCount === 0,
  };
}

/**
 * Symbols in the automatic shortlist (green tickers) on Portfolio and Watchlist.
 * All eligible ETFs are included and consume top-N slots. Holdings outside this set use blue.
 */
export function preferredSymbolsForShortlistIndicator(
  stocks: IosStockInput[],
  options: {
    limitWatchlistSize: boolean;
    enableRiskFilter?: boolean;
    riskAppetite?: "Low" | "Medium" | "High";
    portfolioSize: number;
    diversifyShortlistBySector?: boolean;
    guideEtfShareByRisk?: boolean;
    etfShareMinPctLow?: number;
    etfShareMaxPctLow?: number;
    etfShareMinPctMedium?: number;
    etfShareMaxPctMedium?: number;
    etfShareMinPctHigh?: number;
    etfShareMaxPctHigh?: number;
  }
): Set<string> {
  const eligible = stocks.filter(
    (stock) => stock.symbol !== "$CASH" && stock.excludeFromShortlist !== true && stock.syncSkip !== true
  );
  if (!options.limitWatchlistSize) {
    return new Set(eligible.map((stock) => stock.symbol));
  }
  const etfSymbols = eligible
    .filter((stock) => stock.isETF === true)
    .map((stock) => stock.symbol);
  const forced = eligible
    .filter((stock) => stock.isETF !== true && stock.syncSkip !== true && stock.includeInShortlist === true)
    .sort((a, b) => a.symbol.localeCompare(b.symbol));
  const forcedSymbols = forced.map((stock) => stock.symbol);
  const rankedSlots = Math.max(
    rankedStockSlotsForTopN(eligible, options.portfolioSize, options) - forcedSymbols.length,
    0
  );
  const topStockSymbols = rankedTopWatchlistCandidates(eligible, {
    enableRiskFilter: options.enableRiskFilter,
    riskAppetite: options.riskAppetite,
    portfolioSize: options.portfolioSize,
    diversifyBySector: options.diversifyShortlistBySector !== false,
    guideEtfShareByRisk: options.guideEtfShareByRisk,
    etfShareMinPctLow: options.etfShareMinPctLow,
    etfShareMaxPctLow: options.etfShareMaxPctLow,
    etfShareMinPctMedium: options.etfShareMinPctMedium,
    etfShareMaxPctMedium: options.etfShareMaxPctMedium,
    etfShareMinPctHigh: options.etfShareMinPctHigh,
    etfShareMaxPctHigh: options.etfShareMaxPctHigh,
  })
    .filter((stock) => !forcedSymbols.includes(stock.symbol))
    .slice(0, rankedSlots)
    .map((stock) => stock.symbol);
  return new Set([...etfSymbols, ...forcedSymbols, ...topStockSymbols]);
}

/**
 * Names iOS `getStocksForSimulation` would backtest.
 * With the size limit on: ETFs plus the top-N names that pass risk and score.
 * Holdings outside those gates are left out. With the limit off: ETFs plus names
 * that pass the risk appetite gate.
 */
export function symbolsForSimulation(
  stocks: IosStockInput[],
  settings: {
    limitWatchlistSize: boolean;
    enableRiskFilter: boolean;
    riskAppetite: "Low" | "Medium" | "High";
    portfolioSize: number;
    diversifyShortlistBySector?: boolean;
    guideEtfShareByRisk?: boolean;
    etfShareMinPctLow?: number;
    etfShareMaxPctLow?: number;
    etfShareMinPctMedium?: number;
    etfShareMaxPctMedium?: number;
    etfShareMinPctHigh?: number;
    etfShareMaxPctHigh?: number;
  }
): Set<string> {
  const eligible = stocks.filter((stock) => stock.symbol !== "$CASH" && stock.excludeFromShortlist !== true);
  if (settings.limitWatchlistSize) {
    return preferredSymbolsForShortlistIndicator(eligible, {
      limitWatchlistSize: true,
      enableRiskFilter: settings.enableRiskFilter,
      riskAppetite: settings.riskAppetite,
      portfolioSize: settings.portfolioSize,
      diversifyShortlistBySector: settings.diversifyShortlistBySector,
      guideEtfShareByRisk: settings.guideEtfShareByRisk,
      etfShareMinPctLow: settings.etfShareMinPctLow,
      etfShareMaxPctLow: settings.etfShareMaxPctLow,
      etfShareMinPctMedium: settings.etfShareMinPctMedium,
      etfShareMaxPctMedium: settings.etfShareMaxPctMedium,
      etfShareMinPctHigh: settings.etfShareMinPctHigh,
      etfShareMaxPctHigh: settings.etfShareMaxPctHigh,
    });
  }
  return new Set(
    eligible
      .filter((stock) => {
        if (!settings.enableRiskFilter || stock.isETF === true) return true;
        return stockPassesRiskAppetiteOnly(stock, settings.riskAppetite, upsidePct(stock), false);
      })
      .map((stock) => stock.symbol)
  );
}

/** Ticker color: green when auto-shortlisted, blue when pinned or when an auto-shortlisted name was manually excluded, normal text otherwise. */
export function symbolShortlistTextClass(
  stock: { symbol: string; quantity: number; includeInShortlist?: boolean; excludeFromShortlist?: boolean },
  preferred: Set<string>,
  options: { limitWatchlistSize: boolean; mode: "portfolio" | "watchlist"; autoShortlisted?: Set<string> }
): string {
  const neutral = "font-bold text-foreground dark:text-white";
  const green = "font-bold text-emerald-700 dark:text-emerald-400";
  const blue = "font-bold text-blue-700 dark:text-blue-400";
  if (stock.includeInShortlist === true) return blue;
  if (stock.excludeFromShortlist === true && options.autoShortlisted?.has(stock.symbol) === true) {
    return blue;
  }
  return preferred.has(stock.symbol) ? green : neutral;
}

/** Non-ETF names that compete for top-N. Risk Low/Medium/High is applied first when enabled. Rank N of N is included. */
export function rankedTopWatchlistCandidates(
  stocks: IosStockInput[],
  options?: {
    enableRiskFilter?: boolean;
    riskAppetite?: "Low" | "Medium" | "High";
    includeLowScores?: boolean;
    portfolioSize?: number;
    diversifyBySector?: boolean;
    guideEtfShareByRisk?: boolean;
    etfShareMinPctLow?: number;
    etfShareMaxPctLow?: number;
    etfShareMinPctMedium?: number;
    etfShareMaxPctMedium?: number;
    etfShareMinPctHigh?: number;
    etfShareMaxPctHigh?: number;
  }
): IosStockInput[] {
  const forceIncluded = stocks
    .filter(
      (stock) =>
        stock.isETF !== true &&
        stock.excludeFromShortlist !== true &&
        stock.syncSkip !== true &&
        stock.includeInShortlist === true
    )
    .sort((a, b) => a.symbol.localeCompare(b.symbol));
  const forceIncludedSymbols = new Set(forceIncluded.map((stock) => stock.symbol));

  const ranked = stocks
    .filter((stock) => stock.isETF !== true && stock.excludeFromShortlist !== true && stock.syncSkip !== true)
    .filter((stock) => !forceIncludedSymbols.has(stock.symbol))
    .filter((stock) => {
      if (!options?.enableRiskFilter) return true;
      return stockPassesRiskAppetiteOnly(stock, options.riskAppetite ?? "Medium", upsidePct(stock));
    })
    .filter((stock) => (options?.includeLowScores ? true : (stock.score ?? 0) > 50))
    .sort((a, b) => {
      const cmp = (b.score ?? 0) - (a.score ?? 0);
      return cmp === 0 ? a.symbol.localeCompare(b.symbol) : cmp;
    });

  const stockSlots =
    options?.portfolioSize != null ? rankedStockSlotsForTopN(stocks, options.portfolioSize, options) : 0;
  return diversifyRankedWatchlistBySector(
    forceIncluded,
    ranked,
    stockSlots,
    options?.diversifyBySector !== false,
    sectorFocusedEtfCounts(stocks)
  );
}

export function snapshotSectorDisplay(stock: { sector?: string | null; isETF?: boolean }): string {
  const raw = (stock.sector ?? "").trim();
  if (!raw) return "—";
  if (raw.toLowerCase() === UNKNOWN_TICKER_SECTOR.toLowerCase()) {
    return stock.isETF === true ? "Not sector-focused" : "—";
  }
  return raw;
}

/** True when this name would take a stock slot on score alone but is deferred by the 25% sector cap. */
export function isDeferredBySectorCap(
  stocks: IosStockInput[],
  symbol: string,
  options: {
    enableRiskFilter?: boolean;
    riskAppetite?: "Low" | "Medium" | "High";
    portfolioSize: number;
    diversifyBySector?: boolean;
    limitWatchlistSize?: boolean;
    guideEtfShareByRisk?: boolean;
    etfShareMinPctLow?: number;
    etfShareMaxPctLow?: number;
    etfShareMinPctMedium?: number;
    etfShareMaxPctMedium?: number;
    etfShareMinPctHigh?: number;
    etfShareMaxPctHigh?: number;
  }
): boolean {
  if (options.limitWatchlistSize === false || options.diversifyBySector === false) return false;
  const target = stocks.find((stock) => stock.symbol === symbol);
  if (!target || target.isETF === true || target.includeInShortlist === true) return false;
  const slots = rankedStockSlotsForTopN(stocks, options.portfolioSize, options);
  if (slots <= 0) return false;
  const rankOptions = {
    enableRiskFilter: options.enableRiskFilter,
    riskAppetite: options.riskAppetite,
    portfolioSize: options.portfolioSize,
  };
  const diversified = new Set(
    rankedTopWatchlistCandidates(stocks, { ...rankOptions, diversifyBySector: true })
      .slice(0, slots)
      .map((stock) => stock.symbol)
  );
  if (diversified.has(symbol)) return false;
  const scoreOnly = new Set(
    rankedTopWatchlistCandidates(stocks, { ...rankOptions, diversifyBySector: false })
      .slice(0, slots)
      .map((stock) => stock.symbol)
  );
  return scoreOnly.has(symbol);
}

/** Sector name, 25% cap, and whether this stock is inside that cap in score order. Does not change shortlist membership. */
export function topSectorStockStatus(
  stocks: IosStockInput[],
  symbol: string,
  options: {
    enableRiskFilter?: boolean;
    riskAppetite?: "Low" | "Medium" | "High";
    portfolioSize: number;
    guideEtfShareByRisk?: boolean;
    etfShareMinPctLow?: number;
    etfShareMaxPctLow?: number;
    etfShareMinPctMedium?: number;
    etfShareMaxPctMedium?: number;
    etfShareMinPctHigh?: number;
    etfShareMaxPctHigh?: number;
  }
): { sector: string; cap: number; inTop: boolean } {
  const target = stocks.find((stock) => stock.symbol === symbol);
  const sector = snapshotSectorDisplay(target ?? { sector: null });
  const cap = maxNamesPerSectorForShortlist(rankedStockSlotsForTopN(stocks, options.portfolioSize, options));
  if (!target || target.isETF === true) return { sector, cap, inTop: false };
  const ordered = rankedTopWatchlistCandidates(stocks, {
    ...options,
    diversifyBySector: false,
  });
  const counts = new Map<string, number>(Object.entries(sectorFocusedEtfCounts(stocks)));
  const key = normalizedTickerSector(target.sector);
  for (const candidate of ordered) {
    const candidateKey = normalizedTickerSector(candidate.sector);
    if (candidate.symbol === symbol) {
      return { sector, cap, inTop: (counts.get(key) ?? 0) < cap };
    }
    counts.set(candidateKey, (counts.get(candidateKey) ?? 0) + 1);
  }
  return { sector, cap, inTop: false };
}

export function rankInTopWatchlist(
  stocks: IosStockInput[],
  symbol: string,
  options?: {
    enableRiskFilter?: boolean;
    riskAppetite?: "Low" | "Medium" | "High";
    portfolioSize?: number;
    diversifyShortlistBySector?: boolean;
  }
): number | null {
  const ranked = rankedTopWatchlistCandidates(stocks, {
    enableRiskFilter: options?.enableRiskFilter,
    riskAppetite: options?.riskAppetite,
    portfolioSize: options?.portfolioSize,
    diversifyBySector: options?.diversifyShortlistBySector !== false,
  });
  const index = ranked.findIndex((stock) => stock.symbol === symbol);
  return index >= 0 ? index + 1 : null;
}

/** Universal ceiling on ETF slot share of the ideal watchlist (each ETF costs 3 slots, scaled when names are few). */
export const ETF_SHARE_HARD_CAP_RATIO = 0.6;
export const ETF_SLOT_BASE_MULTIPLIER = 3;
export const ETF_SHARE_HARD_CAP_PCT = 60;
export const ETF_SHARE_LOW_RISK_CEILING_PCT = 100;

export function etfShareCeilingPct(risk: "Low" | "Medium" | "High"): number {
  return risk === "Low" ? ETF_SHARE_LOW_RISK_CEILING_PCT : ETF_SHARE_HARD_CAP_PCT;
}

export const ETF_SHARE_BAND_POINTS = 10;

export const ETF_SHARE_TARGET_DEFAULTS = {
  Low: 62,
  Medium: 38,
  High: 12,
} as const;

export function etfShareBand(target: number): { min: number; max: number } {
  const center = Math.round(Math.min(100, Math.max(0, target)));
  return {
    min: Math.max(0, center - ETF_SHARE_BAND_POINTS),
    max: Math.min(100, center + ETF_SHARE_BAND_POINTS),
  };
}

export const ETF_SHARE_GUIDANCE_DEFAULTS = {
  Low: etfShareBand(ETF_SHARE_TARGET_DEFAULTS.Low),
  Medium: etfShareBand(ETF_SHARE_TARGET_DEFAULTS.Medium),
  High: etfShareBand(ETF_SHARE_TARGET_DEFAULTS.High),
} as const;

export type EtfShareGuidancePercents = {
  etfShareMinPct?: number;
  etfShareMinPctLow?: number;
  etfShareMaxPctLow?: number;
  etfShareMinPctMedium?: number;
  etfShareMaxPctMedium?: number;
  etfShareMinPctHigh?: number;
  etfShareMaxPctHigh?: number;
};

export function clampEtfShareMinPct(
  minPct: number,
  risk: "Low" | "Medium" | "High" = "Medium"
): number {
  const ceiling = etfShareCeilingPct(risk);
  return Math.round(Math.min(ceiling, Math.max(0, minPct)));
}

export function clampEtfShareGuidancePercents(
  minPct: number,
  _maxPct: number,
  risk: "Low" | "Medium" | "High" = "Medium"
): { min: number; max: number } {
  return { min: clampEtfShareMinPct(minPct, risk), max: etfShareCeilingPct(risk) };
}

export function etfShareRangeForRisk(
  risk: "Low" | "Medium" | "High",
  settings?: EtfShareGuidancePercents
): { min: number; max: number } {
  const defaults = ETF_SHARE_GUIDANCE_DEFAULTS[risk];
  const rawMin =
    risk === "Low"
      ? settings?.etfShareMinPctLow
      : risk === "High"
        ? settings?.etfShareMinPctHigh
        : settings?.etfShareMinPctMedium ?? settings?.etfShareMinPct;
  const rawMax =
    risk === "Low"
      ? settings?.etfShareMaxPctLow
      : risk === "High"
        ? settings?.etfShareMaxPctHigh
        : settings?.etfShareMaxPctMedium;
  const min = Math.round(Math.min(100, Math.max(0, rawMin ?? defaults.min)));
  const max = Math.round(Math.min(100, Math.max(min, rawMax ?? defaults.max)));
  return { min, max };
}

export function desiredEtfSharePercent(
  risk: "Low" | "Medium" | "High",
  settings?: EtfShareGuidancePercents
): number {
  const range = etfShareRangeForRisk(risk, settings);
  return Math.round((range.min + range.max) / 2);
}

export type EtfShareBandFields = {
  etfShareMinPctLow: number;
  etfShareMaxPctLow: number;
  etfShareMinPctMedium: number;
  etfShareMaxPctMedium: number;
  etfShareMinPctHigh: number;
  etfShareMaxPctHigh: number;
};

/** Write one ETF band onto every risk so readers for a new risk still see the last set percent. */
export function etfShareBandsForAllRisks(band: { min: number; max: number }): EtfShareBandFields {
  return {
    etfShareMinPctLow: band.min,
    etfShareMaxPctLow: band.max,
    etfShareMinPctMedium: band.min,
    etfShareMaxPctMedium: band.max,
    etfShareMinPctHigh: band.min,
    etfShareMaxPctHigh: band.max,
  };
}

export function etfShareBandsMatchFirstRunDefaults(settings: Partial<EtfShareBandFields>): boolean {
  const low = ETF_SHARE_GUIDANCE_DEFAULTS.Low;
  const medium = ETF_SHARE_GUIDANCE_DEFAULTS.Medium;
  const high = ETF_SHARE_GUIDANCE_DEFAULTS.High;
  return (
    (settings.etfShareMinPctLow ?? low.min) === low.min &&
    (settings.etfShareMaxPctLow ?? low.max) === low.max &&
    (settings.etfShareMinPctMedium ?? medium.min) === medium.min &&
    (settings.etfShareMaxPctMedium ?? medium.max) === medium.max &&
    (settings.etfShareMinPctHigh ?? high.min) === high.min &&
    (settings.etfShareMaxPctHigh ?? high.max) === high.max
  );
}

export function etfSharePercentWasSet(
  flag: boolean | undefined,
  settings: Partial<EtfShareBandFields>
): boolean {
  if (typeof flag === "boolean") return flag;
  return !etfShareBandsMatchFirstRunDefaults(settings);
}

/** Current-risk min for cloud `etfShareMinPct`. Medium is only the fallback when risk is missing. */
export function etfShareMinPctForRisk(
  risk: "Low" | "Medium" | "High" | undefined,
  settings: Partial<EtfShareBandFields>
): number {
  return etfShareRangeForRisk(risk ?? "Medium", settings).min;
}

export function reservedEtfSlots(idealWatchlistSize: number, etfCount: number, sharePercent: number): number {
  if (etfCount <= 0 || idealWatchlistSize <= 0 || sharePercent <= 0) return 0;
  const slots = Math.round((sharePercent / 100) * idealWatchlistSize);
  return Math.min(idealWatchlistSize, Math.max(0, slots));
}

export function etfSlotCapRatioForRisk(
  risk: "Low" | "Medium" | "High",
  settings?: EtfShareGuidancePercents & { guideEtfShareByRisk?: boolean }
): number {
  if (settings?.guideEtfShareByRisk === false) return ETF_SHARE_HARD_CAP_RATIO;
  return etfShareRangeForRisk(risk, settings).max / 100;
}

export function etfCrowdingCapRatio(
  risk: "Low" | "Medium" | "High",
  settings?: EtfShareGuidancePercents & { guideEtfShareByRisk?: boolean }
): number {
  return etfSlotCapRatioForRisk(risk, settings);
}

export function etfsNeededForMinimumShare(
  idealWatchlistSize: number,
  minRatio: number,
  baseMultiplier = ETF_SLOT_BASE_MULTIPLIER
): number {
  if (idealWatchlistSize <= 0 || minRatio <= 0) return 0;
  return Math.ceil((minRatio * idealWatchlistSize) / Math.max(1, baseMultiplier));
}

export function etfConcentrationFactor(args: {
  etfCount: number;
  idealWatchlistSize: number;
  minRatio: number;
  maxRatio: number;
  guideByRisk: boolean;
  baseMultiplier?: number;
}): number {
  const base = Math.max(1, args.baseMultiplier ?? ETF_SLOT_BASE_MULTIPLIER);
  if (!args.guideByRisk || args.etfCount <= 0 || args.idealWatchlistSize <= 0 || args.minRatio <= 0) return 1;
  const needed = etfsNeededForMinimumShare(args.idealWatchlistSize, args.minRatio, base);
  if (needed <= args.etfCount) return 1;
  const raw = needed / args.etfCount;
  const baseSlots = args.etfCount * base;
  const maxSlots = Math.max(0, args.maxRatio) * args.idealWatchlistSize;
  const maxFactor = baseSlots > 0 && maxSlots > 0 ? maxSlots / baseSlots : raw;
  return Math.min(raw, Math.max(1, maxFactor));
}

export function concentratedEtfSlotMultiplier(
  factor: number,
  baseMultiplier = ETF_SLOT_BASE_MULTIPLIER
): number {
  return Math.max(baseMultiplier, Math.ceil(baseMultiplier * Math.max(1, factor)));
}

export function etfConcentrationFactorFromGuidance(
  etfCount: number,
  portfolioSize: number,
  guidance?: EtfShareGuidancePercents & {
    riskAppetite?: "Low" | "Medium" | "High";
    guideEtfShareByRisk?: boolean;
  }
): number {
  const risk = guidance?.riskAppetite ?? "Medium";
  const range = etfShareRangeForRisk(risk, guidance);
  return etfConcentrationFactor({
    etfCount,
    idealWatchlistSize: recommendedWatchlistSize(portfolioSize),
    minRatio: range.min / 100,
    maxRatio: etfSlotCapRatioForRisk(risk, guidance),
    guideByRisk: guidance?.guideEtfShareByRisk !== false,
  });
}

/** ETFs to drop so unscaled 3x slot share is at or under the built-in ceiling. */
export function etfsToRemoveToMeetCap(diagnostics: ShortlistCapacityDiagnostics): number {
  const multiplier = ETF_SLOT_BASE_MULTIPLIER;
  const ideal = Math.max(0, diagnostics.idealWatchlistSize);
  if (ideal <= 0) return Math.max(0, diagnostics.effectiveETFCount);
  const maxAllowedSlots = Math.floor(diagnostics.etfMaxTargetRatio * ideal + 1e-9);
  const baseSlots = diagnostics.effectiveETFCount * multiplier;
  const excessSlots = Math.max(0, baseSlots - maxAllowedSlots);
  const count = Math.ceil(excessSlots / multiplier);
  if (baseSlots > maxAllowedSlots) {
    return Math.min(diagnostics.effectiveETFCount, Math.max(1, count));
  }
  return Math.min(diagnostics.effectiveETFCount, count);
}

export function cappedEtfPenaltySlots(
  rawPenaltySlots: number,
  idealWatchlistSize: number,
  maxShareRatio = ETF_SHARE_HARD_CAP_RATIO
): number {
  const ratio = Math.min(1, Math.max(0, maxShareRatio));
  const cap = Math.max(0, Math.floor(Math.max(0, idealWatchlistSize) * ratio));
  return Math.min(Math.max(0, rawPenaltySlots), cap);
}

export function rankedStockSlotsForTopN(
  stocks: IosStockInput[],
  portfolioSize: number,
  guidance?: EtfShareGuidancePercents & {
    riskAppetite?: "Low" | "Medium" | "High";
    guideEtfShareByRisk?: boolean;
  }
): number {
  const totalSlots = recommendedWatchlistSize(portfolioSize);
  const etfSlots = stocks.filter(
    (stock) =>
      stock.isETF === true &&
      stock.excludeFromShortlist !== true &&
      stock.symbol !== "$CASH"
  ).length;
  if (guidance?.guideEtfShareByRisk !== false && guidance?.riskAppetite) {
    const reserved = reservedEtfSlots(
      totalSlots,
      etfSlots,
      desiredEtfSharePercent(guidance.riskAppetite, guidance)
    );
    return Math.max(totalSlots - reserved, 0);
  }
  const crowding = guidance?.riskAppetite
    ? etfCrowdingCapRatio(guidance.riskAppetite, guidance)
    : ETF_SHARE_HARD_CAP_RATIO;
  const factor = etfConcentrationFactorFromGuidance(etfSlots, portfolioSize, guidance);
  const multiplier = concentratedEtfSlotMultiplier(factor);
  return Math.max(totalSlots - cappedEtfPenaltySlots(etfSlots * multiplier, totalSlots, crowding), 0);
}

export function shortlistCapacityDiagnostics(
  stocks: IosStockInput[],
  settings: {
    limitWatchlistSize: boolean;
    enableRiskFilter: boolean;
    riskAppetite: "Low" | "Medium" | "High";
    portfolioSize: number;
    diversifyShortlistBySector?: boolean;
    guideEtfShareByRisk?: boolean;
  } & EtfShareGuidancePercents,
  options?: {
    etfPenaltyMultiplier?: number;
    additionalETFCount?: number;
  }
): ShortlistCapacityDiagnostics {
  const additionalETFCount = Math.max(0, options?.additionalETFCount ?? 0);
  const eligible = stocks.filter((stock) => stock.symbol !== "$CASH" && stock.excludeFromShortlist !== true);
  const currentETFCount = eligible.filter((stock) => stock.isETF === true).length;
  const effectiveETFCount = currentETFCount + additionalETFCount;
  const idealWatchlistSize = recommendedWatchlistSize(settings.portfolioSize);
  const guideEtfShare = settings.guideEtfShareByRisk !== false;
  const desiredPercent = desiredEtfSharePercent(settings.riskAppetite, settings);
  const desiredRatio = desiredPercent / 100;
  const etfPenaltyMultiplier = guideEtfShare ? 1 : Math.max(1, options?.etfPenaltyMultiplier ?? ETF_SLOT_BASE_MULTIPLIER);
  const etfPenaltySlots = guideEtfShare
    ? reservedEtfSlots(idealWatchlistSize, effectiveETFCount, desiredPercent)
    : cappedEtfPenaltySlots(effectiveETFCount * etfPenaltyMultiplier, idealWatchlistSize, ETF_SHARE_HARD_CAP_RATIO);
  const etfMinTargetRatio = guideEtfShare ? desiredRatio : 0;
  const etfMaxTargetRatio = guideEtfShare ? desiredRatio : ETF_SHARE_HARD_CAP_RATIO;
  const targetStockSlots = Math.max(0, idealWatchlistSize - etfPenaltySlots);
  const qualifiedNonETFSlots = Math.min(
    targetStockSlots,
    rankedTopWatchlistCandidates(eligible, {
      enableRiskFilter: settings.enableRiskFilter,
      riskAppetite: settings.riskAppetite,
      portfolioSize: settings.portfolioSize,
      diversifyBySector: settings.diversifyShortlistBySector !== false,
      guideEtfShareByRisk: settings.guideEtfShareByRisk,
      etfShareMinPctLow: settings.etfShareMinPctLow,
      etfShareMaxPctLow: settings.etfShareMaxPctLow,
      etfShareMinPctMedium: settings.etfShareMinPctMedium,
      etfShareMaxPctMedium: settings.etfShareMaxPctMedium,
      etfShareMinPctHigh: settings.etfShareMinPctHigh,
      etfShareMaxPctHigh: settings.etfShareMaxPctHigh,
    }).length
  );
  const stockSlotShortfall = Math.max(0, targetStockSlots - qualifiedNonETFSlots);
  const shortlistFillRate = targetStockSlots > 0 ? qualifiedNonETFSlots / targetStockSlots : 1;
  const etfPressureRatio = idealWatchlistSize > 0 ? etfPenaltySlots / idealWatchlistSize : 1;
  const etfsNeededForMinimum = guideEtfShare && desiredRatio > 0 ? 1 : 0;
  const isBelowETFMinimumRange = guideEtfShare && effectiveETFCount === 0 && etfsNeededForMinimum > 0;
  const unscaledPressure = idealWatchlistSize > 0 ? (effectiveETFCount * ETF_SLOT_BASE_MULTIPLIER) / idealWatchlistSize : 1;
  const isAboveETFMaximumRange = !guideEtfShare && unscaledPressure > etfMaxTargetRatio;

  let alertLevel: ShortlistCapacityAlertLevel = "none";
  if (isBelowETFMinimumRange) {
    alertLevel = "info";
  } else if (effectiveETFCount > 0 && targetStockSlots === 0) {
    alertLevel = "critical";
  } else if (isAboveETFMaximumRange) {
    alertLevel = "warning";
  }

  const isUnderfilled = targetStockSlots > 0 && (stockSlotShortfall >= 3 || shortlistFillRate < 0.7);

  return {
    idealWatchlistSize,
    etfPenaltyMultiplier,
    effectiveETFCount,
    etfPenaltySlots,
    etfMinTargetRatio,
    etfMaxTargetRatio,
    etfsNeededForMinimum,
    targetStockSlots,
    qualifiedNonETFSlots,
    stockSlotShortfall,
    shortlistFillRate,
    etfPressureRatio,
    isBelowETFMinimumRange,
    isAboveETFMaximumRange,
    alertLevel,
    isUnderfilled,
  };
}

export function rankInWatchlistScoreUniverse(
  stocks: IosStockInput[],
  symbol: string,
  options?: {
    enableRiskFilter?: boolean;
    riskAppetite?: "Low" | "Medium" | "High";
    portfolioSize?: number;
    diversifyBySector?: boolean;
  }
): number | null {
  const ranked = rankedTopWatchlistCandidates(stocks, { ...options, includeLowScores: true });
  const index = ranked.findIndex((stock) => stock.symbol.toUpperCase() === symbol.toUpperCase());
  return index >= 0 ? index + 1 : null;
}

function upsidePct(stock: IosStockInput): number {
  const price = stock.lastPrice ?? 0;
  const target = selectedAnalystTarget(stock).value ?? 0;
  if (price <= 0 || target <= 0) return 0;
  return ((target - price) / price) * 100;
}

/** Selected-target upside, or the stored upside when no analyst target is available. */
function leftoverUpsidePercent(stock: IosStockInput): number {
  const price = stock.lastPrice ?? 0;
  const target = selectedAnalystTarget(stock).value ?? 0;
  if (price > 0 && target > 0) return ((target - price) / price) * 100;
  return stock.upsidePercent ?? 0;
}

/** ETFs and the current top-ranked names keep ADD. Other holdings can be paused by rank or risk. */
export function holdingQualifiesForAdd(stock: IosStockInput, ctx: AddGateContext): boolean {
  if (stock.excludeFromShortlist === true) return false;
  if (stock.isETF === true) return true;
  if (stock.includeInShortlist === true) return true;

  if (ctx.limitWatchlistSize) {
    if (ctx.enableRiskFilter && !stockPassesRiskAppetiteOnly(stock, ctx.riskAppetite, upsidePct(stock), false)) {
      return false;
    }
    if ((stock.score ?? 0) <= 50) return false;
    const rank = rankInTopWatchlist(ctx.allStocks, stock.symbol, ctx);
    const size = rankedStockSlotsForTopN(ctx.allStocks, ctx.portfolioSize, ctx);
    return rank != null && rank <= size;
  }

  if (ctx.enableRiskFilter && !stockPassesRiskAppetiteOnly(stock, ctx.riskAppetite, upsidePct(stock))) {
    return false;
  }

  return true;
}

export function suppressAddIfHoldingOutsideGates<T extends IosRecOut>(
  rec: T | undefined,
  stock: IosStockInput,
  ctx: AddGateContext
): T | undefined {
  if (!rec || stock.quantity <= 0) return rec;
  if (rec.action !== "ADD" && rec.action !== "WAIT_ADD") return rec;
  if (holdingQualifiesForAdd(stock, ctx)) return rec;
  return {
    ...rec,
    action: "WAIT_ADD",
    comments:
      "ADD paused: this holding is outside the enabled shortlist rank/risk gates. REDUCE and SELL can still apply.",
  };
}

/** Same red Portfolio names: non-ETF holdings outside top N when shortlist + risk are on. */
export function holdingIsOutsideEnabledShortlistAndRisk(
  stock: IosStockInput,
  ctx: AddGateContext
): boolean {
  if (!ctx.limitWatchlistSize || !ctx.enableRiskFilter) return false;
  if (stock.quantity <= 0 || stock.isETF === true || stock.excludeFromShortlist === true) return false;
  if (stock.includeInShortlist === true) return false;
  const preferred = preferredSymbolsForShortlistIndicator(ctx.allStocks, {
    limitWatchlistSize: ctx.limitWatchlistSize,
    enableRiskFilter: ctx.enableRiskFilter,
    riskAppetite: ctx.riskAppetite,
    portfolioSize: ctx.portfolioSize,
    diversifyShortlistBySector: ctx.diversifyShortlistBySector,
    guideEtfShareByRisk: ctx.guideEtfShareByRisk,
    etfShareMinPctLow: ctx.etfShareMinPctLow,
    etfShareMaxPctLow: ctx.etfShareMaxPctLow,
    etfShareMinPctMedium: ctx.etfShareMinPctMedium,
    etfShareMaxPctMedium: ctx.etfShareMaxPctMedium,
    etfShareMinPctHigh: ctx.etfShareMinPctHigh,
    etfShareMaxPctHigh: ctx.etfShareMaxPctHigh,
  });
  return !preferred.has(stock.symbol);
}

/**
 * Holdings shown in red (outside shortlist/risk) should SELL the full position
 * when unrealized gain % is already larger than leftover upside %, or when the
 * position is in profit and available cash is under 20% of portfolio size.
 */
export function offloadHoldingOutsideShortlistIfNeeded<T extends IosRecOut>(
  rec: T | undefined,
  stock: IosStockInput,
  ctx: AddGateContext,
  options?: { sellOnlyLongTermQualified?: boolean; nowMs?: number }
): T | undefined {
  const gated = suppressAddIfHoldingOutsideGates(rec, stock, ctx);
  if (!gated || stock.quantity <= 0) return gated;
  if (!holdingIsOutsideEnabledShortlistAndRisk(stock, ctx)) return gated;

  const lastPrice = stock.lastPrice ?? 0;
  const averageCost = stock.averageCost ?? 0;
  const gainPct = averageCost > 0 ? ((lastPrice - averageCost) / averageCost) * 100 : 0;
  const upside = leftoverUpsidePercent(stock);
  const cashShareOfPortfolio =
    Number.isFinite(ctx.cashSharePct ?? Number.NaN)
      ? Math.max(0, Number(ctx.cashSharePct)) / 100
      : ctx.portfolioSize > 0 && ctx.cashBalance != null
        ? ctx.cashBalance / ctx.portfolioSize
        : 1;
  const cashIsTight = cashShareOfPortfolio < 0.2;
  const gainBeatsUpside = gainPct > upside;
  const cashRaiseWhileInProfit = lastPrice > averageCost && cashIsTight;
  if (!(gainBeatsUpside || cashRaiseWhileInProfit)) return gated;

  if (options?.sellOnlyLongTermQualified) {
    const oldest = getOldestTaxableGainLotDate(stock, lastPrice);
    const now = options.nowMs ?? Date.now();
    if (oldest && !isUnknownPurchaseDate(oldest) && now - oldest.getTime() <= 365 * DAY_MS) {
      return gated;
    }
  }

  const movingAvg = gated.movingAvg;
  if (!(movingAvg > 0 && lastPrice > movingAvg)) return gated;

  const cashText = (cashShareOfPortfolio * 100).toFixed(0);
  const comments =
    gainBeatsUpside && cashRaiseWhileInProfit
      ? `Outside shortlist/risk gates. Unrealized gain is ${gainPct.toFixed(1)}% vs leftover upside ${upside.toFixed(1)}%, and cash is ${cashText}% of invested amount (under 20%) — SELL to offload the entire position.`
      : cashRaiseWhileInProfit
        ? `Outside shortlist/risk gates with an unrealized gain, and cash is ${cashText}% of invested amount (under 20%) — SELL to offload the entire position.`
        : `Outside shortlist/risk gates. Unrealized gain is ${gainPct.toFixed(1)}% vs leftover upside ${upside.toFixed(1)}% — SELL to offload the entire position.`;

  return {
    ...gated,
    action: "SELL",
    comments,
  };
}

export const LOSS_ROTATION_BAND_PCT = 2;

function unrealizedGainPercent(stock: Pick<IosStockInput, "quantity" | "lastPrice" | "averageCost">): number | null {
  const qty = stock.quantity ?? 0;
  const price = stock.lastPrice ?? 0;
  const avg = stock.averageCost ?? 0;
  if (qty <= 0 || price <= 0 || avg <= 0) return null;
  return ((price - avg) / avg) * 100;
}

/**
 * Pair an underwater outside-shortlist holding with an underwater shortlisted holding
 * whose loss is within 2 percentage points. SELL only if score < 50; ADD only if score > 50
 * (stocks) or any ETF, and cost basis is below 2× stock limit. Full SELL + ADD; skip SMA/tax-gain gates.
 */
export function applyLossRotationTowardShortlist<T extends IosStockInput & { recommendation?: IosRecOut }>(
  stocks: T[],
  options: {
    limitWatchlistSize: boolean;
    enableRiskFilter?: boolean;
    riskAppetite?: "Low" | "Medium" | "High";
    portfolioSize: number;
    diversifyShortlistBySector?: boolean;
    guideEtfShareByRisk?: boolean;
    etfShareMinPctLow?: number;
    etfShareMaxPctLow?: number;
    etfShareMinPctMedium?: number;
    etfShareMaxPctMedium?: number;
    etfShareMinPctHigh?: number;
    etfShareMaxPctHigh?: number;
  }
): { stocks: T[]; rotationFundedSymbols: Set<string> } {
  if (!options.limitWatchlistSize) {
    return { stocks, rotationFundedSymbols: new Set() };
  }

  const preferred = preferredSymbolsForShortlistIndicator(stocks, {
    limitWatchlistSize: true,
    enableRiskFilter: options.enableRiskFilter,
    riskAppetite: options.riskAppetite,
    portfolioSize: options.portfolioSize,
    diversifyShortlistBySector: options.diversifyShortlistBySector,
    guideEtfShareByRisk: options.guideEtfShareByRisk,
    etfShareMinPctLow: options.etfShareMinPctLow,
    etfShareMaxPctLow: options.etfShareMaxPctLow,
    etfShareMinPctMedium: options.etfShareMinPctMedium,
    etfShareMaxPctMedium: options.etfShareMaxPctMedium,
    etfShareMinPctHigh: options.etfShareMinPctHigh,
    etfShareMaxPctHigh: options.etfShareMaxPctHigh,
  });

  const remainingAddCapacity = (stock: T) => {
    const stockLimit = stock.stockLimit ?? 10000;
    const costBasis = Math.max(0, stock.quantity) * Math.max(0, stock.averageCost ?? 0);
    return Math.max(0, 2 * stockLimit - costBasis);
  };
  const canAddTowardAllocation = (stock: T) => {
    const price = stock.lastPrice ?? 0;
    return price > 0 && remainingAddCapacity(stock) + 1e-9 >= price;
  };
  const isProtectedExit = (stock: T) => {
    const action = stock.recommendation?.action;
    return action === "SELL" || action === "REDUCE";
  };
  const isEligibleLoser = (stock: T) => {
    if (stock.symbol === "$CASH") return false;
    if (stock.excludeFromShortlist === true) return false;
    const pct = unrealizedGainPercent(stock);
    return pct != null && pct < 0;
  };

  const sources: number[] = [];
  const dests: number[] = [];
  stocks.forEach((stock, index) => {
    if (!isEligibleLoser(stock) || isProtectedExit(stock)) return;
    const isETF = stock.isETF === true;
    const score = stock.score ?? 0;
    if (isETF) {
      if (!preferred.has(stock.symbol) || !canAddTowardAllocation(stock)) return;
      dests.push(index);
    } else if (preferred.has(stock.symbol)) {
      if (score <= 50 || !canAddTowardAllocation(stock)) return;
      dests.push(index);
    } else {
      if (score >= 50) return;
      sources.push(index);
    }
  });
  if (sources.length === 0 || dests.length === 0) {
    return { stocks, rotationFundedSymbols: new Set() };
  }

  sources.sort((a, b) => {
    const valueA = (stocks[a].lastPrice ?? 0) * stocks[a].quantity;
    const valueB = (stocks[b].lastPrice ?? 0) * stocks[b].quantity;
    if (valueA !== valueB) return valueB - valueA;
    return stocks[a].symbol.localeCompare(stocks[b].symbol);
  });

  const next = [...stocks];
  const usedDest = new Set<number>();
  const rotationFundedSymbols = new Set<string>();

  for (const sourceIndex of sources) {
    const source = next[sourceIndex];
    const sourcePct = unrealizedGainPercent(source);
    if (sourcePct == null) continue;
    let best: { index: number; diff: number; score: number } | null = null;
    for (const destIndex of dests) {
      if (usedDest.has(destIndex)) continue;
      const dest = next[destIndex];
      const destPct = unrealizedGainPercent(dest);
      if (destPct == null) continue;
      const diff = Math.abs(sourcePct - destPct);
      if (diff > LOSS_ROTATION_BAND_PCT) continue;
      const score = dest.score ?? 0;
      if (
        !best ||
        diff + 1e-9 < best.diff ||
        (Math.abs(diff - best.diff) <= 1e-9 &&
          (score > best.score || (score === best.score && dest.symbol.localeCompare(next[best.index].symbol) < 0)))
      ) {
        best = { index: destIndex, diff, score };
      }
    }
    if (!best) continue;
    usedDest.add(best.index);
    const dest = next[best.index];
    const destPct = unrealizedGainPercent(dest) ?? 0;
    const sourceExisting = source.recommendation;
    const destExisting = dest.recommendation;
    const remaining = remainingAddCapacity(dest);
    const sourceValue = Math.max(0, source.quantity) * Math.max(0, source.lastPrice ?? 0);
    const capacityNote =
      remaining + 1e-6 < sourceValue
        ? ` Max add is $${remaining.toFixed(0)} remaining under 2× stock limit.`
        : ` Stay within remaining room under 2× stock limit ($${remaining.toFixed(0)}).`;
    next[sourceIndex] = {
      ...source,
      recommendation: {
        action: "SELL",
        comments:
          `REPLACE: Loss rotation: this holding is outside the shortlist at ${sourcePct.toFixed(1)}% vs ${dest.symbol} in the shortlist at ${destPct.toFixed(1)}%. ` +
          `SELL the full position and rotate into ${dest.symbol} instead of waiting for recovery.`,
        nextBuyPrice: sourceExisting?.nextBuyPrice ?? 0,
        movingAvg: sourceExisting?.movingAvg ?? source.movingAvg ?? 0,
        expectedReturnPct: sourceExisting?.expectedReturnPct ?? 0,
      },
    };
    next[best.index] = {
      ...dest,
      recommendation: {
        action: "ADD",
        comments:
          `REPLACE: Loss rotation: ADD using proceeds from selling ${source.symbol} (${sourcePct.toFixed(1)}%), which is outside the shortlist and within 2% of this holding's ${destPct.toFixed(1)}% loss.${capacityNote}`,
        nextBuyPrice: destExisting?.nextBuyPrice ?? dest.lastPrice ?? 0,
        movingAvg: destExisting?.movingAvg ?? dest.movingAvg ?? 0,
        expectedReturnPct: destExisting?.expectedReturnPct ?? 0,
      },
    };
    rotationFundedSymbols.add(dest.symbol);
  }

  return { stocks: next, rotationFundedSymbols };
}

function profitableOpenLotsForCashRaise(stock: IosStockInput, currentPrice: number): IosOpenLot[] {
  return (stock.openLots ?? [])
    .filter((lot) => (lot.quantity ?? 0) > 1e-6 && typeof lot.costBasis === "number" && lot.costBasis < currentPrice)
    .sort((a, b) => lotDateMs(a) - lotDateMs(b));
}

function profitableOpenQuantityForCashRaise(stock: IosStockInput, currentPrice: number): number {
  return profitableOpenLotsForCashRaise(stock, currentPrice).reduce((sum, lot) => sum + Math.max(0, lot.quantity ?? 0), 0);
}

/**
 * Market-outlook cash raising: when outlook prefers more cash and we are below target,
 * prioritize (1) outside-shortlist sells, (2) low-upside sells, then (3) oversized trims.
 * For oversized shortlisted trims, use oldest profitable lots first.
 */
export function applyOutlookCashRaise<T extends IosStockInput & { recommendation?: IosRecOut }>(
  stocks: T[],
  ctx: AddGateContext,
  options?: { sellOnlyLongTermQualified?: boolean; nowMs?: number }
): T[] {
  if (ctx.useMarketRegimeCashTilt !== true || ctx.marketOutlookPrefersCash !== true) return stocks;
  const targetPct = Number(ctx.marketOutlookCashTargetPct ?? 0);
  const cashSharePct = Number(ctx.cashSharePct ?? 0);
  if (!Number.isFinite(targetPct) || cashSharePct + 0.5 >= targetPct) return stocks;
  const cash = Math.max(0, ctx.cashBalance ?? 0);
  const invested = cashSharePct > 0.5 ? cash / (cashSharePct / 100) : Math.max(ctx.portfolioSize, cash);
  let gap = Math.max(0, invested * (targetPct / 100) - cash);
  if (gap <= 1) return stocks;

  const next = stocks.map((stock) => ({ ...stock }));
  const regimeLabel = ctx.marketOutlookLabel?.trim() || "current outlook";
  const cashText = cashSharePct.toFixed(0);
  const targetText = targetPct.toFixed(0);

  const outside: number[] = [];
  const oversized: number[] = [];
  next.forEach((stock, index) => {
    const rec = stock.recommendation;
    if (!rec || stock.quantity <= 0 || stock.isETF === true) return;
    if (rec.action === "SELL" || rec.action === "REDUCE") return;
    const price = stock.lastPrice ?? 0;
    const avg = stock.averageCost ?? 0;
    if (price <= 0 || avg <= 0 || price <= avg) return;
    if (options?.sellOnlyLongTermQualified) {
      const oldest = getOldestTaxableGainLotDate(stock, price);
      const now = options.nowMs ?? Date.now();
      if (oldest && !isUnknownPurchaseDate(oldest) && now - oldest.getTime() <= 365 * DAY_MS) return;
    }
    const priceAbove = rec.movingAvg > 0 && price > rec.movingAvg;
    if (holdingIsOutsideEnabledShortlistAndRisk(stock, ctx) && priceAbove) {
      outside.push(index);
      return;
    }
    const costBasis = stock.quantity * avg;
    const positionShare = ctx.portfolioSize > 0 ? (stock.quantity * price) / ctx.portfolioSize : 0;
    if (positionShare >= 0.12 || (stock.stockLimit > 0 && costBasis > stock.stockLimit)) oversized.push(index);
  });
  outside.sort((a, b) => (next[b].quantity * (next[b].lastPrice ?? 0)) - (next[a].quantity * (next[a].lastPrice ?? 0)));

  for (const index of outside) {
    if (gap <= 1) break;
    const stock = next[index];
    const rec = stock.recommendation;
    if (!rec) continue;
    next[index] = {
      ...stock,
      recommendation: {
        ...rec,
        action: "SELL",
        comments: `Market outlook is ${regimeLabel}. Cash equivalents are ${cashText}% and the target is ${targetText}%. This holding is outside your shortlist and in profit, so sell it to rebuild cash. Selling stops once the target is reached.`,
      },
    };
    gap -= Math.max(0, stock.quantity * (stock.lastPrice ?? 0));
  }

  for (const index of oversized) {
    if (gap <= 1) break;
    const stock = next[index];
    const rec = stock.recommendation;
    const price = stock.lastPrice ?? 0;
    const avg = stock.averageCost ?? 0;
    if (!rec || price <= avg) continue;
    const costBasis = stock.quantity * avg;
    const unrealizedGain = (price - avg) * stock.quantity;
    const reduceEstimate = estimateReduceQty(price, costBasis, stock.stockLimit > 0 ? stock.stockLimit : Math.max(costBasis * 0.75, 1), stock.transactionLimit, unrealizedGain);
    const profitableQty = profitableOpenQuantityForCashRaise(stock, price);
    const maxQtyToLimit = stock.stockLimit > 0 ? Math.max(0, costBasis - stock.stockLimit) / Math.max(price, 0.0001) : reduceEstimate;
    const affordable = Math.floor(gap / Math.max(price, 0.0001));
    const reduceQty = Math.min(reduceEstimate, profitableQty, maxQtyToLimit > 0 ? maxQtyToLimit : reduceEstimate, affordable);
    if (reduceQty <= 0.1) continue;
    const proceeds = reduceQty * price;
    const oldest = profitableOpenLotsForCashRaise(stock, price)[0];
    const positionShare = ctx.portfolioSize > 0 ? (stock.quantity * price) / ctx.portfolioSize : 0;
    const gainText = (((price - avg) / avg) * 100).toFixed(1);
    next[index] = {
      ...stock,
      recommendation: {
        ...rec,
        action: "REDUCE",
        comments: `Market outlook is ${regimeLabel}. Cash equivalents are ${cashText}% and the target is ${targetText}%. This is a larger position (~${(positionShare * 100).toFixed(0)}% of portfolio) with +${gainText}% gain, so trim ${formatShareCount(reduceQty)} shares to rebuild cash while keeping exposure. Sell oldest profitable lots first (starting ${oldest ? formatLotDate(oldest) : "missing date"}).`,
      },
    };
    gap -= proceeds;
  }
  return next;
}

export function raiseCashForMarketOutlookIfNeeded<T extends IosRecOut>(
  rec: T | undefined,
  stock: IosStockInput,
  ctx: AddGateContext,
  options?: { sellOnlyLongTermQualified?: boolean; nowMs?: number }
): T | undefined {
  const book = (ctx.allStocks.length > 0 ? ctx.allStocks : [stock]).map((item) =>
    item.symbol === stock.symbol ? { ...item, recommendation: rec } : { ...item, recommendation: undefined }
  );
  const raised = applyOutlookCashRaise(book, ctx, options);
  return (raised.find((item) => item.symbol === stock.symbol)?.recommendation as T | undefined) ?? rec;
}

/** Mirrors iOS `Stock.stockRiskAllocation`. */
export function stockRiskAllocation(
  marketCap?: number | null,
  beta?: number | null
): { multiplier: number; transactionFraction: number } {
  const cap = marketCap != null && Number.isFinite(marketCap) ? marketCap : 0;
  let capFactor = 0.35;
  if (cap >= 50_000_000_000) capFactor = 1;
  else if (cap >= 10_000_000_000) capFactor = 0.9;
  else if (cap >= 2_000_000_000) capFactor = 0.6;
  else if (cap >= 300_000_000) capFactor = 0.45;

  const betaValue = beta != null && Number.isFinite(beta) ? beta : 0;
  let betaFactor = 1;
  if (betaValue >= 2) betaFactor = 0.55;
  else if (betaValue >= 1.5) betaFactor = 0.7;
  else if (betaValue >= 1.2) betaFactor = 0.85;

  let transactionFraction = 0.25;
  if (cap < 2_000_000_000 || betaValue >= 2) transactionFraction = 0.15;
  else if (cap < 10_000_000_000 || betaValue >= 1.5) transactionFraction = 0.18;

  return { multiplier: Math.max(0.3, capFactor * betaFactor), transactionFraction };
}

/**
 * Mirrors iOS `Stock.calculateLimits(...)`.
 */
export function calculateTradingLimits(
  portfolioSize: number,
  isETF?: boolean,
  score?: number | null,
  watchlistSize = 10,
  marketCap?: number | null,
  beta?: number | null,
  etfConcentrationFactor = 1,
  etfMinPortfolioRatio = 0,
  etfCount = 0
): { stockLimit: number; transactionLimit: number } {
  void score;
  const safeWatchlistSize = Math.max(1, Math.round(watchlistSize) || 1);
  const baseStockLimit = Math.max(0, portfolioSize) / safeWatchlistSize;
  if (isETF === true && etfMinPortfolioRatio > 0 && etfCount > 0) {
    const stockLimit = (Math.max(0, portfolioSize) * etfMinPortfolioRatio) / etfCount;
    return { stockLimit, transactionLimit: stockLimit * 0.25 };
  }

  let riskMultiplier = 1;
  let transactionFraction = 0.25;
  if (isETF === true) {
    riskMultiplier = 10 * Math.max(1, etfConcentrationFactor);
    transactionFraction = 0.25;
  } else {
    const allocation = stockRiskAllocation(marketCap, beta);
    riskMultiplier = allocation.multiplier;
    transactionFraction = allocation.transactionFraction;
  }

  const stockLimit = baseStockLimit * riskMultiplier;
  const transactionLimit = stockLimit * transactionFraction;
  return { stockLimit, transactionLimit };
}

export type RecFactor = { label: string; detail: string; passes: boolean; usesManualProfitTarget?: boolean };

function pushMarketOutlookBuyPauseFactor(rec: IosRecOut, factors: RecFactor[]) {
  if (!rec.comments.includes("new buys are paused")) return;
  const cashMatch = rec.comments.match(
    /Cash equivalents are (\d+(?:\.\d+)?)% and the target is (\d+(?:\.\d+)?)%/i
  );
  if (!cashMatch) {
    factors.push({
      label: "Cash at/above market-outlook target",
      detail: rec.comments,
      passes: false,
    });
    return;
  }
  const cashPct = Number.parseFloat(cashMatch[1] ?? "0");
  const targetPct = Number.parseFloat(cashMatch[2] ?? "0");
  factors.push({
    label: "Cash at/above market-outlook target",
    detail: `${cashPct.toFixed(0)}% vs ${targetPct.toFixed(0)}% target`,
    passes: Number.isFinite(cashPct) && Number.isFinite(targetPct) ? cashPct + 0.5 >= targetPct : false,
  });
}

export type RecommendationFactorOptions = {
  skipWashSale?: boolean;
  useRSIGating?: boolean;
  useAISentiment?: boolean;
  rsiPeriod?: number;
  rsiOversoldThreshold?: number;
  rsiOverboughtThreshold?: number;
  rsiHysteresisPoints?: number;
  rsiMinRisingDays?: number;
  sellOnlyLongTermQualified?: boolean;
  closes?: number[];
  availableCash?: number;
};

export function computeRecommendationFactors(
  stock: IosStockInput,
  rec: IosRecOut,
  options: RecommendationFactorOptions = {}
): RecFactor[] {
  const {
    skipWashSale = false,
    useRSIGating = true,
    useAISentiment = true,
    rsiPeriod = 14,
    rsiOversoldThreshold = 30,
    rsiOverboughtThreshold = 70,
    rsiHysteresisPoints = 5,
    rsiMinRisingDays = 2,
    sellOnlyLongTermQualified = false,
    closes = [],
    availableCash,
  } = options;
  const factors: RecFactor[] = [];
  const currentPrice = stock.lastPrice ?? 0;
  const isETF = stock.isETF === true;
  const score = stock.score ?? 0;
  const pinnedOnShortlist = stock.includeInShortlist === true;
  const insideShortlist =
    pinnedOnShortlist ||
    (stock.excludeFromShortlist !== true &&
      (stock.isInWatchlistSize !== false ||
        (stock.isInWatchlistSize == null && (stock.isShortlisted ?? (stock.quantity > 0 || stock.isETF === true)))));
  const aiScore = stock.aiSentimentScore;
  const avgPrice = stock.averageCost;
  const quantity = stock.quantity;
  const costBasis = quantity * avgPrice;
  const stockLimit = stock.stockLimit;
  const transactionLimit = stock.transactionLimit;
  const unrealizedGain = (currentPrice - avgPrice) * quantity;
  const action = rec.action.toUpperCase();

  factors.push({
    label: "Shortlisted",
    detail: pinnedOnShortlist
      ? "Yes — pinned on the shortlist, same as a ranked name"
      : insideShortlist
        ? "Yes"
        : "Not in the current shortlist",
    passes: insideShortlist,
  });

  if (stock.excludeFromShortlist === true) {
    factors.push({
      label: "User override: Excluded from Shortlist",
      detail: "You excluded this stock — no recommendations generated",
      passes: false,
    });
  }

  switch (action) {
    case "BUY":
    case "WAIT_BUY":
      if (rec.movingAvg > 0) {
        factors.push({
          label: `Price below ${stock.shortSMA}-day SMA`,
          detail: `${formatCurrency(currentPrice)} vs ${formatCurrency(rec.movingAvg)}`,
          passes: currentPrice <= rec.movingAvg,
        });
      }
      pushMarketOutlookBuyPauseFactor(rec, factors);
      break;
    case "ADD":
    case "WAIT_ADD":
      if (rec.nextBuyPrice > 0) {
        factors.push({
          label: "Price below next buy target",
          detail: `${formatCurrency(currentPrice)} vs ${formatCurrency(rec.nextBuyPrice)}`,
          passes: currentPrice <= rec.nextBuyPrice,
        });
      }
      pushMarketOutlookBuyPauseFactor(rec, factors);
      break;
    case "SELL":
      const isMarketOutlookSell = rec.comments.includes("Market outlook is");
      const isOutsideShortlistSell = rec.comments.includes("Outside shortlist");
      const isRsiOverboughtLeftoverSell =
        !isOutsideShortlistSell &&
        (rec.comments.includes("RSI is overbought") || rec.comments.includes("leftover upside"));
      if (isMarketOutlookSell) {
        const cashMatch = rec.comments.match(/Cash equivalents are (\d+(?:\.\d+)?)% and the target is (\d+(?:\.\d+)?)%/i);
        if (cashMatch) {
          const cashPct = Number.parseFloat(cashMatch[1] ?? "0");
          const targetPct = Number.parseFloat(cashMatch[2] ?? "0");
          factors.push({
            label: "Cash below market-outlook target",
            detail: `${cashPct.toFixed(0)}% vs ${targetPct.toFixed(0)}% target`,
            passes: Number.isFinite(cashPct) && Number.isFinite(targetPct) ? cashPct + 0.5 < targetPct : true,
          });
        }
        if (rec.comments.includes("outside your shortlist") && !insideShortlist) {
          factors.push({
            label: "Outside shortlist and in profit",
            detail: "First choice for a full sale while rebuilding cash",
            passes: true,
          });
        }
        if (rec.comments.includes("Estimated upside is only")) {
          factors.push({
            label: "Leftover upside under 15%",
            detail: `${rec.expectedReturnPct.toFixed(1)}%`,
            passes: rec.expectedReturnPct < 15,
            usesManualProfitTarget: expectedReturnUsesManualProfitTarget(stock),
          });
        }
      } else if (isRsiOverboughtLeftoverSell) {
        factors.push({
          label: "Leftover upside < 10% (Trader)",
          detail: `${rec.expectedReturnPct.toFixed(1)}% remaining to target`,
          passes: rec.expectedReturnPct < 10,
          usesManualProfitTarget: expectedReturnUsesManualProfitTarget(stock),
        });
      } else if (isOutsideShortlistSell && !insideShortlist) {
        factors.push({
          label: "Outside shortlist and risk gates",
          detail: "Held name is not in the current shortlist",
          passes: true,
        });
        const upside = leftoverUpsidePercent(stock);
        const gainPct = avgPrice > 0 ? ((currentPrice - avgPrice) / avgPrice) * 100 : 0;
        if (gainPct > upside) {
          factors.push({
            label: "Gain larger than leftover upside",
            detail: `${gainPct.toFixed(1)}% gain vs ${upside.toFixed(1)}% upside`,
            passes: true,
          });
        }
      }
      if (rec.movingAvg > 0) {
        factors.push({
          label: `Price above ${stock.shortSMA}-day SMA`,
          detail: `${formatCurrency(currentPrice)} vs ${formatCurrency(rec.movingAvg)}`,
          passes: currentPrice > rec.movingAvg,
        });
      }
      const selectedTarget = selectedAnalystTarget(stock);
      if (
        !isMarketOutlookSell &&
        !isOutsideShortlistSell &&
        !rec.comments.includes("RSI overbought reversal") &&
        !isRsiOverboughtLeftoverSell &&
        selectedTarget.value != null &&
        selectedTarget.value > 0
      ) {
        factors.push({
          label: `Price at/above ${analystTargetSourceLabel(selectedTarget.tier)}`,
          detail: `${formatCurrency(currentPrice)} ≥ ${formatCurrency(selectedTarget.value)}`,
          passes: currentPrice >= selectedTarget.value,
        });
      }
      if (useAISentiment && !isETF) {
        const lastUpdated = stock.aiSentimentLastUpdated ? new Date(stock.aiSentimentLastUpdated) : null;
        const isFresh = lastUpdated && (Date.now() - lastUpdated.getTime()) < (3 * 24 * 60 * 60 * 1000);
        
        let aiPass: boolean;
        let detail: string;
        
        if (aiScore != null && aiScore > 0) {
          if (isFresh) {
            // Fresh sentiment - apply normal gating (< 65 doesn't block sell)
            aiPass = aiScore < 65;
            detail = `${aiScore.toFixed(0)}/100 — ${sentimentLabelForScore(aiScore)}`;
          } else {
            // Stale sentiment - ignore for gating
            aiPass = true;
            const ageMs = lastUpdated ? Date.now() - lastUpdated.getTime() : Number.NaN;
            const age = Number.isFinite(ageMs) ? Math.floor(ageMs / (24 * 60 * 60 * 1000)) : null;
            detail = age == null
              ? `${aiScore.toFixed(0)}/100 — Updated time missing, not used`
              : `${aiScore.toFixed(0)}/100 — Stale (${age}d old), not used`;
          }
        } else {
          // No sentiment available
          aiPass = true;
          detail = "N/A — not blocking";
        }
        
        factors.push({
          label: "AI sentiment not blocking sell (< 65)",
          detail,
          passes: aiPass,
        });
      }
      break;
    case "REDUCE":
    case "WAIT_REDUCE": {
      const isMarketOutlookReduce = rec.comments.includes("Market outlook is");
      if (isMarketOutlookReduce) {
        const cashMatch = rec.comments.match(/Cash equivalents are (\d+(?:\.\d+)?)% and the target is (\d+(?:\.\d+)?)%/i);
        if (cashMatch) {
          const cashPct = Number.parseFloat(cashMatch[1] ?? "0");
          const targetPct = Number.parseFloat(cashMatch[2] ?? "0");
          factors.push({
            label: "Cash below market-outlook target",
            detail: `${cashPct.toFixed(0)}% vs ${targetPct.toFixed(0)}% target`,
            passes: Number.isFinite(cashPct) && Number.isFinite(targetPct) ? cashPct + 0.5 < targetPct : true,
          });
        }
        factors.push({
          label: "Position is large and in profit",
          detail: `${(((currentPrice - avgPrice) / Math.max(avgPrice, 0.0001)) * 100).toFixed(1)}%`,
          passes: unrealizedGain > 0,
        });
        if (rec.comments.includes("oldest profitable lots first")) {
          const profitableLots = profitableOpenLotsForCashRaise(stock, currentPrice);
          const oldest = profitableLots[0];
          const profitableQty = profitableOpenQuantityForCashRaise(stock, currentPrice);
          factors.push({
            label: "Oldest profitable lots are available",
            detail: `${formatShareCount(profitableQty)} shares eligible, oldest lot ${oldest ? formatLotDate(oldest) : "missing date"}`,
            passes: profitableQty > 0.1,
          });
        }
        break;
      }
      if (score > 0) {
        factors.push({
          label: "Score < 70",
          detail: `${score.toFixed(0)}/100`,
          passes: score < 70,
        });
      }
      if (costBasis > stockLimit) {
        const moneyToFree = Math.max(0, costBasis - stockLimit);
        factors.push({
          label: "Cost basis above limit",
          detail: `${formatCurrency(costBasis)} > ${formatCurrency(stockLimit)}`,
          passes: costBasis > stockLimit,
        });
        factors.push({
          label: "Excess investment is significant (> Transaction limit)?",
          detail: `${formatCurrency(moneyToFree)} > ${formatCurrency(transactionLimit)}`,
          passes: moneyToFree > transactionLimit,
        });
        const gainNeeded = moneyToFree / 2;
        const gainTriggerPrice = quantity > 0 ? avgPrice + gainNeeded / quantity : 0;
        factors.push({
          label: "Unrealized gain sufficient to reduce",
          detail: `Gain ${formatCurrency(unrealizedGain)} vs needed ${formatCurrency(gainNeeded)}${gainTriggerPrice > 0 ? ` (triggers at ${formatCurrency(gainTriggerPrice)})` : ""}`,
          passes: unrealizedGain > gainNeeded,
        });
      }
      break;
    }
    default:
      break;
  }

  if (["BUY", "ADD", "WAIT_BUY", "WAIT_ADD"].includes(action)) {
    if (!isETF) {
      // Only show score factor if score > 0 (skip when no fundamentals available)
      if (score > 0) {
        factors.push({
          label: "Min Score > 50",
          detail: `${Math.round(score)}/100`,
          passes: score > 50,
        });
      }
      factors.push({
        label: "Expected return > 25%",
        detail: `${rec.expectedReturnPct.toFixed(1)}%`,
        passes: rec.expectedReturnPct > 25,
        usesManualProfitTarget: expectedReturnUsesManualProfitTarget(stock),
      });
      if (useAISentiment) {
        const lastUpdated = stock.aiSentimentLastUpdated ? new Date(stock.aiSentimentLastUpdated) : null;
        const isFresh = lastUpdated && (Date.now() - lastUpdated.getTime()) < (3 * 24 * 60 * 60 * 1000);
        
        let aiPass: boolean;
        let detail: string;
        
        if (aiScore != null && aiScore > 0) {
          if (isFresh) {
            // Fresh sentiment - apply normal gating
            aiPass = aiScore >= 50;
            detail = `${aiScore.toFixed(0)}/100 — ${sentimentLabelForScore(aiScore)}`;
          } else {
            // Stale sentiment - ignore for gating
            aiPass = true;
            const ageMs = lastUpdated ? Date.now() - lastUpdated.getTime() : Number.NaN;
            const age = Number.isFinite(ageMs) ? Math.floor(ageMs / (24 * 60 * 60 * 1000)) : null;
            detail = age == null
              ? `${aiScore.toFixed(0)}/100 — Updated time missing, not used`
              : `${aiScore.toFixed(0)}/100 — Stale (${age}d old), not used`;
          }
        } else {
          // No sentiment available
          aiPass = true;
          detail = "N/A — not blocking";
        }
        
        factors.push({
          label: "AI sentiment OK (≥ 50)",
          detail,
          passes: aiPass,
        });
      }
    }

    const maxHoldingLimit = 2 * stockLimit;
    factors.push({
      label: "Holding size within limits",
      detail: `Cost basis ${formatCurrency(costBasis)} | Stock limit ${formatCurrency(stockLimit)} | Max limit ${formatCurrency(maxHoldingLimit)}`,
      passes: costBasis < maxHoldingLimit,
    });
    const cashForShare = availableCash ?? 0;
    factors.push({
      label: "Cash for at least 1 share",
      detail: `Cash ${formatCurrency(cashForShare)} vs price ${formatCurrency(currentPrice)}`,
      passes: currentPrice > 0 && cashForShare >= currentPrice,
    });

    const washSaleInfo = getWashSaleInfo(stock);
    const allowsRetirementBuy =
      rec.comments.includes("Buy is allowed in a retirement account only") ||
      rec.comments.includes("You can still buy/add in a retirement account");
    const washPasses = skipWashSale || washSaleInfo.canBuy || allowsRetirementBuy;
    let washDetail = "No restriction active";
    if (skipWashSale) {
      washDetail = "Skipped";
    } else if (washSaleInfo.canBuy) {
      washDetail = "No restriction active";
    } else if (allowsRetirementBuy) {
      washDetail = `Flag on until ${washSaleInfo.restrictedUntil?.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) ?? "unknown"} — BUY/ADD still allowed in a retirement account`;
    } else {
      washDetail = `Restricted until ${washSaleInfo.restrictedUntil?.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) ?? "unknown"} — needs retirement cash for at least one share`;
    }
    factors.push({
      label: "Wash sale",
      detail: washDetail,
      passes: washPasses,
    });
  }

  if (["SELL", "REDUCE", "WAIT_REDUCE"].includes(action) && sellOnlyLongTermQualified && stock.quantity > 0) {
    if (action === "REDUCE" || action === "WAIT_REDUCE") {
      const reduceQty = estimateReduceQty(currentPrice, costBasis, stockLimit, transactionLimit, unrealizedGain);
      const coveredByRetirement = reduceQty > 1e-6 && retirementOpenQuantity(stock) + 1e-6 >= reduceQty;
      const passesLongTerm = passesLongTermCheckForReduce(stock, currentPrice, reduceQty, true);
      let detail: string;
      if (coveredByRetirement) {
        detail = "Reduce quantity available from retirement lots (no tax holding-period gate)";
      } else if (passesLongTerm) {
        detail = "Reduce quantity available from retirement lots, taxable lots at a loss, and/or long-term taxable lots";
      } else if (taxAwareEligibleReduceQuantity(stock, currentPrice) > 1e-6) {
        detail = "Trim would require short-term taxable gains; tax-aware REDUCE is waiting";
      } else {
        detail = "No tax-aware lots available for REDUCE (retirement, taxable loss, or long-term)";
      }
      factors.push({
        label: "Long-term sale qualified",
        detail,
        passes: passesLongTerm,
      });
    } else {
      const oldest = getOldestTaxableGainLotDate(stock, currentPrice);
      const passesLongTerm =
        oldest == null || isUnknownPurchaseDate(oldest)
          ? true
          : Date.now() - oldest.getTime() > 365 * DAY_MS;
      factors.push({
        label: "Long-term sale qualified",
        detail:
          oldest == null || isUnknownPurchaseDate(oldest)
            ? "No dated taxable gain lot available; gate not blocking"
            : passesLongTerm
              ? "Oldest taxable gain lot held more than 365 days"
              : "Oldest taxable gain lot held less than 365 days",
        passes: passesLongTerm,
      });
    }
  }

  const clampedRsiPeriod = Math.max(2, Math.min(30, rsiPeriod));
  const clampedOversoldThreshold = Math.max(10, Math.min(50, rsiOversoldThreshold));
  const clampedOverboughtThreshold = Math.max(50, Math.min(90, rsiOverboughtThreshold));
  const clampedHysteresisPoints = Math.max(0, Math.min(20, rsiHysteresisPoints));
  const clampedRsiMinRisingDays = Math.max(1, Math.min(5, rsiMinRisingDays));
  const rsiCloses = closesWithIntradayLivePoint(closes, currentPrice);
  const rsiCurrentValue = rsiSeries(rsiCloses, clampedRsiPeriod).at(-1);
  if (rsiCurrentValue != null) {
    const rsiGateEnabled = useRSIGating;
    if (rsiGateEnabled) {
      const buyReversalDetected = passesRSIReversalWithHysteresis(
        rsiCloses,
        clampedRsiPeriod,
        clampedOversoldThreshold,
        clampedHysteresisPoints,
        clampedRsiMinRisingDays
      );
      const sellReversalDetected = passesRSISellSignalWithHysteresis(
        rsiCloses,
        clampedRsiPeriod,
        clampedOverboughtThreshold,
        clampedHysteresisPoints,
        clampedRsiMinRisingDays
      );
      const isRSIBlockedForCurrentRecommendation = rec.comments.includes("RSI reversal gate active");
      const rsiValueText = rsiCurrentValue.toFixed(0);

      let statusLabel = `Non-blocking | RSI ${rsiValueText}`;
      let passesStatus = true;

      if (isRSIBlockedForCurrentRecommendation) {
        if (rsiCurrentValue < clampedOversoldThreshold) {
          statusLabel = `Blocking: Oversold, reversal pending | RSI ${rsiValueText}`;
        } else if (rsiCurrentValue > clampedOverboughtThreshold) {
          statusLabel = `Blocking: Overbought, reversal pending | RSI ${rsiValueText}`;
        } else {
          statusLabel = `Blocking: Wait for Reversal trend | RSI ${rsiValueText}`;
        }
        passesStatus = false;
      } else if (buyReversalDetected || sellReversalDetected) {
        statusLabel = `Reversal detected | RSI ${rsiValueText}`;
      } else if (rsiCurrentValue < clampedOversoldThreshold) {
        statusLabel = `Non-blocking: Oversold | RSI ${rsiValueText}`;
      } else if (rsiCurrentValue > clampedOverboughtThreshold) {
        statusLabel = `Non-blocking: Overbought | RSI ${rsiValueText}`;
      }

      factors.push({
        label: "Technical Analysis: RSI Gate",
        detail: statusLabel,
        passes: passesStatus,
      });
    }
  }

  return factors;
}

export function scoreBreakdownRows(stock: IosStockInput): {
  analystLine: string;
  analystPoints: string;
  capLine: string;
  capPoints: string;
  qualityPoints: string;
  groupQualityMetrics: boolean;
  qualityMetrics: Array<{ label: string; value: string; points: string }>;
} {
  if (stock.moatScore != null && Number.isFinite(stock.moatScore) && stock.isETF !== true) {
    const moat = Math.min(100, Math.max(0, stock.moatScore));
    let analystPoints = 0;
    const aa = stock.analystAvg?.trim();
    if (aa) {
      const rating = Number.parseFloat(aa);
      if (Number.isFinite(rating)) analystPoints = (rating / 5) * MOAT_ANALYST_WEIGHT;
    }
    const capScore = marketCapPoints(stock.marketCap, MOAT_CAP_WEIGHT);
    const moatPoints = (moat / 100) * MOAT_WEIGHT;
    const roePoints =
      stock.returnOnEquity != null && Number.isFinite(stock.returnOnEquity)
        ? roeNormalized(stock.returnOnEquity) * MOAT_ROE_WEIGHT
        : 0;
    const debtPoints =
      stock.debtToEquity != null && Number.isFinite(stock.debtToEquity) && stock.debtToEquity >= 0
        ? debtToEquityNormalized(stock.debtToEquity) * MOAT_DEBT_WEIGHT
        : 0;
    const peg = stock.peg ?? 0;
    const valuation = peg > 0 ? valuationRatio(peg, stock.trailingPE, stock.dividendYield, stock.payoutRatio) : null;
    const pegPoints = valuation ? pegNormalized(valuation.ratio) * MOAT_PEG_WEIGHT : 0;
    const upsidePct = moatPathUpsidePercent(stock);
    const upside = upsidePoints(stock);
    const qualityPoints = moatPoints + roePoints + debtPoints + pegPoints + upside;
    const mc = stock.marketCap;
    return {
      analystLine: aa ? `${aa}/5.0` : "—",
      analystPoints: `${analystPoints.toFixed(1)}/${MOAT_ANALYST_WEIGHT}`,
      capLine: mc != null && mc > 0 ? `$${(mc / 1_000_000_000).toFixed(2)}B` : "—",
      capPoints: `${capScore.toFixed(1)}/${MOAT_CAP_WEIGHT}`,
      qualityPoints: `${qualityPoints.toFixed(1)}/80`,
      groupQualityMetrics: false,
      qualityMetrics: [
        { label: "Moat", value: moat.toFixed(0), points: `${moatPoints.toFixed(1)}/${MOAT_WEIGHT}` },
        {
          label: "ROE",
          value:
            stock.returnOnEquity != null
              ? `${(stock.returnOnEquity > 2 ? stock.returnOnEquity : stock.returnOnEquity * 100).toFixed(1)}%`
              : "—",
          points: `${roePoints.toFixed(1)}/${MOAT_ROE_WEIGHT}`,
        },
        {
          label: "Debt/Equity",
          value:
            stock.debtToEquity != null
              ? `${((stock.debtToEquity > 1 ? stock.debtToEquity / 100 : stock.debtToEquity) * 100).toFixed(1)}%`
              : "—",
          points: `${debtPoints.toFixed(1)}/${MOAT_DEBT_WEIGHT}`,
        },
        {
          label: valuation?.label ?? "PEG",
          value: valuation ? valuation.ratio.toFixed(2) : "—",
          points: `${pegPoints.toFixed(1)}/${MOAT_PEG_WEIGHT}`,
        },
        {
          label: "Upside",
          value: `${(upsidePct ?? 0).toFixed(0)}%`,
          points: `${upside.toFixed(1)}/${MOAT_UPSIDE_WEIGHT}`,
        },
      ],
    };
  }
  const qualityItems: Array<{ label: string; value: string; normalized: number; share: number }> = [];
  if (!stock.isETF && stock.returnOnEquity != null && Number.isFinite(stock.returnOnEquity)) {
    const roe = stock.returnOnEquity;
    qualityItems.push({
      label: "ROE",
      value: `${((roe > 2 ? roe : roe * 100)).toFixed(1)}%`,
      normalized: roeNormalized(roe),
      share: QUALITY_ROE_SHARE,
    });
  }
  if (!stock.isETF && stock.debtToEquity != null && Number.isFinite(stock.debtToEquity) && stock.debtToEquity >= 0) {
    const ratio = stock.debtToEquity > 1 ? stock.debtToEquity / 100 : stock.debtToEquity;
    qualityItems.push({
      label: "Debt/Equity",
      value: `${(ratio * 100).toFixed(1)}%`,
      normalized: debtToEquityNormalized(stock.debtToEquity),
      share: QUALITY_DEBT_SHARE,
    });
  }
  if (!stock.isETF && stock.profitMargin != null && Number.isFinite(stock.profitMargin)) {
    const margin = stock.profitMargin;
    qualityItems.push({
      label: "Profit Margin",
      value: `${((margin > 2 || margin < -2 ? margin : margin * 100)).toFixed(1)}%`,
      normalized: marginNormalized(margin),
      share: QUALITY_MARGIN_SHARE,
    });
  }
  const peg = stock.peg ?? 0;
  if (!stock.isETF && peg > 0) {
    const valuation = valuationRatio(peg, stock.trailingPE, stock.dividendYield, stock.payoutRatio);
    qualityItems.push({
      label: valuation.label,
      value: valuation.ratio.toFixed(2),
      normalized: pegNormalized(valuation.ratio),
      share: QUALITY_PEG_SHARE,
    });
  }

  const hasQualityBucket = qualityItems.length > 0;
  const analystWeight = hasQualityBucket ? 25 : 60;
  const marketCapWeight = hasQualityBucket ? 15 : 40;
  const qualityWeight = hasQualityBucket ? 60 : 0;

  let analystPoints = 0;
  const aa = stock.analystAvg?.trim();
  if (aa) {
    const ar = parseFloat(aa);
    if (Number.isFinite(ar)) analystPoints = (ar / 5) * analystWeight;
  }

  let capScore = 0;
  const mc = stock.marketCap;
  if (mc != null && mc > 0) {
    if (mc >= 200_000_000_000) capScore = marketCapWeight;
    else if (mc >= 50_000_000_000) capScore = marketCapWeight * 0.75;
    else if (mc >= 10_000_000_000) capScore = marketCapWeight * 0.5;
    else if (mc >= 1_000_000_000) capScore = marketCapWeight * 0.25;
  }

  const qualityPoints =
    qualityWeight > 0 && qualityItems.length > 0
      ? weightedQualityNormalized(qualityItems) * qualityWeight
      : 0;

  const presentShareSum = qualityItems.reduce((sum, item) => sum + item.share, 0);
  const qualityMetrics = qualityItems.map((item) => {
    const maxPts = presentShareSum > 0 ? (item.share / presentShareSum) * qualityWeight : 0;
    const pts = item.normalized * maxPts;
    return {
      label: item.label,
      value: item.value,
      points: `${pts.toFixed(1)}/${maxPts.toFixed(1)}`,
    };
  });

  return {
    analystLine: aa ? `${aa}/5.0` : "—",
    analystPoints: `${analystPoints.toFixed(1)}/${analystWeight}`,
    capLine: mc != null && mc > 0 ? `$${(mc / 1_000_000_000).toFixed(2)}B` : "—",
    capPoints: `${capScore.toFixed(1)}/${marketCapWeight}`,
    qualityPoints: `${qualityPoints.toFixed(1)}/${qualityWeight || 40}`,
    groupQualityMetrics: true,
    qualityMetrics,
  };
}

export function scaledEntryShares(
  transactionLimit: number,
  priorPurchases: number,
  costBasis: number,
  stockLimit: number,
  price: number,
  escalating: boolean
): number {
  const factor = !escalating ? 1 : priorPurchases <= 0 ? 0.75 : priorPurchases === 1 ? 1 : 1.25;
  const room = Math.max(0, 2 * stockLimit - costBasis);
  const budget = Math.min(transactionLimit * factor, room);
  return Math.round(budget / Math.max(price, 0.0001));
}

/** Share of the add basis at which the next add triggers. It falls as purchases add up, faster for higher beta. */
export function rebuyPriceFactor(
  stock: Pick<IosStockInput, "beta" | "isETF">,
  dynamicFactor: number,
  numberPurchases: number
): number {
  const betaMultiplier = Math.max(0.5, stock.beta ?? (stock.isETF ? 1.25 : 1.75));
  const purchasePenalty = numberPurchases === 0 ? 0 : (2 * betaMultiplier * numberPurchases) / 100;
  const rawBuyFactor = 1 - dynamicFactor / 100 - purchasePenalty;
  return Math.max(0.1, rawBuyFactor);
}

/** The drop needed for the first add, with a "+" while later adds need a deeper one. */
export function formatRebuyDrop(stock: Pick<IosStockInput, "beta" | "isETF">, dynamicFactor: number): string {
  const first = rebuyPriceFactor(stock, dynamicFactor, 1);
  const grows = rebuyPriceFactor(stock, dynamicFactor, 2) < first;
  return `${Math.round((1 - first) * 100)}%${grows ? "+" : ""}`;
}

export function computeIosRecommendation(stock: IosStockInput, options: IosRecOptions = {}): IosRecOut {
  const {
    closes = [],
    etfProfitTargetPercent = 50,
    stockProfitTargetPercent = 50,
    skipWashSaleCheck = false,
    relaxScoreRequirement = false,
    useAISentiment = true,
    useRSIGating = true,
    rsiPeriod = 14,
    rsiOversoldThreshold = 30,
    rsiOverboughtThreshold = 70,
    rsiHysteresisPoints = 5,
    rsiMinRisingDays = 2,
    sellOnlyLongTermQualified = false,
    useTraderMode = false,
    availableCash,
    useMarketRegimeCashTilt = false,
    pauseBuysForOutlook = false,
    marketOutlookCashTargetPct,
    marketOutlookLabel,
    cashSharePct,
    retirementAvailableCash = 0,
    escalatingEntry = false,
  } = options;

  const currentPrice = stock.lastPrice ?? 0;
  const stockLimit = stock.stockLimit ?? 10000;
  const transactionLimit = stock.transactionLimit ?? 2500;
  const shortSMAPeriod = stock.shortSMA ?? 50;
  const dynamicFactor = stock.dynamicFactor ?? 20;

  if (currentPrice <= 0) {
    return {
      action: stock.quantity === 0 ? "WAIT_BUY" : "WAIT_ADD",
      comments: "Unable to fetch current price. Please try again later.",
      nextBuyPrice: 0,
      movingAvg: 0,
      expectedReturnPct: 0,
    };
  }

  let movingAvg: number;
  let actualSmaPeriod: number;
  const pre = stock.movingAvg;
  const today = localCalendarDay();
  const cachedForToday =
    pre != null &&
    pre > 0 &&
    stock.movingAvgPeriod === shortSMAPeriod &&
    stock.movingAvgComputedOn === today;
  const canComputePreferredSMA = closes.length >= shortSMAPeriod;

  if (canComputePreferredSMA) {
    movingAvg = sma(closes, shortSMAPeriod);
    actualSmaPeriod = shortSMAPeriod;
  } else if (cachedForToday) {
    movingAvg = pre;
    actualSmaPeriod = shortSMAPeriod;
  } else if (pre != null && pre > 0) {
    movingAvg = pre;
    actualSmaPeriod = shortSMAPeriod;
  } else {
    actualSmaPeriod = Math.max(1, Math.min(shortSMAPeriod, closes.length));
    movingAvg = sma(closes, actualSmaPeriod);
  }

  const numStock = stock.quantity;
  const avgPrice = stock.averageCost;

  let numberPurchases = 0;
  if (transactionLimit > 0 && numStock > 0) {
    numberPurchases = Math.round((numStock * avgPrice) / transactionLimit);
  }
  const buyFactorSMA = rebuyPriceFactor(stock, dynamicFactor, numberPurchases);

  const scoreForAddBasis = stock.score ?? 100;
  const addBasis = scoreForAddBasis < 90 && avgPrice > 0 ? avgPrice : movingAvg;
  const nextBuyPrice = numStock === 0 || avgPrice <= 0 ? movingAvg : addBasis * buyFactorSMA;

  const selectedTarget = selectedAnalystTarget(stock);
  let targetPrice: number | undefined;
  if (selectedTarget.value != null && selectedTarget.value > 0) {
    targetPrice = selectedTarget.value;
  } else if (stock.isETF) {
    const priceBase = avgPrice > 0 ? avgPrice : relaxScoreRequirement ? currentPrice : 0;
    targetPrice = priceBase > 0 ? priceBase * (1 + etfProfitTargetPercent / 100) : undefined;
  } else {
    const priceBase = avgPrice > 0 ? avgPrice : relaxScoreRequirement ? currentPrice : 0;
    targetPrice = priceBase > 0 ? priceBase * (1 + stockProfitTargetPercent / 100) : undefined;
  }

  const expectedReturnPct =
    targetPrice != null ? ((targetPrice - currentPrice) / Math.max(currentPrice, 0.0001)) * 100 : 0;

  const costBasis = numStock * avgPrice;
  const unrealizedGain = (currentPrice - avgPrice) * numStock;
  const reduceQty = estimateReduceQty(
    currentPrice,
    costBasis,
    stockLimit,
    transactionLimit,
    unrealizedGain
  );

  const metricScore = stock.score ?? 0;
  const washSaleInfo = skipWashSaleCheck ? null : getWashSaleInfo(stock);
  const shouldApplyAISentimentGate = useAISentiment && !relaxScoreRequirement && stock.isETF !== true;
  const rsiGateEnabled = useRSIGating;
  const rsiInputCloses = closesWithIntradayLivePoint(closes, currentPrice);
  const safeAvailableCash = availableCash == null ? Number.POSITIVE_INFINITY : Math.max(availableCash, 0);
  const hasCashForAtLeastOneShare = Math.floor(Math.min(transactionLimit, safeAvailableCash) / Math.max(currentPrice, 0.0001)) >= 1;
  const clampedRsiPeriod = Math.max(2, Math.min(30, rsiPeriod));
  const clampedOversoldThreshold = Math.max(10, Math.min(50, rsiOversoldThreshold));
  const clampedOverboughtThreshold = Math.max(50, Math.min(90, rsiOverboughtThreshold));
  const clampedHysteresisPoints = Math.max(0, Math.min(20, rsiHysteresisPoints));
  const clampedRsiMinRisingDays = Math.max(1, Math.min(5, rsiMinRisingDays));
  const maxAccumulationLimit = 2 * stockLimit;
  const enforceRSIGateForThisEntry = rsiGateEnabled && numStock > 0 && costBasis > stockLimit;

  let passesLongTermCheckForSell = true;
  if (sellOnlyLongTermQualified && numStock > 0) {
    const oldest = getOldestTaxableGainLotDate(stock, currentPrice);
    if (oldest != null && !isUnknownPurchaseDate(oldest)) {
      passesLongTermCheckForSell = Date.now() - oldest.getTime() > 365 * DAY_MS;
    }
  }
  const passesLongTermReduceGate = passesLongTermCheckForReduce(
    stock,
    currentPrice,
    reduceQty,
    sellOnlyLongTermQualified
  );

  // Guard: for non-ETF stocks, leftover-upside SELLs require a real analyst target.
  const hasDefinitiveTarget = (selectedTarget.value != null && selectedTarget.value > 0) || stock.isETF === true;

  // Trader mode only: live RSI is overbought and leftover upside is under 10% → full SELL.
  // Investor mode holds to analyst target. This uses the same overbought reading shown on
  // the RSI Gate factor, not the hysteresis reversal used for REDUCE.
  const priceAboveBuyQualifierSMA = movingAvg > 0 && currentPrice > movingAvg;
  if (useTraderMode && rsiGateEnabled && numStock > 0 && passesLongTermCheckForSell && hasDefinitiveTarget && priceAboveBuyQualifierSMA) {
    const currentRSI = rsiSeries(rsiInputCloses, clampedRsiPeriod).at(-1) ?? 0;
    if (currentRSI > clampedOverboughtThreshold && expectedReturnPct < 10) {
      return {
        action: "SELL",
        comments: `Trader mode: RSI is overbought (${currentRSI.toFixed(0)}/100) with only ${expectedReturnPct.toFixed(1)}% leftover upside — SELL to offload the full position.`,
        nextBuyPrice,
        movingAvg,
        expectedReturnPct,
      };
    }
  }

  if (numStock > 0 && rsiGateEnabled && currentPrice > avgPrice && passesLongTermReduceGate) {
    const passesRsiSell = passesRSISellSignalWithHysteresis(
      rsiInputCloses,
      clampedRsiPeriod,
      clampedOverboughtThreshold,
      clampedHysteresisPoints,
      clampedRsiMinRisingDays
    );
    if (passesRsiSell && reduceQty > 0 && (metricScore <= 0 || metricScore < 70)) {
      const currentRSI = rsiSeries(rsiInputCloses, clampedRsiPeriod).at(-1) ?? 50;
      return {
        action: "REDUCE",
        comments: `RSI overbought reversal (RSI: ${currentRSI.toFixed(0)}/100) — trim ${reduceQty.toFixed(0)} shares to lock in partial gains while keeping position for continued upside.`,
        nextBuyPrice,
        movingAvg,
        expectedReturnPct,
      };
    }
  }

  // Profit-protection exit (Trader mode only): lock gains during multi-signal weakness before analyst target is reached.
  // Guardrail: only trigger when current price is still above SMA.
  // Investor mode: skip this block entirely — hold until analyst target.
  if (useTraderMode && numStock > 0 && avgPrice > 0 && priceAboveBuyQualifierSMA && passesLongTermCheckForSell) {
    const unrealizedGainPct = ((currentPrice - avgPrice) / Math.max(avgPrice, 0.0001)) * 100;
    if (unrealizedGainPct >= 25) {
      const scoreWeakness = metricScore > 0 && metricScore < 50;

      const rsiValues = rsiSeries(rsiInputCloses, clampedRsiPeriod);
      const rsiWeakness = rsiValues.length >= 3
        && (rsiValues.at(-1) ?? 100) < 55
        && (rsiValues.at(-1) ?? 100) < (rsiValues.at(-2) ?? 100)
        && (rsiValues.at(-2) ?? 100) < (rsiValues.at(-3) ?? 100);

      let aiWeakness = false;
      if (shouldApplyAISentimentGate) {
        const ai = stock.aiSentimentScore;
        const lastUpdated = stock.aiSentimentLastUpdated ? new Date(stock.aiSentimentLastUpdated) : null;
        const isFresh = lastUpdated && (Date.now() - lastUpdated.getTime()) < (3 * 24 * 60 * 60 * 1000);
        aiWeakness = ai != null && ai > 0 && ai < 45 && Boolean(isFresh);
      }

      const weaknessCount = [scoreWeakness, rsiWeakness, aiWeakness].filter(Boolean).length;
      if (weaknessCount >= 3 && expectedReturnPct < 15) {
        return {
          action: "SELL",
          comments: `Profit protection: Unrealized gain is ${unrealizedGainPct.toFixed(1)}% with broad weakness (score/RSI/AI). Price remains above SMA, but momentum is deteriorating — SELL to lock in gains.`,
          nextBuyPrice,
          movingAvg,
          expectedReturnPct,
        };
      }
    }
  }

  // Guard: for non-ETF stocks, only trigger SELL when a real analyst target exists.
  // The fallback profit-% target drives expectedReturnPct display only, not a SELL signal,
  // to prevent false SELL flashes when analystTarget is temporarily missing during a refresh.
  if (numStock > 0 && targetPrice != null && currentPrice >= targetPrice && passesLongTermCheckForSell && hasDefinitiveTarget && expectedReturnPct < 15) {
    if (selectedTarget.tier === "low" && avgPrice > 0 && currentPrice < avgPrice) {
      return {
        action: "WAIT_ADD",
        comments:
          "Low analyst target reached for a weak-score setup, but current price is still below your average cost. Holding to avoid a loss-taking target exit.",
        nextBuyPrice,
        movingAvg,
        expectedReturnPct,
      };
    }
    // RSI gate: if overbought right now, defer SELL until RSI reverses
    if (rsiGateEnabled) {
      const currentRSI = rsiSeries(rsiInputCloses, clampedRsiPeriod).at(-1) ?? 0;
      if (currentRSI > clampedOverboughtThreshold) {
        return {
          action: "WAIT_ADD" as const,
          comments: `Target reached but RSI is overbought (${currentRSI.toFixed(0)}/100) — holding for RSI reversal confirmation before selling to avoid selling at momentum peak.`,
          nextBuyPrice,
          movingAvg,
          expectedReturnPct,
        };
      }
    }
    // AI Sentiment bullish gate — if sentiment is bullish (≥65) for a non-ETF, hold off selling;
    // recent positive news suggests potential upside beyond the current analyst target.
    // Only apply if sentiment is fresh (updated within last 3 days)
    if (shouldApplyAISentimentGate) {
      const ai = stock.aiSentimentScore;
      const lastUpdated = stock.aiSentimentLastUpdated ? new Date(stock.aiSentimentLastUpdated) : null;
      const isFresh = lastUpdated && (Date.now() - lastUpdated.getTime()) < (3 * 24 * 60 * 60 * 1000);
      
      if (ai != null && ai >= 65 && isFresh) {
        const label = ai >= 70 ? "Bullish" : "Mildly Bullish";
        return {
          action: "WAIT_ADD" as const,
          comments: `AI Sentiment is ${label} (${ai.toFixed(0)}/100) — holding position as recent news suggests potential upside beyond analyst target.`,
          nextBuyPrice,
          movingAvg,
          expectedReturnPct,
        };
      }
    }
    return {
      action: "SELL",
      comments: generateSellComment(stock, targetPrice),
      nextBuyPrice,
      movingAvg,
      expectedReturnPct,
    };
  }

  const gateReturnAndScore =
    relaxScoreRequirement || stock.isETF === true || (expectedReturnPct > 25 && (metricScore === 0 || metricScore > 50));

  if (
    currentPrice <= nextBuyPrice &&
    costBasis < maxAccumulationLimit &&
    currentPrice < transactionLimit &&
    hasCashForAtLeastOneShare &&
    gateReturnAndScore
  ) {
    if (enforceRSIGateForThisEntry) {
      const passesRSIGate = passesRSIReversalWithHysteresis(
        rsiInputCloses,
        clampedRsiPeriod,
        clampedOversoldThreshold,
        clampedHysteresisPoints,
        clampedRsiMinRisingDays
      );
      if (!passesRSIGate) {
        const currentRSI = rsiSeries(rsiInputCloses, clampedRsiPeriod).at(-1) ?? 0;
        return {
          action: "WAIT_ADD",
          comments:
            `RSI reversal gate active [RSI: ${currentRSI.toFixed(0)}/100]: wait for oversold momentum to reverse with hysteresis confirmation before buying.`,
          nextBuyPrice,
          movingAvg,
          expectedReturnPct,
        };
      }
    }

    let washSaleRetirementNote: string | undefined;
    let washSaleSuggestedShares: number | undefined;
    if (!skipWashSaleCheck) {
      const lossWindow = getRecentLossSaleWindow(stock);
      if (!lossWindow.canBuy) {
        const retirementShares = Math.floor(
          Math.min(transactionLimit, Math.max(retirementAvailableCash, 0)) / Math.max(currentPrice, 0.0001)
        );
        const taxableBlocked = Boolean(washSaleInfo && !washSaleInfo.canBuy);
        if (taxableBlocked && retirementShares < 1) {
          return {
            action: numStock === 0 ? "WAIT_BUY" : "WAIT_ADD",
            comments: washSaleNeedsRetirementCashComment(lossWindow),
            nextBuyPrice,
            movingAvg,
            expectedReturnPct,
          };
        }
        if (taxableBlocked && retirementShares >= 1) {
          washSaleSuggestedShares = retirementShares;
        }
        washSaleRetirementNote = washSaleAllowsRetirementPurchaseComment(lossWindow);
      }
    }

    if (shouldApplyAISentimentGate) {
      const ai = stock.aiSentimentScore;
      const lastUpdated = stock.aiSentimentLastUpdated ? new Date(stock.aiSentimentLastUpdated) : null;
      const isFresh = lastUpdated && (Date.now() - lastUpdated.getTime()) < (3 * 24 * 60 * 60 * 1000);
      
      if (ai != null && ai > 0 && ai < 50 && isFresh) {
        const label = ai < 30 ? "Bearish" : ai < 45 ? "Mildly Bearish" : "Cautious";
        return {
          action: numStock === 0 ? "WAIT_BUY" : "WAIT_ADD",
          comments: `AI Sentiment (latest news digest) is ${label} (${ai.toFixed(0)}/100) — overriding buy recommendation`,
          nextBuyPrice,
          movingAvg,
          expectedReturnPct,
        };
      }
    }

    if (
      useMarketRegimeCashTilt &&
      pauseBuysForOutlook &&
      marketOutlookLabel &&
      marketOutlookCashTargetPct != null &&
      (cashSharePct ?? 100) + 0.5 < marketOutlookCashTargetPct
    ) {
      return {
        action: numStock === 0 ? "WAIT_BUY" : "WAIT_ADD",
        comments: `Market outlook is ${marketOutlookLabel}. Cash equivalents are ${(cashSharePct ?? 0).toFixed(0)}% and the target is ${marketOutlookCashTargetPct.toFixed(0)}%, so new buys are paused for now.`,
        nextBuyPrice,
        movingAvg,
        expectedReturnPct,
      };
    }

    const withWashSaleNote = (comment: string) =>
      washSaleRetirementNote ? `${comment} ${washSaleRetirementNote}` : comment;

    if (numStock === 0) {
      const suggestedShares = washSaleSuggestedShares ?? scaledEntryShares(transactionLimit, numberPurchases, costBasis, stockLimit, currentPrice, escalatingEntry || stock.isETF === true || stock.includeInShortlist === true);
      return {
        action: "BUY",
          comments: withWashSaleNote(`Buy ${suggestedShares.toFixed(0)} stocks. Current price is below ${actualSmaPeriod.toFixed(0)} day moving avg ${formatCurrency(movingAvg)}`),
        nextBuyPrice,
        movingAvg,
        expectedReturnPct,
      };
    }

    if (metricScore > 0 && metricScore < 50) {
      return {
        action: "WAIT_ADD",
        comments: withWashSaleNote(`Score ${metricScore.toFixed(0)}/100 below threshold (50) for adding to position. Wait for improvement.`),
        nextBuyPrice,
        movingAvg,
        expectedReturnPct,
      };
    }

    const addQty = washSaleSuggestedShares ?? scaledEntryShares(transactionLimit, numberPurchases, costBasis, stockLimit, currentPrice, escalatingEntry || stock.isETF === true || stock.includeInShortlist === true);
    return {
      action: "ADD",
      comments: withWashSaleNote(`Add ${addQty.toFixed(0)} stocks. Current price is below next target buy price ${formatCurrency(nextBuyPrice)}`),
      nextBuyPrice,
      movingAvg,
      expectedReturnPct,
    };
  }

  if (numStock > 0 && costBasis > stockLimit && reduceQty > 0 && passesLongTermReduceGate) {
    if (metricScore > 0 && metricScore >= 70) {
      return {
        action: "WAIT_REDUCE",
        comments: `Score ${metricScore.toFixed(0)}/100 is not below the 70 threshold for reducing. Waiting for stronger weakness before trimming.`,
        nextBuyPrice,
        movingAvg,
        expectedReturnPct,
      };
    }
    return {
      action: "REDUCE",
      comments: generateReduceComment(stock, reduceQty, sellOnlyLongTermQualified),
      nextBuyPrice,
      movingAvg,
      expectedReturnPct,
    };
  }

  if (numStock === 0) {
    const blockers: string[] = [];
    if (currentPrice > nextBuyPrice) {
      blockers.push(`price is above ${actualSmaPeriod.toFixed(0)}-day moving average (${formatCurrency(movingAvg)})`);
    }
    if (stock.isETF !== true && !relaxScoreRequirement) {
      if (expectedReturnPct <= 25) {
        blockers.push(`expected return ${expectedReturnPct.toFixed(2)}% is at/below 25% minimum`);
      }
      if (metricScore > 0 && metricScore <= 50) {
        blockers.push(`score ${metricScore.toFixed(0)}/100 is at/below 50 minimum`);
      }
    }
    if (currentPrice >= transactionLimit) {
      blockers.push(`share price exceeds per-trade limit (${formatCurrency(transactionLimit)})`);
    }
    if (!hasCashForAtLeastOneShare) {
      blockers.push(`available cash (${formatCurrency(safeAvailableCash)}) is below current share price (${formatCurrency(currentPrice)})`);
    }
    return {
      action: "WAIT_BUY",
      comments:
        blockers.length === 0
          ? `Waiting for entry conditions to align. Next buy trigger: ${formatCurrency(nextBuyPrice)}.`
          : `WAIT due to: ${blockers.join("; ")}.`,
      nextBuyPrice,
      movingAvg,
      expectedReturnPct,
    };
  }

  if (costBasis >= maxAccumulationLimit) {
    return {
      action: "WAIT_REDUCE",
      comments: "Position at 2× Stock Limit cap — no more adding. Reduce triggers when unrealized gains exceed the over-limit exposure.",
      nextBuyPrice,
      movingAvg,
      expectedReturnPct,
    };
  }

  if (costBasis > stockLimit) {
    const blockers: string[] = [];
    if (reduceQty <= 0) {
      blockers.push("unrealized gain is not yet sufficient for a trim");
    }
    if (!passesLongTermReduceGate) {
      blockers.push("long-term tax holding-period rule not yet met");
    }

    return {
      action: "WAIT_REDUCE",
      comments:
        blockers.length === 0
          ? "Position is above stock limit; monitoring for REDUCE trigger now. ADD can still trigger on deeper pullbacks while position remains below 2× stock limit."
          : `Position is above stock limit. Waiting to REDUCE when triggers align: ${blockers.join("; ")}. ADD can still trigger on deeper pullbacks while below 2× stock limit.`,
      nextBuyPrice,
      movingAvg,
      expectedReturnPct,
    };
  }

  if (!hasCashForAtLeastOneShare) {
    return {
      action: "WAIT_ADD",
      comments: `Insufficient available cash (${formatCurrency(safeAvailableCash)}) to add at least 1 share at current price (${formatCurrency(currentPrice)}).`,
      nextBuyPrice,
      movingAvg,
      expectedReturnPct,
    };
  }

  const addBlockers: string[] = [];
  if (currentPrice > nextBuyPrice) {
    addBlockers.push(`price ${formatCurrency(currentPrice)} is above next buy target ${formatCurrency(nextBuyPrice)}`);
  }
  if (stock.isETF !== true && !relaxScoreRequirement) {
    if (expectedReturnPct <= 25) {
      addBlockers.push(`leftover upside ${expectedReturnPct.toFixed(1)}% is at/below 25% minimum`);
    }
    if (metricScore > 0 && metricScore <= 50) {
      addBlockers.push(`score ${metricScore.toFixed(0)}/100 is at/below 50 minimum`);
    }
  }
  if (currentPrice >= transactionLimit) {
    addBlockers.push(`share price exceeds per-trade limit (${formatCurrency(transactionLimit)})`);
  }

  return {
    action: "WAIT_ADD",
    comments:
      addBlockers.length === 0
        ? `Waiting for add conditions to align. Next buy trigger: ${formatCurrency(nextBuyPrice)}.`
        : `WAIT to ADD due to: ${addBlockers.join("; ")}.`,
    nextBuyPrice,
    movingAvg,
    expectedReturnPct,
  };
}
