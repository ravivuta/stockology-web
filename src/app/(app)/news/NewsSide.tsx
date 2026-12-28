"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { StockHistoricalChart } from "@/components/stock/StockHistoricalChart";
import { Button, Chevron } from "@/components/ui/kit";
import { useSupabaseStockHistory } from "@/hooks/useSupabaseStockHistory";
import { sentimentLabelForScore } from "@/lib/ios-recommendation";
import { sentimentDotClass, type NewsFeedItem } from "@/lib/news-feed";
import { formatCurrency } from "@/lib/numberFormat";
import { appendOrReplaceIntradayPricePoint, type PricePoint } from "@/lib/stock-chart";
import { createClient, hasSupabaseConfig } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import type { StockHolding } from "@/store/portfolioStore";
import { SentimentMark, sentimentShortLabel, type Tone } from "./NewsStory";

/** Always open beside the headlines on wide screens. Above them on small ones, where it starts as one row. */
function SideSection({ title, summary, children }: { title: string; summary: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="border-b border-border min-[1360px]:border-0">
      <h2 className="text-base font-semibold">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="no-press flex min-h-14 w-full items-center gap-3 text-left min-[1360px]:hidden"
        >
          <span className="flex-1">{title}</span>
          <span className="text-sm font-normal text-subtle">{open ? null : summary}</span>
          <Chevron open={open} />
        </button>
        <span className="hidden min-h-9 items-center min-[1360px]:flex">{title}</span>
      </h2>
      <div className={cn("pb-6 pt-1 min-[1360px]:block min-[1360px]:pb-0", open ? "page-in" : "hidden")}>{children}</div>
    </section>
  );
}

export function MarketPanel() {
  const [spyLivePrice, setSpyLivePrice] = useState<number | null>(null);
  const { points: spyPoints, loading: spyLoading, error: spyError } = useSupabaseStockHistory("SPY", 2000);

  // Fetch current SPY price to append to the historical chart
  useEffect(() => {
    if (!hasSupabaseConfig()) return;
    (async () => {
      try {
        const supabase = createClient();
        const { data } = await supabase
          .from("ticker_prices")
          .select("last_price")
          .eq("symbol", "SPY")
          .gt("last_price", 0)
          .single();
        if (data?.last_price) setSpyLivePrice(data.last_price as number);
      } catch {
        // non-critical
      }
    })();
  }, []);

  const points = useMemo<PricePoint[] | null>(() => {
    if (!spyPoints) return null;
    return appendOrReplaceIntradayPricePoint(spyPoints, spyLivePrice ?? 0);
  }, [spyPoints, spyLivePrice]);
  const latest = points?.[points.length - 1] ?? null;
  const price = latest ? formatCurrency(latest.close) : null;
  const chartSignals = useMemo<CSSProperties>(
    () =>
      ({
        "--chart-market": "var(--home-chart-spy-line)",
        "--chart-quiet": "var(--home-chart-sma50-line)",
        "--chart-price": "var(--home-chart-sma200-line)",
      }) as CSSProperties,
    []
  );

  return (
    <section className="border-y border-border py-5">
      <div className="mb-3 flex items-center justify-between gap-4">
        <h2 className="text-base font-semibold">S&amp;P 500</h2>
        {latest ? (
          <div className="text-right">
            <p className="text-xl leading-tight tracking-[-0.02em]">{price}</p>
            <p className="text-xs text-subtle">
              SPY, {latest.date === new Date().toISOString().slice(0, 10) ? "current" : "last close"}{" "}
              {new Date(`${latest.date.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}
            </p>
          </div>
        ) : null}
      </div>
      <div style={chartSignals}>
        <StockHistoricalChart
          symbol="SPY"
          smaPeriod={200}
          overlaySmaPeriods={[50, 200]}
          smaDashed
          dashedPattern="20 14"
          compact
          points={points}
          loading={spyLoading}
          error={spyError}
          initialRange="3mo"
          allowedRanges={["1mo", "3mo", "1y", "5y"]}
          lineColor="var(--chart-market)"
        />
      </div>
    </section>
  );
}

const FIRST_ROWS = 5;
const TONES: Tone[] = ["Bullish", "Neutral", "Bearish"];

function scoreTone(score: number): string {
  if (score >= 70) return "text-emerald-600 dark:text-emerald-400";
  if (score >= 55) return "text-primary";
  if (score >= 45) return "text-foreground";
  if (score >= 30) return "text-amber-600 dark:text-amber-300";
  return "text-loss";
}

function scoreFill(score: number): string {
  if (score >= 70) return "bg-emerald-500";
  if (score >= 55) return "bg-primary";
  if (score >= 45) return "bg-slate-400 dark:bg-slate-500";
  if (score >= 30) return "bg-amber-500";
  return "bg-loss";
}

/** How the loaded headlines lean for the market, and the AI score of each stock that has headlines. */
export function SentimentPanel({
  items,
  bySymbol,
  tickerClass,
}: {
  items: NewsFeedItem[];
  bySymbol: Map<string, StockHolding>;
  tickerClass: (symbol: string) => string;
}) {
  const [all, setAll] = useState(false);
  const macro = items.filter((i) => i.symbol === "MACRO").map((i) => sentimentShortLabel(i.sentiment));
  const mood = TONES.map((tone) => ({ tone, count: macro.filter((m) => m === tone).length })).filter((t) => t.count > 0);

  const scores = [...new Set(items.map((i) => i.symbol))]
    .flatMap((symbol) => {
      const s = bySymbol.get(symbol);
      const score = s?.aiSentimentScore;
      return s && s.isETF !== true && score != null && Number.isFinite(score) && score > 0 ? [{ symbol, score: Math.min(100, score) }] : [];
    })
    .sort((a, b) => b.score - a.score);

  if (mood.length === 0 && scores.length === 0) return null;

  return (
    <SideSection title="Sentiment" summary={scores.length ? `${scores.length} ${scores.length === 1 ? "stock" : "stocks"}` : null}>
      {mood.length > 0 ? (
        <div className="mb-6">
          <p className="mb-2 text-sm text-subtle">Market headlines</p>
          <div className="flex h-1 gap-0.5" aria-hidden="true">
            {mood.map((m) => (
              <span key={m.tone} className={cn("grow-x rounded-full", sentimentDotClass(m.tone))} style={{ flexGrow: m.count }} />
            ))}
          </div>
          <p className="mt-2 flex flex-wrap gap-x-4 text-sm">
            {mood.map((m) => (
              <SentimentMark key={m.tone} sentiment={m.tone}>
                {m.count} {m.tone.toLowerCase()}
              </SentimentMark>
            ))}
          </p>
        </div>
      ) : null}

      {scores.length > 0 ? (
        <>
          <div className="mb-1 grid grid-cols-[52px_minmax(0,1fr)_36px] gap-x-3 text-xs text-subtle">
            <span>Stock</span>
            <span className="flex justify-between">
              <span>Bearish</span>
              <span>Bullish</span>
            </span>
            <span className="text-right">Score</span>
          </div>
          <ul>
            {(all ? scores : scores.slice(0, FIRST_ROWS)).map(({ symbol, score }) => (
              <li key={symbol}>
                <Link
                  href={`/stock/${encodeURIComponent(symbol)}`}
                  title={`${sentimentLabelForScore(score)}, ${Math.round(score)} of 100`}
                  className="grid min-h-11 grid-cols-[52px_minmax(0,1fr)_36px] items-center gap-x-3 rounded-sm text-sm hover:bg-row-hover min-[1360px]:min-h-9"
                >
                  <span><span className={tickerClass(symbol)}>{symbol}</span></span>
                  <span className="relative h-px bg-border-strong" aria-hidden="true">
                    <span className="absolute -top-1 left-1/2 h-[9px] w-px bg-subtle" />
                    <span
                      className={cn(
                        "absolute -top-1 h-[9px] w-[9px] -translate-x-1/2 rounded-full",
                        scoreFill(score)
                      )}
                      style={{ left: `${score}%` }}
                    />
                  </span>
                  <span className={cn("text-right", scoreTone(score))}>
                    {Math.round(score)}
                    <span className="sr-only"> of 100, {sentimentLabelForScore(score)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          {scores.length > FIRST_ROWS ? (
            <Button look="quiet" small className="-ml-3.5 mt-1" onClick={() => setAll(!all)}>
              {all ? "Show fewer" : `Show all ${scores.length}`}
            </Button>
          ) : null}
        </>
      ) : null}
    </SideSection>
  );
}
