import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { syncStocksPmAuthUser } from "@/lib/stocks-pm-account";
import {
  fetchTickerHydrationFromTables,
  type TickerHydrationPriceRow,
  type TickerHydrationSentimentRow,
} from "@/lib/ticker-direct-hydration";

const MAX_SYMBOLS = 300;
const FRESH_WINDOW_MS = 5 * 60 * 1000;

type EdgeTickerPrice = {
  symbol: string;
  last_price: number;
  daily_pct_change: number;
  last_updated: string;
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
  analyst_target?: number | null;
  analyst_target_low?: number | null;
  analyst_target_median?: number | null;
  analyst_target_high?: number | null;
  analyst_target_mean?: number | null;
  company_name?: string | null;
  is_etf?: boolean | null;
  sync_skip?: boolean | null;
  sector?: string | null;
};

type EdgeTickerSentiment = {
  sentiment_score: number;
  last_updated?: string | null;
};

type EdgeTickerDataResponse = {
  prices?: Record<string, EdgeTickerPrice>;
  sentiment?: Record<string, EdgeTickerSentiment>;
  metrics?: {
    served_from_cache?: string[];
    needs_update?: string[];
    supplemental_fetched?: string[];
    execution_ms?: number;
  };
};

function summarizeFreshness(prices: Record<string, { last_updated?: string | null }>) {
  const freshSymbols: string[] = [];
  const staleSymbols: string[] = [];
  const now = Date.now();

  for (const [symbol, row] of Object.entries(prices)) {
    const updatedAt = row.last_updated ? Date.parse(row.last_updated) : Number.NaN;
    if (Number.isFinite(updatedAt) && now - updatedAt <= FRESH_WINDOW_MS) {
      freshSymbols.push(symbol);
    } else {
      staleSymbols.push(symbol);
    }
  }

  return { freshSymbols, staleSymbols };
}

function getEdgeFunctionUrl() {
  const baseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
  if (!baseUrl) {
    throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL");
  }
  return `${baseUrl}/functions/v1/fetch-ticker-data`;
}

async function fetchFreshTickerHydration(symbols: string[], supplementalSymbols?: string[], priceOnly = false) {
  if (symbols.length === 0) {
    return {
      prices: {} as Record<string, TickerHydrationPriceRow>,
      sentiment: {} as Record<string, TickerHydrationSentimentRow>,
      supplementalFetched: [] as string[],
      needsUpdate: [] as string[],
    };
  }

  const anonKey = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "").trim();
  if (!anonKey) {
    throw new Error("Missing NEXT_PUBLIC_SUPABASE_ANON_KEY");
  }

  const url = new URL(getEdgeFunctionUrl());
  url.searchParams.set("t", `${Date.now()}`);
  url.searchParams.set("force_fresh", "1");
  url.searchParams.set("r", `${Math.floor(Math.random() * 1_000_000)}`);

  const response = await fetch(url.toString(), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: anonKey,
      Authorization: `Bearer ${anonKey}`,
    },
    cache: "no-store",
    body: JSON.stringify({
      symbols,
      types: priceOnly ? ["price"] : ["price", "analyst", "fundamentals", "ai_sentiment"],
      ...(supplementalSymbols !== undefined ? { supplemental_symbols: supplementalSymbols } : {}),
      context: "refresh",
    }),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(detail || `Edge refresh failed with ${response.status}`);
  }

  const data = (await response.json()) as EdgeTickerDataResponse;
  const prices: Record<string, TickerHydrationPriceRow> = {};
  const sentiment: Record<string, TickerHydrationSentimentRow> = {};
  const supplementalFetched = (data.metrics?.supplemental_fetched ?? []).map((symbol) => symbol.trim().toUpperCase()).filter(Boolean);
  const supplementalFetchedSet = new Set(supplementalFetched);

  for (const [symbol, row] of Object.entries(data.prices ?? {})) {
    prices[symbol] = supplementalFetchedSet.has(symbol.toUpperCase())
      ? { ...row }
      : Object.fromEntries(Object.entries(row).filter(([, value]) => value != null)) as TickerHydrationPriceRow;
  }

  for (const [symbol, row] of Object.entries(data.sentiment ?? {})) {
    const score = Number(row.sentiment_score);
    if (Number.isFinite(score)) {
      sentiment[symbol] = {
        sentiment_score: score,
        last_updated: typeof row.last_updated === "string" ? row.last_updated : undefined,
      };
    }
  }

  return {
    prices,
    sentiment,
    supplementalFetched,
    needsUpdate: (data.metrics?.needs_update ?? []).map((symbol) => symbol.trim().toUpperCase()).filter(Boolean),
  };
}

export async function POST(request: NextRequest) {
  let payload: Record<string, unknown> = {};
  try {
    payload = await request.json();
  } catch {
    // fall through with empty payload
  }

  let symbols: string[] = [];
  let supplementalSymbols: string[] | undefined;
  const includeSnapshot = payload.include_snapshot === true;
  if (Array.isArray(payload.symbols)) {
    symbols = (payload.symbols as unknown[])
      .filter((s): s is string => typeof s === "string")
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean)
      .slice(0, MAX_SYMBOLS);
  }
  if (Array.isArray(payload.supplemental_symbols)) {
    supplementalSymbols = (payload.supplemental_symbols as unknown[])
      .filter((symbol): symbol is string => typeof symbol === "string")
      .map((symbol) => symbol.trim().toUpperCase())
      .filter((symbol) => symbols.includes(symbol));
  }

  try {
    const supabase = await createClient();
    if (payload.price_only === true) {
      const { data: claimsData } = await supabase.auth.getClaims();
      if (!claimsData?.claims?.sub) {
        return NextResponse.json({ ok: false, message: "Unauthorized" }, { status: 401 });
      }
      const { prices: rows } = await fetchFreshTickerHydration(symbols, [], true).catch(
        () => fetchTickerHydrationFromTables(supabase, symbols, [])
      );
      const prices: Record<string, TickerHydrationPriceRow> = {};
      for (const [symbol, row] of Object.entries(rows)) {
        prices[symbol] = {
          last_price: row.last_price,
          daily_pct_change: row.daily_pct_change,
          last_updated: row.last_updated,
        };
      }
      const { freshSymbols, staleSymbols } = summarizeFreshness(prices);
      return NextResponse.json({
        ok: true,
        refreshed_at: new Date().toISOString(),
        symbols,
        prices,
        fresh_symbols: freshSymbols,
        stale_symbols: staleSymbols,
      });
    }
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ ok: false, message: "Unauthorized" }, { status: 401 });
    }

    const dataUserId = await syncStocksPmAuthUser(supabase, user.id);
    const [hydration, snapshotRes] = await Promise.all([
      fetchFreshTickerHydration(symbols, supplementalSymbols).catch(async () => {
        const fallback = await fetchTickerHydrationFromTables(supabase, symbols, supplementalSymbols);
        return { ...fallback, needsUpdate: [] as string[] };
      }),
      includeSnapshot
        ? supabase.rpc("get_latest_portfolio_snapshot", { p_user_id: dataUserId })
        : Promise.resolve({ data: null, error: null }),
    ]);
      const { prices, sentiment, needsUpdate } = hydration;
      let supplementalFetched = hydration.supplementalFetched;

    const missingSymbols = symbols.filter((symbol) => !prices[symbol]);
    const sentimentScope = supplementalSymbols ?? symbols;
    const sentimentMissingDate = sentimentScope.filter((symbol) => !sentiment[symbol]?.last_updated);
    const tableSymbols = [...new Set([...missingSymbols, ...sentimentMissingDate])];
    if (tableSymbols.length > 0) {
      const tableSupplementalScope = supplementalSymbols === undefined
        ? undefined
        : supplementalSymbols.filter((symbol) => tableSymbols.includes(symbol));
      const fallback = await fetchTickerHydrationFromTables(supabase, tableSymbols, tableSupplementalScope);
      supplementalFetched = [...new Set([...supplementalFetched, ...fallback.supplementalFetched])];
      for (const symbol of missingSymbols) {
        if (fallback.prices[symbol]) prices[symbol] = fallback.prices[symbol];
      }
      for (const symbol of fallback.supplementalFetched) {
        const row = fallback.prices[symbol];
        if (!row || !prices[symbol] || missingSymbols.includes(symbol)) continue;
        const supplemental = { ...row };
        delete supplemental.last_price;
        delete supplemental.daily_pct_change;
        delete supplemental.last_updated;
        Object.assign(prices[symbol], supplemental);
      }
      for (const symbol of sentimentMissingDate) {
        const row = fallback.sentiment[symbol];
        if (!row) continue;
        sentiment[symbol] = {
          sentiment_score: sentiment[symbol]?.sentiment_score ?? row.sentiment_score,
          last_updated: row.last_updated ?? sentiment[symbol]?.last_updated,
        };
      }
    }

    const { freshSymbols, staleSymbols } = summarizeFreshness(prices);
    const snapshot = !snapshotRes.error ? snapshotRes.data : null;

    return NextResponse.json({
      ok: true,
      refreshed_at: new Date().toISOString(),
      symbols,
      data_user_id: dataUserId,
      prices,
      sentiment,
      supplemental_fetched: supplementalFetched,
      snapshot,
      fresh_symbols: freshSymbols,
      stale_symbols: [...new Set([...staleSymbols, ...needsUpdate])],
    });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        message: error instanceof Error ? error.message : "Refresh failed",
      },
      { status: 500 }
    );
  }
}
