/** Latest index quotes from the shared stock price fetch. Not portfolio holdings. */

import { supplementalFetchEtDay } from "@/lib/ticker-direct-hydration";

const STORAGE_KEY = "stocks-pm-shared-index-quotes";
const SUPPLEMENTAL_KEY = "stocks-pm-supplemental-day-pull";
const TICKER_KEY = "stocks-pm-ticker-day-pull";
const SUPPLEMENTAL_RETRY_MS = 60 * 60 * 1000;

type SupplementalRecord = { day: string; success: boolean; failedAt: number; retries: number };

export const DAILY_INDEX_SYMBOLS = ["SPY", "IWM"] as const;

type Quote = { price: number; dailyChangePercent: number };

function normalize(symbol: string): string {
  return symbol.trim().toUpperCase();
}

function readQuotes(): Record<string, Quote> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, Quote>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function tickerQuoteToday(symbol: string): Quote | null {
  const quote = readQuotes()[normalize(symbol)];
  if (!quote || !(quote.price > 0)) return null;
  return quote;
}

export function isIndexSymbol(symbol: string): boolean {
  return (DAILY_INDEX_SYMBOLS as readonly string[]).includes(normalize(symbol));
}

/** Stock symbols plus the indexes the UI shows, for one shared price request. Indexes come first so they stay in the same batch. */
export function withIndexSymbols(symbols: string[]): string[] {
  const stocks = [...new Set(symbols.map(normalize).filter(Boolean))];
  const indexes = DAILY_INDEX_SYMBOLS.filter((symbol) => !stocks.includes(symbol));
  return [...indexes, ...stocks];
}

function readSupplemental(): Record<string, SupplementalRecord> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(SUPPLEMENTAL_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, SupplementalRecord>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeSupplemental(records: Record<string, SupplementalRecord>) {
  if (typeof window === "undefined") return;
  localStorage.setItem(SUPPLEMENTAL_KEY, JSON.stringify(records));
}

function readTicker(): Record<string, SupplementalRecord> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(TICKER_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, SupplementalRecord>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeTicker(records: Record<string, SupplementalRecord>) {
  if (typeof window === "undefined") return;
  localStorage.setItem(TICKER_KEY, JSON.stringify(records));
}

/** Leftover price-day stamp. Refresh no longer gates current price, daily change, or SPY/IWM quotes on it. */
export function tickerDue(symbol: string): boolean {
  const record = readTicker()[normalize(symbol)];
  const day = supplementalFetchEtDay();
  if (!record || record.day !== day) return true;
  if (record.success) return false;
  if (record.retries >= 1) return false;
  if (!(record.failedAt > 0)) return true;
  return Date.now() - record.failedAt >= SUPPLEMENTAL_RETRY_MS;
}

export function noteTickerAttempts(symbols: string[]) {
  const day = supplementalFetchEtDay();
  const now = Date.now();
  const records = readTicker();
  for (const symbol of symbols) {
    const upper = normalize(symbol);
    const record = records[upper];
    if (record && record.day === day && !record.success) {
      records[upper] = { day, success: false, failedAt: now, retries: 1 };
    } else if (!record || record.day !== day || !record.success) {
      records[upper] = { day, success: false, failedAt: now, retries: 0 };
    }
  }
  writeTicker(records);
}

export function recordTickerSuccess(symbols: string[]) {
  const day = supplementalFetchEtDay();
  const records = readTicker();
  for (const symbol of symbols) {
    const upper = normalize(symbol);
    records[upper] = { day, success: true, failedAt: 0, retries: records[upper]?.retries ?? 0 };
  }
  writeTicker(records);
}

export function nextTickerRetryAt(symbols: string[]): number | null {
  const day = supplementalFetchEtDay();
  const records = readTicker();
  let earliest: number | null = null;
  for (const symbol of symbols) {
    const record = records[normalize(symbol)];
    if (!record || record.day !== day || record.success || record.retries !== 0 || !(record.failedAt > 0)) continue;
    const due = record.failedAt + SUPPLEMENTAL_RETRY_MS;
    if (earliest == null || due < earliest) earliest = due;
  }
  return earliest;
}

/** Supplemental fundamentals and sentiment stay once per Eastern day on this device. A failed or empty pull may retry once, after at least one hour. */
export function supplementalDue(symbol: string, fetchedOn?: string): boolean {
  const upper = normalize(symbol);
  const day = supplementalFetchEtDay();
  const records = readSupplemental();
  if (fetchedOn === day) {
    records[upper] = { day, success: true, failedAt: 0, retries: records[upper]?.retries ?? 0 };
    writeSupplemental(records);
    return false;
  }
  const record = records[upper];
  if (!record || record.day !== day) return true;
  if (record.success) return false;
  if (record.retries >= 1) return false;
  if (!(record.failedAt > 0)) return true;
  return Date.now() - record.failedAt >= SUPPLEMENTAL_RETRY_MS;
}

export function noteSupplementalAttempts(symbols: string[]) {
  const day = supplementalFetchEtDay();
  const now = Date.now();
  const records = readSupplemental();
  for (const symbol of symbols) {
    const upper = normalize(symbol);
    const record = records[upper];
    if (record && record.day === day && !record.success) {
      records[upper] = { day, success: false, failedAt: now, retries: 1 };
    } else if (!record || record.day !== day || !record.success) {
      records[upper] = { day, success: false, failedAt: now, retries: 0 };
    }
  }
  writeSupplemental(records);
}

export function recordSupplementalSuccess(symbols: string[]) {
  const day = supplementalFetchEtDay();
  const records = readSupplemental();
  for (const symbol of symbols) {
    const upper = normalize(symbol);
    records[upper] = { day, success: true, failedAt: 0, retries: records[upper]?.retries ?? 0 };
  }
  writeSupplemental(records);
}

export function nextSupplementalRetryAt(symbols: string[]): number | null {
  const day = supplementalFetchEtDay();
  const records = readSupplemental();
  let earliest: number | null = null;
  for (const symbol of symbols) {
    const record = records[normalize(symbol)];
    if (!record || record.day !== day || record.success || record.retries !== 0 || !(record.failedAt > 0)) continue;
    const due = record.failedAt + SUPPLEMENTAL_RETRY_MS;
    if (earliest == null || due < earliest) earliest = due;
  }
  return earliest;
}

export function recordIndexQuotes(prices: Record<string, { last_price?: number | null; daily_pct_change?: number | null }>) {
  if (typeof window === "undefined") return;
  const stored = readQuotes();
  let changed = false;
  for (const [rawSymbol, row] of Object.entries(prices)) {
    const symbol = normalize(rawSymbol);
    const price = Number(row?.last_price);
    if (!symbol || !Number.isFinite(price) || price <= 0) continue;
    const change = Number(row?.daily_pct_change);
    stored[symbol] = { price, dailyChangePercent: Number.isFinite(change) ? change : 0 };
    changed = true;
  }
  if (changed) localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
}
