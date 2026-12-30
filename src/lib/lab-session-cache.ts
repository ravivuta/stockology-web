"use client";

import { loadHistoricalPayloadForSymbol } from "@/lib/historical-price-client";
import { postgrestEqValue, postgrestInList } from "@/lib/postgrest-symbol";
import type { PricePoint } from "@/lib/stock-chart";
import { createClient, hasSupabaseConfig } from "@/lib/supabase/client";
import type { StockHolding } from "@/store/portfolioStore";

const PRICE_PREFIX = "stockology-lab-prices:";
const FUND_PREFIX = "stockology-lab-fundamentals:";

export type LabFundamentals = {
  marketCap?: number;
  beta?: number;
  isETF?: boolean;
  peg?: number;
  analystAvg?: string;
  analystTarget?: number;
  analystTargetLow?: number;
  analystTargetMedian?: number;
  analystTargetHigh?: number;
  analystTargetMean?: number;
  trailingPE?: number;
  returnOnEquity?: number;
  profitMargin?: number;
  debtToEquity?: number;
  moatScore?: number;
  dividendYield?: number;
  payoutRatio?: number;
  sentimentScore?: number | null;
  /** Full ticker and sentiment read. A size-only lookup leaves this unset. */
  complete?: boolean;
  name?: string;
};

const prices = new Map<string, { points: PricePoint[]; days: number }>();
const fundamentals = new Map<string, LabFundamentals>();

function normalize(symbol: string): string {
  return symbol.trim().toUpperCase();
}

function readSession<T>(key: string): T | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeSession(key: string, value: unknown) {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // The in-memory copy still lasts until this tab is closed.
  }
}

function cachedPrices(symbol: string): { points: PricePoint[]; days: number } | null {
  const hit = prices.get(symbol);
  if (hit) return hit;
  const stored = readSession<{ points: PricePoint[]; days: number }>(PRICE_PREFIX + symbol);
  if (stored?.points?.length) prices.set(symbol, stored);
  return stored?.points?.length ? stored : null;
}

/** Lab closes for this browser tab. A later Lab load reuses them and does not query Supabase. */
export async function loadLabPrices(symbol: string, days: number): Promise<PricePoint[]> {
  const normalized = normalize(symbol);
  if (!normalized) return [];
  const cached = cachedPrices(normalized);
  if (cached && (cached.days >= days || cached.points.length < cached.days)) return cached.points.slice(-days);

  if (!hasSupabaseConfig()) return cached?.points ?? [];
  const points = await loadHistoricalPayloadForSymbol(normalized, days);
  if (points.length >= (cached?.points.length ?? 0)) {
    const entry = { points, days };
    prices.set(normalized, entry);
    writeSession(PRICE_PREFIX + normalized, entry);
    return points.slice(-days);
  }
  return cached ? cached.points.slice(-days) : points;
}

export async function loadLabPricesBySymbol(symbols: string[], days: number): Promise<Record<string, PricePoint[]>> {
  const unique = [...new Set(symbols.map(normalize).filter(Boolean))];
  const entries = await Promise.all(unique.map(async (symbol) => [symbol, await loadLabPrices(symbol, days)] as const));
  return Object.fromEntries(entries.filter(([, points]) => points.length > 0));
}

function cachedFundamentals(symbol: string): LabFundamentals | null {
  const hit = fundamentals.get(symbol);
  if (hit) return hit;
  const stored = readSession<LabFundamentals>(FUND_PREFIX + symbol);
  if (stored) fundamentals.set(symbol, stored);
  return stored;
}

function numberOrUndefined(value: unknown): number | undefined {
  if (value == null || value === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

/** Fundamentals and AI sentiment for Lab symbols, kept for this browser tab. */
export async function loadLabFundamentals(symbols: string[]): Promise<Record<string, LabFundamentals>> {
  const unique = [...new Set(symbols.map(normalize).filter(Boolean))];
  const out: Record<string, LabFundamentals> = {};
  const missing: string[] = [];
  for (const symbol of unique) {
    const cached = cachedFundamentals(symbol);
    if (cached?.complete) out[symbol] = cached;
    else missing.push(symbol);
  }
  if (missing.length === 0 || !hasSupabaseConfig()) return out;

  const supabase = createClient();
  const [{ data: rows, error: tickerError }, { data: sentimentRows, error: sentimentError }] = await Promise.all([
    supabase
      .from("ticker_data")
      .select(
        "symbol, company_name, market_cap, beta, is_etf, peg_ratio, analyst_average, analyst_target, analyst_target_low, analyst_target_median, analyst_target_high, analyst_target_mean, trailing_pe, return_on_equity, profit_margin, debt_to_equity, moat_score, dividend_yield, payout_ratio",
      )
      .filter("symbol", "in", postgrestInList(missing)),
    supabase.from("ai_sentiment_scores").select("symbol, sentiment_score").filter("symbol", "in", postgrestInList(missing)),
  ]);
  if (tickerError || sentimentError) return out;
  const sentiment = new Map((sentimentRows ?? []).map((row) => [String(row.symbol).toUpperCase(), row.sentiment_score]));
  const bySymbol = new Map((rows ?? []).map((row) => [String(row.symbol).toUpperCase(), row]));
  for (const symbol of missing) {
    const row = bySymbol.get(symbol);
    const score = sentiment.get(symbol);
    const item: LabFundamentals = {
      marketCap: numberOrUndefined(row?.market_cap),
      beta: numberOrUndefined(row?.beta),
      isETF: row?.is_etf == null ? undefined : Boolean(row.is_etf),
      peg: numberOrUndefined(row?.peg_ratio),
      analystAvg: row?.analyst_average != null ? String(row.analyst_average) : undefined,
      analystTarget: numberOrUndefined(row?.analyst_target),
      analystTargetLow: numberOrUndefined(row?.analyst_target_low),
      analystTargetMedian: numberOrUndefined(row?.analyst_target_median),
      analystTargetHigh: numberOrUndefined(row?.analyst_target_high),
      analystTargetMean: numberOrUndefined(row?.analyst_target_mean),
      trailingPE: numberOrUndefined(row?.trailing_pe),
      returnOnEquity: numberOrUndefined(row?.return_on_equity),
      profitMargin: numberOrUndefined(row?.profit_margin),
      debtToEquity: numberOrUndefined(row?.debt_to_equity),
      moatScore: numberOrUndefined(row?.moat_score),
      dividendYield: numberOrUndefined(row?.dividend_yield),
      payoutRatio: numberOrUndefined(row?.payout_ratio),
      sentimentScore: score == null ? null : numberOrUndefined(score) ?? null,
      complete: true,
      name: row?.company_name != null ? String(row.company_name) : undefined,
    };
    fundamentals.set(symbol, item);
    writeSession(FUND_PREFIX + symbol, item);
    out[symbol] = item;
  }
  return out;
}

export async function loadLabSymbolProfile(symbol: string): Promise<LabFundamentals | null> {
  const normalized = normalize(symbol);
  if (!normalized) return null;
  const cached = cachedFundamentals(normalized);
  if (cached) return cached;
  if (typeof window === "undefined") return null;
  if (!hasSupabaseConfig()) return null;
  const supabase = createClient();
  const { data } = await supabase
    .from("ticker_data")
    .select("market_cap, beta, is_etf")
    .filter("symbol", "eq", postgrestEqValue(normalized))
    .maybeSingle();
  const item: LabFundamentals = {
    marketCap: numberOrUndefined(data?.market_cap),
    beta: numberOrUndefined(data?.beta),
    isETF: data?.is_etf === true,
  };
  fundamentals.set(normalized, item);
  writeSession(FUND_PREFIX + normalized, item);
  return item;
}

/** Fills gaps on a Lab stock from the session fundamentals, without replacing values the watchlist already has. */
export function applyLabFundamentals(stock: StockHolding, fund: LabFundamentals | undefined): StockHolding {
  if (!fund) return stock;
  return {
    ...stock,
    name: stock.name || fund.name,
    marketCap: stock.marketCap ?? fund.marketCap,
    beta: stock.beta ?? fund.beta,
    isETF: stock.isETF ?? fund.isETF,
    peg: stock.peg ?? fund.peg,
    analystAvg: stock.analystAvg ?? fund.analystAvg,
    analystTarget: stock.analystTarget ?? fund.analystTarget,
    analystTargetLow: stock.analystTargetLow ?? fund.analystTargetLow,
    analystTargetMedian: stock.analystTargetMedian ?? fund.analystTargetMedian,
    analystTargetHigh: stock.analystTargetHigh ?? fund.analystTargetHigh,
    analystTargetMean: stock.analystTargetMean ?? fund.analystTargetMean,
    trailingPE: stock.trailingPE ?? fund.trailingPE,
    returnOnEquity: stock.returnOnEquity ?? fund.returnOnEquity,
    profitMargin: stock.profitMargin ?? fund.profitMargin,
    debtToEquity: stock.debtToEquity ?? fund.debtToEquity,
    moatScore: stock.moatScore ?? fund.moatScore,
    dividendYield: stock.dividendYield ?? fund.dividendYield,
    payoutRatio: stock.payoutRatio ?? fund.payoutRatio,
    aiSentimentScore: stock.aiSentimentScore ?? fund.sentimentScore ?? undefined,
  };
}
