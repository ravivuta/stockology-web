"use client";

import { useEffect, useMemo, useState } from "react";
import { useSupabaseStockHistory } from "@/hooks/useSupabaseStockHistory";
import { formatNewsRelativeDate, parseNewsPublishedAt, sentimentDotClass, type NewsSourceRow } from "@/lib/news-feed";
import { formatCurrency, formatNumberMax2, formatSignedCurrency } from "@/lib/numberFormat";
import { recommendationActionDisplay } from "@/lib/recommendation";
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

const SUMMARY_METAL =
  "bg-[linear-gradient(145deg,#c4dcee_0%,#d3e7f3_34%,#b3d2e6_70%,#c6def0_100%)] shadow-[inset_0_1px_0_rgba(232,242,248,0.55),inset_0_-1px_0_rgba(90,132,164,0.16)] dark:bg-[linear-gradient(145deg,var(--dashboard-chart-surface-start)_0%,var(--dashboard-chart-surface-sheen)_34%,var(--dashboard-chart-surface-end)_70%,var(--dashboard-chart-surface-mid)_100%)] dark:shadow-[inset_0_1px_0_rgba(148,196,230,0.16),inset_0_-1px_0_rgba(0,0,0,0.28)]";

const SUMMARY_SURFACE = SUMMARY_METAL;

const SUMMARY_PANE =
  `${SUMMARY_SURFACE} rounded-xl border border-sky-300/80 dark:border-sky-300/20`;

const SUMMARY_CHART_PLOT =
  `relative overflow-hidden rounded-xl border border-sky-300/80 ${SUMMARY_METAL} dark:border-sky-300/20`;

export const stockRowSummarySurfaceClass = SUMMARY_SURFACE;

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

function recommendationCommentClass(action: string | undefined): string {
  const normalized = action?.toUpperCase() ?? "";
  if (normalized === "SELL") return "text-red-700 dark:text-red-300";
  if (normalized === "REDUCE") return "text-amber-800 dark:text-amber-300";
  if (normalized.startsWith("WAIT")) return "text-foreground";
  if (normalized) return "text-emerald-700 dark:text-emerald-300";
  return "text-foreground";
}

function SummaryItem({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[10px] font-semibold uppercase tracking-wide text-subtle">{label}</dt>
      <dd className="truncate text-xs font-medium text-foreground sm:text-sm">{value}</dd>
    </div>
  );
}

export function StockRowSummary({
  stock,
  holding,
  holdingMode = "watchlist",
  onOpenDetails,
}: {
  stock: StockHolding;
  holding?: StockRowHoldingSummary | null;
  holdingMode?: "watchlist" | "portfolio";
  onOpenDetails: () => void;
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
    <div
      className={`space-y-3 px-3 py-3 text-left sm:px-4 ${SUMMARY_SURFACE}`}
      onClick={(event) => event.stopPropagation()}
    >
      <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1.45fr)_minmax(16rem,0.85fr)]">
        <section className={`min-w-0 p-2 ${SUMMARY_PANE}`}>
          <h3 className="mb-1 px-1 text-[11px] font-semibold uppercase tracking-wide text-subtle">Price chart</h3>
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
            plotShellClass={SUMMARY_CHART_PLOT}
          />
          <div className="mt-4 border-t border-sky-200/70 px-1 pt-3 dark:border-sky-300/15">
            <div className="mb-1.5 flex items-center gap-2">
              <h3 className="text-sm font-semibold tracking-wide text-foreground">Recommendation</h3>
              {rec ? (
                <span className={`text-sm font-bold uppercase tracking-wide ${recommendationCommentClass(rec.action)}`}>
                  {recommendationActionDisplay(rec.action)}
                </span>
              ) : null}
            </div>
            <p className={`text-sm font-medium leading-snug sm:text-base ${recommendationCommentClass(rec?.action)}`}>
              {recComment}
            </p>
          </div>
        </section>

        <div className="min-w-0 space-y-3">
          <section className={`p-3 ${SUMMARY_PANE}`}>
            <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-subtle">Holding information</h3>
            {position ? (
              <div className="space-y-2">
                <dl className="grid grid-cols-3 gap-x-3">
                  <SummaryItem label="Qty" value={formatNumberMax2(position.quantity)} />
                  <SummaryItem label="Value" value={formatCurrency(position.value)} />
                  <SummaryItem
                    label="Gain"
                    value={
                      gain == null
                        ? "—"
                        : holdingMode === "watchlist"
                          ? `${formatSignedCurrency(gain)}${
                              gainPct == null ? "" : ` (${gainPct >= 0 ? "+" : ""}${Math.round(gainPct)}%)`
                            }`
                          : formatSignedCurrency(gain)
                    }
                  />
                </dl>
                {holdingMode === "watchlist" ? (
                  <dl className="grid grid-cols-2 gap-x-3">
                    <SummaryItem label="Average cost" value={formatCurrency(position.averageCost)} />
                    <SummaryItem label="Cost basis" value={formatCurrency(position.costBasis)} />
                  </dl>
                ) : null}
              </div>
            ) : (
              <p className="text-xs text-subtle sm:text-sm">Not held.</p>
            )}
          </section>

          <section className={`p-3 ${SUMMARY_PANE}`}>
            <div className="mb-2 flex items-center justify-between gap-3">
              <h3 className="text-[11px] font-semibold uppercase tracking-wide text-subtle">News</h3>
              {newsLoading ? <span className="text-[10px] text-subtle">Loading…</span> : null}
            </div>
            {newsItems.length > 0 ? (
              <div className="space-y-2">
                {newsItems.map((item) => (
                  <div key={item.id} className="border-b border-sky-200/80 pb-2 last:border-b-0 last:pb-0 dark:border-sky-300/15">
                    {item.url ? (
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="line-clamp-2 text-xs font-medium text-foreground hover:text-primary"
                      >
                        {item.title}
                      </a>
                    ) : (
                      <p className="line-clamp-2 text-xs font-medium text-foreground">{item.title}</p>
                    )}
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-subtle">
                      <span>{item.source}</span>
                      {item.publishedAtRaw ? <span>{formatNewsRelativeDate(item.publishedAt)}</span> : null}
                      {showAiScore && item.sentiment ? (
                        <span className="inline-flex items-center gap-1">
                          <span className={`h-1.5 w-1.5 rounded-full ${sentimentDotClass(item.sentiment)}`} />
                          {item.sentiment}
                        </span>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            ) : newsLoading ? null : (
              <p className="text-xs text-subtle">No news yet. Stories appear after the next refresh.</p>
            )}
          </section>
        </div>
      </div>

      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onOpenDetails();
        }}
        className="ui-hover-text text-xs font-semibold text-primary underline-offset-2 hover:underline"
      >
        Open details
      </button>
    </div>
  );
}
