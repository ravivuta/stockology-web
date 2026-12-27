"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Button, Change, Stat } from "@/components/ui/kit";
import { useSupabaseStockHistory } from "@/hooks/useSupabaseStockHistory";
import { formatNewsRelativeDate, parseNewsPublishedAt, sentimentDotClass, type NewsSourceRow } from "@/lib/news-feed";
import { formatCurrency, formatNumberMax2, formatSignedCurrency } from "@/lib/numberFormat";
import { recommendationActionDisplay, recommendationTextClass } from "@/lib/recommendation";
import { postgrestEqValue } from "@/lib/postgrest-symbol";
import { safeHttpUrlForHref } from "@/lib/safe-external-url";
import { appendOrReplaceIntradayPricePoint } from "@/lib/stock-chart";
import { createClient } from "@/lib/supabase/client";
import { usePortfolioStore } from "@/store/portfolioStore";
import type { StockHolding } from "@/store/portfolioStore";
import { StockHistoricalChart } from "./StockHistoricalChart";

export type StockRowHoldingSummary = {
  quantity: number;
  averageCost: number;
  costBasis: number;
  value: number;
};

type StockNewsItem = {
  id: string;
  title: string;
  url: string | null;
  source: string;
  sentiment: string | null;
  publishedAtRaw: string;
  publishedAt: Date;
};

function normalizeNewsItems(raw: unknown): StockNewsItem[] {
  if (!Array.isArray(raw)) return [];
  const items = raw
    .filter((item): item is NewsSourceRow => item != null && typeof item === "object")
    .map((item, index) => {
      const title = typeof item.title === "string" ? item.title.trim() : "";
      if (!title) return null;
      const publishedAtRaw = typeof item.published_at === "string" ? item.published_at : "";
      const url = safeHttpUrlForHref(typeof item.url === "string" ? item.url : null);
      const source = typeof item.source === "string" && item.source.trim() ? item.source.trim() : "News";
      const sentiment = typeof item.sentiment === "string" && item.sentiment.trim() ? item.sentiment.trim() : null;
      return {
        id: `${title}|${url ?? ""}|${publishedAtRaw}|${index}`.slice(0, 400),
        title,
        url,
        source,
        sentiment,
        publishedAtRaw,
        publishedAt: parseNewsPublishedAt(publishedAtRaw),
      } satisfies StockNewsItem;
    })
    .filter((item): item is StockNewsItem => item != null);
  items.sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime());
  return items.slice(0, 5);
}

const HEADING = "mb-3 text-[15px] font-semibold";

export function StockRowSummary({
  stock,
  holding,
  holdingMode = "watchlist",
  onOpenDetails,
  action,
}: {
  stock: StockHolding;
  holding?: StockRowHoldingSummary | null;
  holdingMode?: "watchlist" | "portfolio";
  onOpenDetails: () => void;
  /** Extra control beside "Open details". */
  action?: ReactNode;
}) {
  const lotsBySymbol = usePortfolioStore((s) => s.lotsBySymbol);
  const traderModeEnabled = usePortfolioStore((s) => s.traderModeEnabled);
  const useAISentimentForRecommendations = usePortfolioStore((s) => s.useAISentimentForRecommendations);
  const showAiScore = traderModeEnabled === true && useAISentimentForRecommendations === true;
  const { points, loading: histLoading, error: histError } = useSupabaseStockHistory(stock.symbol);
  const pointsWithToday = useMemo(() => {
    if (!points || points.length === 0) return points;
    return appendOrReplaceIntradayPricePoint(points, stock.lastPrice ?? 0);
  }, [points, stock.lastPrice]);
  const lots = lotsBySymbol[stock.symbol];
  const openLots = lots?.open ?? [];
  const soldLots = lots?.sold ?? [];
  const position =
    holding ??
    (stock.quantity > 0
      ? {
          quantity: stock.quantity,
          averageCost: stock.averageCost,
          costBasis: stock.quantity * stock.averageCost,
          value: stock.quantity * (stock.lastPrice ?? 0),
        }
      : null);
  const gain = position ? position.value - position.costBasis : null;
  const gainPct = position && position.costBasis > 0 && gain != null ? (gain / position.costBasis) * 100 : null;
  const chartAverageCost =
    position && position.averageCost > 0 ? position.averageCost : stock.quantity > 0 && stock.averageCost > 0 ? stock.averageCost : null;
  const rec = stock.recommendation;
  const recComment = rec?.comments?.trim()
    ? rec.comments.trim()
    : stock.excludeFromShortlist
      ? "Excluded from the shortlist, so no recommendation is generated."
      : "No current recommendation.";

  const [newsItems, setNewsItems] = useState<StockNewsItem[]>([]);
  const [newsLoading, setNewsLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setNewsLoading(true);
    const loadNews = async () => {
      try {
        const supabase = createClient();
        const { data, error } = await supabase
          .from("ai_sentiment_scores")
          .select("news_sources, last_updated")
          .filter("symbol", "eq", postgrestEqValue(stock.symbol))
          .order("last_updated", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (error) throw error;
        if (!cancelled) setNewsItems(normalizeNewsItems(data?.news_sources));
      } catch (error) {
        console.warn("[row summary news]", error);
        if (!cancelled) setNewsItems([]);
      } finally {
        if (!cancelled) setNewsLoading(false);
      }
    };
    void loadNews();
    return () => {
      cancelled = true;
    };
  }, [stock.symbol]);

  return (
    <div className="pb-8 pt-5 text-left md:pl-11" onClick={(event) => event.stopPropagation()}>
      <div className="grid gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <section className="min-w-0">
          <h4 className={HEADING}>Price</h4>
          <StockHistoricalChart
            symbol={stock.symbol}
            smaPeriod={stock.shortSMA}
            averageCost={chartAverageCost}
            buyLots={openLots}
            soldLots={soldLots}
            points={pointsWithToday}
            loading={histLoading}
            error={histError}
            compact
          />
        </section>

        <div className="min-w-0 space-y-7">
          <section>
            <h4 className="mb-1 text-[15px] font-semibold">
              Next step
              {rec ? (
                <span className={`ml-2 ${recommendationTextClass(rec.action)}`}>
                  {recommendationActionDisplay(rec.action).toLowerCase().replace(/^./, (c) => c.toUpperCase())}
                </span>
              ) : null}
            </h4>
            <p className="max-w-[62ch] text-sm text-subtle">{recComment}</p>
          </section>

          <section>
            <h4 className={HEADING}>What you own</h4>
            {position ? (
              <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
                <Stat label="Shares">{formatNumberMax2(position.quantity)}</Stat>
                <Stat label="Value">{formatCurrency(position.value)}</Stat>
                <Stat label="Gain">
                  <Change value={gain}>
                    {gain == null ? "—" : formatSignedCurrency(gain)}
                    {holdingMode === "watchlist" && gainPct != null ? ` (${gainPct >= 0 ? "+" : "−"}${Math.abs(Math.round(gainPct))}%)` : ""}
                  </Change>
                </Stat>
                {holdingMode === "watchlist" ? (
                  <>
                    <Stat label="Average cost">{formatCurrency(position.averageCost)}</Stat>
                    <Stat label="Total cost">{formatCurrency(position.costBasis)}</Stat>
                  </>
                ) : null}
              </dl>
            ) : (
              <p className="text-sm text-subtle">You don’t own any.</p>
            )}
          </section>

          <section aria-busy={newsLoading}>
            <h4 className={HEADING}>News</h4>
            {newsItems.length > 0 ? (
              <ul className="space-y-3">
                {newsItems.map((item) => (
                  <li key={item.id}>
                    {item.url ? (
                      <a href={item.url} target="_blank" rel="noopener noreferrer" className="line-clamp-2 text-sm hover:text-primary">
                        {item.title}
                      </a>
                    ) : (
                      <p className="line-clamp-2 text-sm">{item.title}</p>
                    )}
                    <p className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-subtle">
                      <span>{item.source}</span>
                      {item.publishedAtRaw ? <span>{formatNewsRelativeDate(item.publishedAt)}</span> : null}
                      {showAiScore && item.sentiment ? (
                        <span className="inline-flex items-center gap-1.5">
                          <span className={`h-1.5 w-1.5 rounded-full ${sentimentDotClass(item.sentiment)}`} aria-hidden="true" />
                          {item.sentiment}
                        </span>
                      ) : null}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-subtle">{newsLoading ? "Loading…" : "No news yet. Stories appear after the next refresh."}</p>
            )}
          </section>
        </div>
      </div>

      <div className="mt-6 flex flex-wrap gap-2">
        <Button onClick={onOpenDetails}>Open details</Button>
        {action}
      </div>
    </div>
  );
}
