"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { StockHolding } from "@/store/portfolioStore";
import { createClient, hasSupabaseConfig } from "@/lib/supabase/client";
import { fetchHistoricalPricePoints } from "@/lib/supabase-stock-history";
import { selectedAnalystTarget } from "@/lib/ios-recommendation";
import { analystTargetUpsidePct, formatScore } from "@/lib/marketFormat";
import { recommendationTextClass } from "@/lib/recommendation";
import { useShortlist } from "@/hooks/useShortlist";
import { formatCurrency, formatWholePercent } from "@/lib/numberFormat";
import { Button, Change, EmptyState, SectionTitle, Segmented, Sparkline } from "@/components/ui/kit";
import { openTrade } from "@/components/trade/openTrade";
import { cn } from "@/lib/utils";
import { gainPct, useMoney } from "@/components/dashboard/amounts";
import { HeatMap } from "@/components/dashboard/HeatMap";
import { moveOf, startMove } from "@/components/dashboard/moves";

type View = "all" | "actionable" | "shortlisted" | "heat";
const FIRST = 15;

/** About 50 points of the last trading year per symbol, for the small lines. */
function useYearLines(symbols: string) {
  const [lines, setLines] = useState<Record<string, number[]>>({});
  useEffect(() => {
    if (!symbols || !hasSupabaseConfig()) return;
    let cancelled = false;
    const supabase = createClient();
    for (const symbol of symbols.split(",")) {
      // Same request the chart makes, so this is served from its cache.
      void fetchHistoricalPricePoints(supabase, symbol, 400)
        .then(({ points }) => {
          if (cancelled) return;
          const year = points.slice(-252);
          setLines((prev) => ({ ...prev, [symbol]: year.filter((_, i) => i % 5 === 0 || i === year.length - 1).map((pt) => pt.close) }));
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [symbols]);
  return lines;
}

function scoreTextClass(score: number | null | undefined): string {
  if (score == null || !Number.isFinite(score)) return "text-subtle";
  if (score >= 90) return "text-emerald-600 dark:text-emerald-400";
  if (score >= 80) return "text-emerald-600/90 dark:text-emerald-300";
  if (score >= 70) return "text-primary";
  if (score >= 60) return "text-amber-600 dark:text-amber-300";
  return "text-loss";
}

function upsideTextClass(upside: number | null | undefined): string {
  if (upside == null || !Number.isFinite(upside)) return "text-subtle";
  if (upside > 50) return "text-emerald-600 dark:text-emerald-400";
  if (upside >= 25) return "text-orange-600 dark:text-orange-400";
  return "text-loss";
}

const TH = "whitespace-nowrap pb-2.5 pl-4 pr-0 text-right font-normal lg:pl-7";
const TD = "whitespace-nowrap pl-4 pr-0 text-right lg:pl-7";

function Row({ stock, line, ticker, i }: { stock: StockHolding; line: number[] | undefined; ticker: string; i: number }) {
  const { money } = useMoney();
  const price = stock.lastPrice ?? 0;
  const value = stock.quantity * price;
  const move = moveOf(stock);
  const today = stock.dailyChangePercent;
  const upside = analystTargetUpsidePct(stock.lastPrice, selectedAnalystTarget(stock).value);
  const gain = <Change value={price - stock.averageCost}>{gainPct(price, stock.averageCost)}</Change>;
  return (
    <tr className={cn("group relative h-14 border-b border-border-subtle hover:bg-row-hover", i < 14 && "rise")} style={{ "--i": i } as React.CSSProperties}>
      <th scope="row" className="w-full max-w-0 pl-0 pr-2 text-left font-normal">
        <Link href={`/stock/${encodeURIComponent(stock.symbol)}`} className="flex min-w-0 flex-col after:absolute after:inset-0 lg:flex-row lg:items-baseline">
          <span className="lg:w-[4.5rem] lg:shrink-0">
            <span className={ticker}>{stock.symbol}</span>
          </span>
          <span className="truncate text-subtle max-lg:text-sm">{stock.name}</span>
        </Link>
      </th>
      <td className={cn(TD, "max-sm:hidden")}>{formatCurrency(stock.lastPrice)}</td>
      <td className={cn(TD, "max-sm:hidden")}>
        <Change value={today}>{today == null ? "—" : formatWholePercent(today, true)}</Change>
      </td>
      <td className={cn(TD, "max-xl:hidden")}>
        <Sparkline values={line ?? []} className="align-middle" />
      </td>
      <td className={TD}>
        {money(value)}
        <span className="block text-sm sm:hidden">{gain}</span>
      </td>
      <td className={cn(TD, "max-sm:hidden")}>{gain}</td>
      <td className={cn(TD, "max-lg:hidden", stock.isETF ? "text-subtle" : scoreTextClass(stock.score))}>{stock.isETF ? "ETF" : stock.score != null ? formatScore(stock.score) : "—"}</td>
      <td className={cn(TD, "max-lg:hidden", upsideTextClass(upside))}>{upside == null ? "—" : formatWholePercent(upside, true)}</td>
      <td className={cn(TD, "min-w-[5.5rem]")}>
        {move ? (
          <button
            type="button"
            title={stock.recommendation?.comments}
            aria-label={`Record this trade: ${move.verb} ${move.size} ${stock.symbol}`}
            onClick={() => startMove(stock, move)}
            className={cn("relative z-[1] -mr-2 min-h-11 rounded-lg px-2 font-semibold hover:bg-muted", move.ink)}
          >
            {move.side === "SELL" && move.size.startsWith("All") ? "Sell all" : `${move.verb} ${move.size}`}
          </button>
        ) : (
          <span className={stock.recommendation ? recommendationTextClass(stock.recommendation.action) : "text-subtle"} title={stock.recommendation?.comments}>
            {stock.recommendation ? "Wait" : "—"}
          </span>
        )}
      </td>
    </tr>
  );
}

export function Holdings({ held }: { held: StockHolding[] }) {
  const [view, setView] = useState<View>("all");
  const [all, setAll] = useState(false);
  const { isShortlisted, tickerClass } = useShortlist();
  const lines = useYearLines(useMemo(() => held.map((s) => s.symbol).sort().join(","), [held]));
  const rows = useMemo(
    () =>
      held
        .filter((s) => (view === "actionable" ? moveOf(s) : view === "shortlisted" ? isShortlisted(s) : true))
        .sort((a, b) => b.quantity * (b.lastPrice ?? 0) - a.quantity * (a.lastPrice ?? 0)),
    [held, view, isShortlisted]
  );

  if (held.length === 0) {
    return (
      <EmptyState
        title="No holdings yet"
        action={
          <>
            <Button onClick={() => openTrade({ side: "BUY" })}>Record your first trade</Button>
            <Button look="quiet" href="/portfolio">
              Open portfolio
            </Button>
          </>
        }
      >
        Record a trade or import a CSV and your stocks appear here with their gains and next steps.
      </EmptyState>
    );
  }

  return (
    <section>
      <SectionTitle
        note={rows.length}
        action={
          <Segmented<View>
            label="Show holdings"
            value={view}
            onChange={setView}
            options={[
              { value: "all", label: "All" },
              { value: "actionable", label: "Actionable" },
              { value: "shortlisted", label: "Shortlisted" },
              { value: "heat", label: "Heat map" },
            ]}
          />
        }
      >
        Holdings
      </SectionTitle>
      {view === "heat" ? (
        <HeatMap stocks={held} />
      ) : rows.length === 0 ? (
        <p className="border-y border-border-subtle py-10 text-[15px] text-subtle">
          {view === "actionable" ? "Every holding says wait right now." : "None of your holdings are on the shortlist."}
        </p>
      ) : (
        <>
          <table className="w-full text-[15px]">
            <thead>
              <tr className="border-b border-border text-xs text-subtle">
                <th scope="col" className="pb-2.5 pl-0 text-left font-normal">
                  Company
                </th>
                <th scope="col" className={cn(TH, "max-sm:hidden")}>
                  Price
                </th>
                <th scope="col" className={cn(TH, "max-sm:hidden")}>
                  Today
                </th>
                <th scope="col" className={cn(TH, "max-xl:hidden")}>
                  1 year
                </th>
                <th scope="col" className={TH}>
                  Value
                </th>
                <th scope="col" className={cn(TH, "max-sm:hidden")}>
                  Gain
                </th>
                <th scope="col" className={cn(TH, "max-lg:hidden")}>
                  Score
                </th>
                <th scope="col" className={cn(TH, "max-lg:hidden")}>
                  To target
                </th>
                <th scope="col" className={TH}>
                  Next step
                </th>
              </tr>
            </thead>
            <tbody>
              {(all ? rows : rows.slice(0, FIRST)).map((s, i) => (
                <Row key={s.symbol} stock={s} line={lines[s.symbol]} ticker={tickerClass(s)} i={i} />
              ))}
            </tbody>
          </table>
          <div className="mt-2 flex flex-wrap items-center gap-x-6">
            {rows.length > FIRST ? (
              <button type="button" onClick={() => setAll(!all)} className="min-h-11 text-sm text-subtle hover:text-foreground">
                {all ? "Show fewer" : `Show all ${rows.length}`}
              </button>
            ) : null}
            <Link href="/portfolio" className="inline-flex min-h-11 items-center text-sm text-subtle hover:text-foreground">
              Open portfolio
            </Link>
            <p className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 text-xs text-subtle sm:ml-auto">
              <span className="text-emerald-700 dark:text-emerald-400">Shortlisted by risk and score</span>
              <span className="text-blue-700 dark:text-blue-400">Pinned or removed by you</span>
              <span>
                <span className="rounded-sm border border-current px-0.5">ETF</span> outlined
              </span>
            </p>
          </div>
        </>
      )}
    </section>
  );
}
