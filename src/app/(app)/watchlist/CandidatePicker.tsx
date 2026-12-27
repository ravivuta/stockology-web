"use client";

import { useEffect, useRef, useState } from "react";
import { AppModal } from "@/components/ui/AppModal";
import { Button } from "@/components/ui/kit";
import { createClient } from "@/lib/supabase/client";
import { prioritizeStockPickerByOpenSectors, rankedStockSlotsForTopN, shortlistNonETFSectorCounts } from "@/lib/ios-recommendation";
import { formatDecimal, formatPercent } from "@/lib/numberFormat";
import { flushCurrentPortfolioSnapshotNow } from "@/lib/portfolio-snapshot-client";
import { usePortfolioStore } from "@/store/portfolioStore";

export type CandidatePickerMode = "stocks" | "etfs";

type Candidate = {
  symbol: string;
  upside: number;
  analyst_average: number;
  market_cap: number;
  company_name?: string | null;
  sector?: string | null;
};

function candidatePassesRisk(
  candidate: Candidate,
  riskAppetite: "Low" | "Medium" | "High",
  options?: { allowMissingAnalyst?: boolean }
): boolean {
  const marketCap = Number(candidate.market_cap) || 0;
  const analystRating = Number(candidate.analyst_average) || 0;
  const upside = Number(candidate.upside) || 0;
  const lowCap = 50_000_000_000;
  const mediumCap = 10_000_000_000;

  if (options?.allowMissingAnalyst && analystRating <= 0) {
    if (riskAppetite === "Low") return marketCap >= lowCap;
    if (riskAppetite === "Medium") return marketCap >= mediumCap;
    return marketCap > 0;
  }

  if (riskAppetite === "Low") {
    return marketCap >= lowCap && analystRating >= 4.5;
  }
  if (riskAppetite === "Medium") {
    const meetsLow = marketCap >= lowCap && analystRating >= 4.5;
    const meetsMedium = marketCap >= mediumCap && analystRating >= 4.0;
    return meetsLow || meetsMedium;
  }

  const meetsLow = marketCap >= lowCap && analystRating >= 4.5;
  const meetsMedium = marketCap >= mediumCap && analystRating >= 4.0;
  const hasHighUpside = upside > 25;
  const smallerCapOk = marketCap >= 10_000_000_000 && analystRating >= 3.5;
  return meetsLow || meetsMedium || hasHighUpside || smallerCapOk;
}

function formatMarketCapCompact(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "—";
  if (value >= 1_000_000_000_000) return `$${(value / 1_000_000_000_000).toFixed(1)}T`;
  if (value >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(1)}B`;
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(1)}M`;
  return `$${Math.round(value)}`;
}

export function CandidatePicker({
  open,
  mode,
  shortlistedSymbols,
  onClose,
}: {
  open: boolean;
  mode: CandidatePickerMode;
  shortlistedSymbols: Set<string>;
  onClose: () => void;
}) {
  const stocks = usePortfolioStore((s) => s.stocks);
  const portfolioSize = usePortfolioStore((s) => s.portfolioSize);
  const diversifyShortlistBySector = usePortfolioStore((s) => s.diversifyShortlistBySector);
  const guideEtfShareByRisk = usePortfolioStore((s) => s.guideEtfShareByRisk);
  const etfShareMinPctLow = usePortfolioStore((s) => s.etfShareMinPctLow);
  const etfShareMaxPctLow = usePortfolioStore((s) => s.etfShareMaxPctLow);
  const etfShareMinPctMedium = usePortfolioStore((s) => s.etfShareMinPctMedium);
  const etfShareMaxPctMedium = usePortfolioStore((s) => s.etfShareMaxPctMedium);
  const etfShareMinPctHigh = usePortfolioStore((s) => s.etfShareMinPctHigh);
  const etfShareMaxPctHigh = usePortfolioStore((s) => s.etfShareMaxPctHigh);
  const enableRiskFilter = usePortfolioStore((s) => s.enableRiskFilter);
  const riskAppetite = usePortfolioStore((s) => s.riskAppetite);
  const addStock = usePortfolioStore((s) => s.addStock);
  const recalc = usePortfolioStore((s) => s.recalcMetrics);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [adding, setAdding] = useState<Record<string, boolean>>({});

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const supabase = createClient();
      const existing = new Set(
        stocks.map((stock) => stock.symbol.trim().toUpperCase())
      );
      if (mode === "stocks") {
        const { data, error } = await supabase.rpc("get_top_recommended_stocks");
        if (error) throw new Error(error.message);
        const raw = (data ?? []) as Candidate[];
        const deduped = new Map<string, Candidate>();
        for (const row of raw) {
          const symbol = String(row.symbol ?? "").trim().toUpperCase();
          if (!symbol || existing.has(symbol)) continue;
          const candidate: Candidate = {
            symbol,
            upside: Number(row.upside) || 0,
            analyst_average: Number(row.analyst_average) || 0,
            market_cap: Number(row.market_cap) || 0,
          };
          if (enableRiskFilter && !candidatePassesRisk(candidate, riskAppetite)) continue;
          const prior = deduped.get(symbol);
          if (!prior || candidate.upside > prior.upside) deduped.set(symbol, candidate);
        }
        const filtered = [...deduped.values()]
          .sort((a, b) => (b.upside - a.upside) || (b.market_cap - a.market_cap) || a.symbol.localeCompare(b.symbol));
        const symbols = filtered.map((row) => row.symbol);
        const metaBySymbol: Record<string, { sector: string | null; isEtf: boolean }> = {};
        if (symbols.length > 0) {
          const { data: tickerRows } = await supabase
            .from("ticker_data")
            .select("symbol, sector, is_etf")
            .in("symbol", symbols);
          for (const row of (tickerRows ?? []) as Array<{ symbol?: string; sector?: string | null; is_etf?: boolean | null }>) {
            const symbol = String(row.symbol ?? "").trim().toUpperCase();
            if (!symbol) continue;
            metaBySymbol[symbol] = {
              sector: typeof row.sector === "string" && row.sector.trim() ? row.sector.trim() : null,
              isEtf: row.is_etf === true,
            };
          }
        }
        const withSectors = filtered
          .filter((row) => metaBySymbol[row.symbol]?.isEtf !== true)
          .map((row) => ({
            ...row,
            sector: metaBySymbol[row.symbol]?.sector ?? null,
          }));
        const prioritized = prioritizeStockPickerByOpenSectors(
          withSectors,
          (row) => row.sector,
          shortlistNonETFSectorCounts(stocks, shortlistedSymbols),
          rankedStockSlotsForTopN(stocks, portfolioSize, {
            riskAppetite,
            guideEtfShareByRisk,
            etfShareMinPctLow,
            etfShareMaxPctLow,
            etfShareMinPctMedium,
            etfShareMaxPctMedium,
            etfShareMinPctHigh,
            etfShareMaxPctHigh,
          }),
          diversifyShortlistBySector
        );
        setCandidates(prioritized.slice(0, 30));
      } else {
        const { data, error } = await supabase
          .from("ticker_data")
          .select("symbol, company_name, market_cap, analyst_average, analyst_target")
          .eq("is_etf", true)
          .or("sync_skip.eq.false,sync_skip.is.null")
          .order("market_cap", { ascending: false })
          .limit(400);
        if (error) throw new Error(error.message);
        const raw = (data ?? []) as Array<{
          symbol: string;
          company_name: string | null;
          market_cap: number | null;
          analyst_average: number | null;
          analyst_target: number | null;
        }>;
        const unique = new Map<string, (typeof raw)[number]>();
        for (const row of raw) {
          const symbol = String(row.symbol ?? "").trim().toUpperCase();
          if (!symbol || existing.has(symbol) || unique.has(symbol)) continue;
          unique.set(symbol, row);
        }
        const etfSymbols = [...unique.keys()];
        const lastPriceBySymbol: Record<string, number> = {};
        for (let i = 0; i < etfSymbols.length; i += 80) {
          const chunk = etfSymbols.slice(i, i + 80);
          const { data: priceRows } = await supabase
            .from("ticker_prices")
            .select("symbol, last_price")
            .in("symbol", chunk);
          for (const row of (priceRows ?? []) as Array<{ symbol?: string; last_price?: number | null }>) {
            const symbol = String(row.symbol ?? "").trim().toUpperCase();
            const last = Number(row.last_price) || 0;
            if (symbol && last > 0) lastPriceBySymbol[symbol] = last;
          }
        }
        const filtered = [...unique.values()]
          .map((row) => {
            const symbol = String(row.symbol ?? "").trim().toUpperCase();
            const marketCap = Number(row.market_cap) || 0;
            const lastPrice = lastPriceBySymbol[symbol] || 0;
            const target = Number(row.analyst_target) || 0;
            const upside = lastPrice > 0 && target > 0 ? ((target - lastPrice) / lastPrice) * 100 : 0;
            return {
              symbol,
              company_name: row.company_name,
              market_cap: marketCap,
              upside,
              analyst_average: Number(row.analyst_average) || 0,
            };
          })
          .filter((row) => {
            if (!row.symbol || row.market_cap <= 0) return false;
            if (enableRiskFilter && !candidatePassesRisk(row, riskAppetite, { allowMissingAnalyst: true })) {
              return false;
            }
            return true;
          })
          .sort((a, b) => (b.upside - a.upside) || (b.market_cap - a.market_cap) || a.symbol.localeCompare(b.symbol))
          .slice(0, 30);
        setCandidates(filtered);
      }
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : mode === "stocks"
            ? "Unable to load qualified stocks."
            : "Unable to load ETFs."
      );
      setCandidates([]);
    } finally {
      setLoading(false);
    }
  }

  async function add(symbol: string) {
    if (adding[symbol]) return;
    setAdding((prev) => ({ ...prev, [symbol]: true }));
    try {
      addStock({
        symbol,
        quantity: 0,
        averageCost: 0,
        lastPrice: 0,
        pendingOptimization: true,
        isETF: mode === "etfs",
      });
      recalc();
      await flushCurrentPortfolioSnapshotNow(true);
      setCandidates((prev) => prev.filter((item) => item.symbol !== symbol));
    } catch (error) {
      setError(error instanceof Error ? error.message : "Unable to add symbol.");
    } finally {
      setAdding((prev) => ({ ...prev, [symbol]: false }));
    }
  }

  // Fetch once per opening. The portfolio changes as names are added, and that must not refetch the list.
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    if (open) void loadRef.current();
  }, [open, mode]);

  const stocksMode = mode === "stocks";
  return (
    <AppModal open={open} onClose={onClose} title={stocksMode ? "Stocks that qualify" : "Suggested ETFs"} stagger={false}>
      <div className="min-h-48 overflow-y-auto px-6 pb-5 pt-2" aria-busy={loading}>
        {loading ? (
          <p role="status" className="py-4 text-[15px] text-subtle">
            {stocksMode ? "Loading stocks…" : "Loading ETFs…"}
          </p>
        ) : error ? (
          <div className="flex flex-col items-start gap-3 py-4">
            <p role="alert" className="text-[15px] text-error">
              {error}
            </p>
            <Button onClick={() => void load()}>Try again</Button>
          </div>
        ) : candidates.length === 0 ? (
          <p className="py-4 text-[15px] text-subtle">
            {stocksMode ? "No other stocks qualify right now." : "No other ETFs found right now."}
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {candidates.map((c, i) => (
              <li key={c.symbol} className="rise flex items-center gap-4 py-3" style={{ "--i": i } as React.CSSProperties}>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[15px]">
                    <span className="font-semibold">{c.symbol}</span>{" "}
                    <span className="text-subtle">{stocksMode ? c.sector : (c.company_name ?? "ETF")}</span>
                  </p>
                  <p className="mt-0.5 flex flex-wrap gap-x-4 text-xs text-subtle">
                    <span>{formatPercent(c.upside, true).replace("-", "−")} to target</span>
                    {stocksMode ? <span>Analysts {formatDecimal(c.analyst_average)}</span> : null}
                    <span>{formatMarketCapCompact(c.market_cap)} market value</span>
                  </p>
                </div>
                <Button disabled={adding[c.symbol] === true} onClick={() => void add(c.symbol)} aria-label={`Add ${c.symbol}`}>
                  {adding[c.symbol] ? "Adding…" : "Add"}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </AppModal>
  );
}
