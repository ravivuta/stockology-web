import type { SupabaseClient } from "@supabase/supabase-js";
import { postgrestInList } from "@/lib/postgrest-symbol";
import { parseStockPeg } from "@/lib/stock-metric-parse";
import type { StockHolding } from "@/store/portfolioStore";

/** Same shape as fetch-ticker-data `prices[sym]` for {@link mapPriceRowToPatch}. */
export type TickerHydrationPriceRow = {
  symbol?: string;
  last_price?: number;
  daily_pct_change?: number;
  last_updated?: string | null;
  analyst_target?: number | null;
  analyst_target_low?: number | null;
  analyst_target_median?: number | null;
  analyst_target_high?: number | null;
  analyst_target_mean?: number | null;
  analyst_average?: number | string | null;
  market_cap?: number | null;
  peg_ratio?: number | null;
  return_on_equity?: number | null;
  profit_margin?: number | null;
  moat_score?: number | null;
  trailing_pe?: number | null;
  debt_to_equity?: number | null;
  dividend_yield?: number | null;
  payout_ratio?: number | null;
  beta?: number | null;
  company_name?: string | null;
  is_etf?: boolean | null;
  sector?: string | null;
  sync_skip?: boolean | null;
};

export type TickerHydrationSentimentRow = {
  sentiment_score: number;
  last_updated?: string;
};

export function supplementalFetchEtDay(date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function mapTickerHydrationPriceRowToPatch(
  p: TickerHydrationPriceRow,
  sentiment?: TickerHydrationSentimentRow | null
): Partial<StockHolding> {
  const patch: Partial<StockHolding> = {};
  const validPrice = p.last_price != null && Number.isFinite(Number(p.last_price)) && Number(p.last_price) > 0;
  if (validPrice) {
    patch.lastPrice = Number(p.last_price);
  }
  if (validPrice && p.daily_pct_change != null && Number.isFinite(Number(p.daily_pct_change))) {
    patch.dailyChangePercent = Number(p.daily_pct_change);
  } else if (validPrice) {
    patch.dailyChangePercent = 0;
  }
  if (typeof p.company_name === "string" && p.company_name.trim()) {
    patch.name = p.company_name.trim();
  }
  if (p.analyst_target != null) {
    const target = Number(p.analyst_target);
    if (Number.isFinite(target) && target > 0) patch.analystTarget = target;
  }
  if (p.analyst_target_low != null) {
    const value = Number(p.analyst_target_low);
    if (Number.isFinite(value) && value > 0) patch.analystTargetLow = value;
  }
  if (p.analyst_target_median != null) {
    const value = Number(p.analyst_target_median);
    if (Number.isFinite(value) && value > 0) patch.analystTargetMedian = value;
  }
  if (p.analyst_target_high != null) {
    const value = Number(p.analyst_target_high);
    if (Number.isFinite(value) && value > 0) patch.analystTargetHigh = value;
  }
  if (p.analyst_target_mean != null) {
    const value = Number(p.analyst_target_mean);
    if (Number.isFinite(value) && value > 0) patch.analystTargetMean = value;
  }
  const analystAverage = p.analyst_average;
  if (analystAverage != null) {
    if (typeof analystAverage === "number" && Number.isFinite(analystAverage)) {
      patch.analystAvg = analystAverage.toFixed(2);
    } else if (typeof analystAverage === "string" && analystAverage.trim()) {
      const parsed = parseFloat(analystAverage);
      patch.analystAvg = Number.isFinite(parsed) ? parsed.toFixed(2) : analystAverage.trim();
    }
  }
  if (p.market_cap != null) {
    const marketCap = Number(p.market_cap);
    if (Number.isFinite(marketCap) && marketCap > 0) patch.marketCap = marketCap;
  }
  const peg = parseStockPeg(p.peg_ratio);
  if (peg !== undefined) patch.peg = peg;
  if (p.return_on_equity != null) {
    const roe = Number(p.return_on_equity);
    if (Number.isFinite(roe)) patch.returnOnEquity = roe;
  }
  if (p.moat_score != null) {
    const moat = Number(p.moat_score);
    if (Number.isFinite(moat)) patch.moatScore = moat;
  }
  if (p.profit_margin != null) {
    const margin = Number(p.profit_margin);
    if (Number.isFinite(margin)) patch.profitMargin = margin;
  }
  if (p.trailing_pe != null) {
    const trailingPe = Number(p.trailing_pe);
    if (Number.isFinite(trailingPe) && trailingPe > 0) patch.trailingPE = trailingPe;
  }
  if (p.debt_to_equity != null) {
    const debtToEquity = Number(p.debt_to_equity);
    if (Number.isFinite(debtToEquity) && debtToEquity >= 0) patch.debtToEquity = debtToEquity;
  }
  if (p.dividend_yield != null) {
    const dividendYield = Number(p.dividend_yield);
    if (Number.isFinite(dividendYield) && dividendYield > 0) patch.dividendYield = dividendYield;
    else patch.dividendYield = null;
  } else if (Object.prototype.hasOwnProperty.call(p, "dividend_yield")) {
    patch.dividendYield = null;
  }
  if (p.payout_ratio != null) {
    const payoutRatio = Number(p.payout_ratio);
    if (Number.isFinite(payoutRatio) && payoutRatio >= 0) patch.payoutRatio = payoutRatio;
    else patch.payoutRatio = null;
  } else if (Object.prototype.hasOwnProperty.call(p, "payout_ratio")) {
    patch.payoutRatio = null;
  }
  if (p.beta != null) {
    const beta = Number(p.beta);
    if (Number.isFinite(beta)) patch.beta = beta;
  }
  if (p.is_etf === true) patch.isETF = true;
  else if (p.is_etf === false) patch.isETF = false;
  if (p.sync_skip === true) patch.syncSkip = true;
  else if (p.sync_skip === false) patch.syncSkip = false;
  if (typeof p.sector === "string" && p.sector.trim()) {
    patch.sector = p.sector.trim();
  }
  if (sentiment?.sentiment_score != null && Number.isFinite(Number(sentiment.sentiment_score))) {
    patch.aiSentimentScore = Number(sentiment.sentiment_score);
  }
  if (sentiment?.last_updated) {
    patch.aiSentimentLastUpdated = sentiment.last_updated;
  }
  return patch;
}

export async function fetchSectorsBySymbol(
  supabase: SupabaseClient,
  symbols: string[]
): Promise<Record<string, string>> {
  const upper = [...new Set(symbols.map((s) => s.trim().toUpperCase()))].filter(Boolean);
  const out: Record<string, string> = {};
  if (upper.length === 0) return out;

  const tickerRes = await supabase
    .from("ticker_data")
    .select("symbol, sector")
    .filter("symbol", "in", postgrestInList(upper));
  if (!tickerRes.error) {
    for (const row of (tickerRes.data ?? []) as Array<{ symbol?: string; sector?: string | null }>) {
      const symbol = String(row.symbol ?? "").trim().toUpperCase();
      const sector = typeof row.sector === "string" ? row.sector.trim() : "";
      if (symbol && sector) out[symbol] = sector;
    }
  }

  const missing = upper.filter((symbol) => !out[symbol]);
  if (missing.length === 0) return out;

  const profileRes = await supabase
    .from("stock_event_profiles")
    .select("symbol, sector")
    .filter("symbol", "in", postgrestInList(missing));
  if (profileRes.error) return out;
  for (const row of (profileRes.data ?? []) as Array<{ symbol?: string; sector?: string | null }>) {
    const symbol = String(row.symbol ?? "").trim().toUpperCase();
    const sector = typeof row.sector === "string" ? row.sector.trim() : "";
    if (symbol && sector && !out[symbol]) out[symbol] = sector;
  }
  return out;
}

function applySectorsToPrices(
  prices: Record<string, TickerHydrationPriceRow>,
  sectors: Record<string, string>
) {
  for (const [symbol, sector] of Object.entries(sectors)) {
    const row = prices[symbol];
    if (row) row.sector = sector;
    else prices[symbol] = { symbol, sector };
  }
}

function hasSupplementalTickerData(row: Record<string, unknown> | undefined): boolean {
  if (!row) return false;
  return [
    row.analyst_average, row.market_cap, row.peg_ratio, row.return_on_equity,
    row.profit_margin, row.moat_score, row.trailing_pe, row.debt_to_equity,
    row.dividend_yield, row.payout_ratio, row.analyst_target, row.analyst_target_low,
    row.analyst_target_median, row.analyst_target_high, row.analyst_target_mean,
    row.beta, row.company_name, row.sector,
  ].some((value) => value !== null && value !== undefined && value !== "");
}

/**
 * Load live prices + fundamentals from Supabase tables (same sources as fetch-ticker-data
 * refresh path). Works without invoking edge functions.
 */
export async function fetchTickerHydrationFromTables(
  supabase: SupabaseClient,
  symbols: string[],
  supplementalSymbols?: string[]
): Promise<{
  prices: Record<string, TickerHydrationPriceRow>;
  sentiment: Record<string, TickerHydrationSentimentRow>;
  supplementalFetched: string[];
}> {
  const upper = [...new Set(symbols.map((s) => s.trim().toUpperCase()))].filter(Boolean);
  const supplemental = supplementalSymbols === undefined
    ? upper
    : [...new Set(supplementalSymbols.map((s) => s.trim().toUpperCase()))].filter((s) => upper.includes(s));
  if (upper.length === 0) return { prices: {}, sentiment: {}, supplementalFetched: [] };

  const [pricesRes, fundRes, sentRes] = await Promise.all([
    supabase
      .from("ticker_prices")
      .select("symbol, last_price, daily_pct_change, last_updated")
      .filter("symbol", "in", postgrestInList(upper))
      .eq("skip", false)
      .gt("last_price", 0),
    supplemental.length > 0 ? supabase
      .from("ticker_data")
      .select(
        "symbol, analyst_average, market_cap, peg_ratio, return_on_equity, profit_margin, moat_score, trailing_pe, debt_to_equity, dividend_yield, payout_ratio, analyst_target, beta, company_name, consensus_conclusion, is_etf, sync_skip"
        + ", analyst_target_low, analyst_target_median, analyst_target_high, analyst_target_mean"
      )
      .filter("symbol", "in", postgrestInList(supplemental)) : Promise.resolve({ data: [], error: null }),
    supplemental.length > 0
      ? supabase.from("ai_sentiment_scores").select("symbol, sentiment_score, last_updated").filter("symbol", "in", postgrestInList(supplemental))
      : Promise.resolve({ data: [], error: null }),
  ]);

  const fundRows = ((fundRes.data ?? []) as unknown) as Array<Record<string, unknown>>;
  const fundBySym: Record<string, Record<string, unknown>> = {};
  for (const row of fundRows) {
    const raw = typeof row.symbol === "string" ? row.symbol : "";
    if (!raw) continue;
    fundBySym[raw.trim().toUpperCase()] = row;
  }

  function mergeFundamentals(sym: string, f: Record<string, unknown>): Pick<
    TickerHydrationPriceRow,
    | "analyst_average"
    | "market_cap"
    | "peg_ratio"
    | "return_on_equity"
    | "profit_margin"
    | "moat_score"
    | "trailing_pe"
    | "debt_to_equity"
    | "dividend_yield"
    | "payout_ratio"
    | "analyst_target"
    | "analyst_target_low"
    | "analyst_target_median"
    | "analyst_target_high"
    | "analyst_target_mean"
    | "beta"
    | "company_name"
    | "is_etf"
    | "sector"
    | "sync_skip"
  > {
    const rawAa = f.analyst_average;
    let analyst_average: number | string | null = null;
    if (rawAa != null && rawAa !== "") {
      if (typeof rawAa === "number" && Number.isFinite(rawAa)) analyst_average = rawAa;
      else if (typeof rawAa === "string") {
        const n = parseFloat(rawAa);
        analyst_average = Number.isFinite(n) ? n : rawAa.trim();
      }
    }
    return {
      analyst_average,
      market_cap: f.market_cap != null ? Number(f.market_cap) : null,
      peg_ratio: parseStockPeg(f.peg_ratio) ?? null,
      return_on_equity: f.return_on_equity != null ? Number(f.return_on_equity) : null,
      profit_margin: f.profit_margin != null ? Number(f.profit_margin) : null,
      moat_score: f.moat_score != null ? Number(f.moat_score) : null,
      trailing_pe: f.trailing_pe != null ? Number(f.trailing_pe) : null,
      debt_to_equity: f.debt_to_equity != null ? Number(f.debt_to_equity) : null,
      dividend_yield: f.dividend_yield != null ? Number(f.dividend_yield) : null,
      payout_ratio: f.payout_ratio != null ? Number(f.payout_ratio) : null,
      analyst_target: f.analyst_target != null ? Number(f.analyst_target) : null,
      analyst_target_low: f.analyst_target_low != null ? Number(f.analyst_target_low) : null,
      analyst_target_median: f.analyst_target_median != null ? Number(f.analyst_target_median) : null,
      analyst_target_high: f.analyst_target_high != null ? Number(f.analyst_target_high) : null,
      analyst_target_mean: f.analyst_target_mean != null ? Number(f.analyst_target_mean) : null,
      beta: f.beta != null ? Number(f.beta) : null,
      company_name: typeof f.company_name === "string" ? f.company_name : null,
      is_etf: typeof f.is_etf === "boolean" ? f.is_etf : null,
      sector: typeof f.sector === "string" && f.sector.trim() ? f.sector.trim() : null,
      sync_skip: typeof f.sync_skip === "boolean" ? f.sync_skip : null,
    };
  }

  const prices: Record<string, TickerHydrationPriceRow> = {};
  for (const row of pricesRes.data ?? []) {
    const raw = row.symbol as string;
    if (!raw) continue;
    const sym = raw.trim().toUpperCase();
    const f = fundBySym[sym];
    prices[sym] = {
      symbol: sym,
      last_price: row.last_price != null ? Number(row.last_price) : undefined,
      daily_pct_change: row.daily_pct_change != null ? Number(row.daily_pct_change) : undefined,
      last_updated: typeof row.last_updated === "string" ? row.last_updated : null,
      ...(hasSupplementalTickerData(f) ? mergeFundamentals(sym, f) : {}),
    };
  }

  for (const sym of upper) {
    if (prices[sym] || !hasSupplementalTickerData(fundBySym[sym])) continue;
    prices[sym] = { symbol: sym, ...mergeFundamentals(sym, fundBySym[sym]) };
  }

  const sentiment: Record<string, TickerHydrationSentimentRow> = {};
  for (const row of sentRes.data ?? []) {
    const sym = row.symbol as string;
    if (!sym || row.sentiment_score == null) continue;
    const sc = Number(row.sentiment_score);
    if (Number.isFinite(sc)) sentiment[sym] = { sentiment_score: sc };
  }

  applySectorsToPrices(prices, supplemental.length > 0 ? await fetchSectorsBySymbol(supabase, supplemental) : {});
  const supplementalFetched = Object.keys(fundBySym).filter((symbol) => hasSupplementalTickerData(fundBySym[symbol]));
  return { prices, sentiment, supplementalFetched };
}
