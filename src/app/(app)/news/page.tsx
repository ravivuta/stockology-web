"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import { NewsListSkeleton } from "@/components/route-loading/page-skeletons/news";
import { Button, EmptyState, PageHeader, Segmented } from "@/components/ui/kit";
import { fixedIncomeTotal } from "@/lib/fixed-income-accounts";
import {
  fetchNewsFeedFromSupabase,
  filterNewsItems,
  refreshNewsSentimentFromSupabase,
  type NewsFeedItem,
} from "@/lib/news-feed";
import { computeLivePortfolioTotal } from "@/lib/portfolio-net-worth-series";
import { createClient, hasSupabaseConfig } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { usePortfolioStore } from "@/store/portfolioStore";
import { MarketPanel, SentimentPanel } from "./NewsSide";
import { NewsStory, STOCK_GRID, STORY_GRID, newsDay, type NewsDay } from "./NewsStory";
import { useTickerClass } from "@/hooks/useShortlist";

type FeedFilter = "all" | "macro" | "portfolio";

const DAYS: NewsDay[] = ["Today", "Yesterday", "Earlier"];

export default function NewsPage() {
  const stocks = usePortfolioStore((s) => s.stocks);
  const cash = usePortfolioStore((s) => s.cashBalance);
  const fixedIncomeByAccount = usePortfolioStore((s) => s.fixedIncomeByAccount);
  const traderModeEnabled = usePortfolioStore((s) => s.traderModeEnabled);
  const useAISentimentForRecommendations = usePortfolioStore((s) => s.useAISentimentForRecommendations);
  // Investor mode / AI-score-off: still show headlines; only hide sentiment chrome.
  const showSentiment = traderModeEnabled === true && useAISentimentForRecommendations === true;
  const tickerClass = useTickerClass();
  const bySymbol = useMemo(() => new Map(stocks.map((s) => [s.symbol.toUpperCase(), s])), [stocks]);
  const total = useMemo(
    () => computeLivePortfolioTotal(stocks, cash, fixedIncomeTotal(fixedIncomeByAccount)),
    [stocks, cash, fixedIncomeByAccount]
  );
  const symbolsKey = useMemo(() => [...bySymbol.keys()].sort().join(","), [bySymbol]);

  const [items, setItems] = useState<NewsFeedItem[]>([]);
  const [searchText, setSearchText] = useState("");
  const [feedFilter, setFeedFilter] = useState<FeedFilter>("all");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!hasSupabaseConfig()) {
      setItems([]);
      setLoadError(null);
      setLoading(false);
      return;
    }
    const currentStocks = usePortfolioStore.getState().stocks;
    setLoadError(null);
    try {
      const supabase = createClient();
      try {
        await refreshNewsSentimentFromSupabase(supabase, currentStocks);
      } catch (refreshError) {
        console.warn("[news sentiment refresh]", refreshError);
      }
      const { items: next, error } = await fetchNewsFeedFromSupabase(supabase, currentStocks);
      if (error) setLoadError(error);
      setItems(next);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Could not load news");
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setLoading(true);
    void load();
  }, [symbolsKey, load]);

  const { macroItems, stockItems } = useMemo(
    () => ({
      macroItems: items.filter((i) => i.symbol === "MACRO"),
      stockItems: items.filter((i) => i.symbol !== "MACRO" && bySymbol.has(i.symbol)),
    }),
    [items, bySymbol]
  );
  const scopedItems = feedFilter === "macro" ? macroItems : feedFilter === "portfolio" ? stockItems : items;
  const filtered = useMemo(() => filterNewsItems(scopedItems, searchText), [scopedItems, searchText]);

  const searching = searchText.trim() !== "";
  const noConfig = !hasSupabaseConfig();
  const countLabel = `${filtered.length} ${filtered.length === 1 ? "headline" : "headlines"}${searching ? " found" : ""}`;

  const withCount = (label: string, count: number) => (loading || loadError ? label : `${label} ${count}`);

  const shareOf = (symbol: string): number | null => {
    const s = bySymbol.get(symbol);
    const value = (s?.quantity ?? 0) * (s?.lastPrice ?? 0);
    return value > 0 && total > 0 ? (value / total) * 100 : null;
  };

  if (noConfig) {
    return (
      <>
        <PageHeader title="News" />
        <EmptyState title="News isn’t available here">
          When the app is connected to your account, headlines for your stocks appear here once they’ve been processed.
        </EmptyState>
      </>
    );
  }

  return (
    <>
      <PageHeader title="News" note={<span role="status">{loading || loadError ? "" : countLabel}</span>} />

      <div className="min-[1360px]:grid min-[1360px]:grid-cols-[minmax(0,1fr)_304px] min-[1360px]:gap-x-14">
        <aside
          aria-label="Market"
          className="mb-6 border-t border-border min-[1360px]:sticky min-[1360px]:top-24 min-[1360px]:col-start-2 min-[1360px]:row-start-1 min-[1360px]:mb-0 min-[1360px]:space-y-10 min-[1360px]:self-start min-[1360px]:border-0"
        >
          <MarketPanel />
          {showSentiment && !loading ? <SentimentPanel items={items} bySymbol={bySymbol} tickerClass={tickerClass} /> : null}
        </aside>

        <div className="min-w-0 min-[1360px]:col-start-1 min-[1360px]:row-start-1">
          <div className="mb-7 flex flex-col gap-3 sm:flex-row-reverse sm:items-center sm:justify-between">
            <div className="relative sm:w-64">
              <Search
                className="pointer-events-none absolute left-3.5 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-subtle"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Symbol, headline or source"
                className="field-input w-full !pl-10 text-[15px]"
                aria-label="Search news"
              />
            </div>
            <Segmented
              label="Show news about"
              value={feedFilter}
              onChange={setFeedFilter}
              className="[&>button]:min-h-11 sm:[&>button]:min-h-9"
              options={[
                { value: "all", label: withCount("All", items.length) },
                { value: "portfolio", label: withCount("My stocks", stockItems.length) },
                { value: "macro", label: withCount("Market", macroItems.length) },
              ]}
            />
          </div>

          {loadError ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-y border-border py-5" role="alert">
              <p className="min-w-0 flex-1 text-[15px] text-error">{loadError}</p>
              <Button
                small
                disabled={loading}
                onClick={() => {
                  setLoading(true);
                  void load();
                }}
              >
                Try again
              </Button>
            </div>
          ) : null}

          {loading ? (
            <div role="status" aria-label="Loading headlines">
              <NewsListSkeleton />
            </div>
          ) : filtered.length > 0 ? (
            DAYS.map((day) => {
              const rows = filtered.filter((i) => newsDay(i.publishedAt) === day);
              if (rows.length === 0) return null;
              const first = rows[0] === filtered[0];
              return (
                <section key={day} className="mb-10">
                  <div className={cn("flex min-h-9 items-center pb-2", STORY_GRID)}>
                    <h2 className="text-base font-semibold">
                      {day}
                      <span className="ml-2.5 text-sm font-normal text-subtle">{rows.length}</span>
                    </h2>
                    {first && feedFilter !== "macro" ? (
                      <div className={cn("hidden text-xs text-subtle", STOCK_GRID)} aria-hidden="true">
                        <span>Stock</span>
                        <span className="text-right">Price</span>
                        <span className="text-right">Of portfolio</span>
                      </div>
                    ) : null}
                  </div>
                  <ul>
                    {rows.map((item) => (
                      <NewsStory
                        key={item.id}
                        item={item}
                        day={day}
                        lead={item === filtered[0] && !searching}
                        index={filtered.indexOf(item)}
                        stock={bySymbol.get(item.symbol)}
                        share={shareOf(item.symbol)}
                        tickerClass={tickerClass(item.symbol)}
                        showSentiment={showSentiment}
                      />
                    ))}
                  </ul>
                </section>
              );
            })
          ) : loadError ? null : (
            <EmptyState
              title={items.length > 0 ? "No headlines match" : "No headlines yet"}
              action={
                items.length > 0 ? (
                  <Button
                    onClick={() => {
                      setSearchText("");
                      setFeedFilter("all");
                    }}
                  >
                    Show all headlines
                  </Button>
                ) : null
              }
            >
              {items.length > 0
                ? "Try another filter or search."
                : "New stories appear after sentiment runs for your stocks, plus market stories when available."}
            </EmptyState>
          )}
          {!loading && filtered.some((i) => i.symbol !== "MACRO") ? (
            <p className="flex flex-wrap gap-x-5 gap-y-1 border-t border-border pt-4 text-xs text-subtle">
              <span>
                <span className="font-semibold text-emerald-700 dark:text-emerald-400">Green</span> on the shortlist
              </span>
              <span>
                <span className="font-semibold text-blue-700 dark:text-blue-400">Blue</span> pinned or removed by you
              </span>
              <span>
                <span className="font-semibold text-foreground">Plain</span> not on the shortlist
              </span>
              <span>
                <span className="rounded-sm border border-current px-0.5 font-semibold">Outlined</span> ETF
              </span>
            </p>
          ) : null}
        </div>
      </div>
    </>
  );
}
