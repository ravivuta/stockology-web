"use client";

import { openTrade } from "@/components/trade/openTrade";
import { Button, Sparkline, Stat } from "@/components/ui/kit";
import { getCachedHistoricalPricePoints } from "@/lib/historical-price-cache";
import { formatScore, formatUpsidePct } from "@/lib/marketFormat";
import { formatCurrency, formatNumberMax2, formatWholeCurrency } from "@/lib/numberFormat";
import { recommendationTextClass } from "@/lib/recommendation";
import { scoreTextClass, upsideTextClass } from "./tiers";
import { suggestedShares, type WatchRow } from "./watchlistRows";

/** The one or two best names the engine says to buy now. Nothing shows when there are none. */
export function ReadyToBuy({ rows, onOpen }: { rows: WatchRow[]; onOpen: (symbol: string) => void }) {
  const ready = rows
    .filter(({ stock }) => ["BUY", "ADD"].includes(stock.recommendation?.action?.toUpperCase() ?? ""))
    .sort((a, b) => (b.stock.score ?? 0) - (a.stock.score ?? 0))
    .slice(0, 2);
  if (ready.length === 0) return null;

  return (
    <section aria-label="Ready to buy" className="grid border-t border-border md:grid-cols-2 md:gap-x-[72px]">
      {ready.map(({ stock: s, range, upside }, i) => {
        const add = s.quantity > 0;
        const verb = add ? "Add" : "Buy";
        const shares = suggestedShares(s.recommendation?.comments);
        const price = s.lastPrice ?? 0;
        const comments = s.recommendation?.comments ?? "";
        const note = comments.match(/Wash sale.*/)?.[0];
        return (
          <article key={s.symbol} className="max-md:border-border-subtle max-md:[&:not(:first-child)]:border-t py-7 md:pb-9">
            <div className="flex items-start gap-4">
              <h2 className="min-w-0 flex-1 text-[26px] leading-tight tracking-[-0.025em]">
                <button type="button" onClick={() => onOpen(s.symbol)} className="no-press max-w-full truncate text-left hover:underline hover:decoration-border-strong hover:underline-offset-4">
                  <span className={recommendationTextClass(s.recommendation?.action)}>{verb}</span> {s.name || s.symbol}
                </button>
              </h2>
              <Sparkline values={getCachedHistoricalPricePoints(s.symbol, 90)?.points.map((p) => p.close) ?? []} className="mt-1 shrink-0" />
            </div>
            <p className="mt-1.5 text-[15px] text-subtle">
              {add ? `You own ${formatNumberMax2(s.quantity)} shares. ` : "You don’t own it yet. "}
              {shares == null
                ? comments
                : add
                  ? "The price is under the level where you add."
                  : `The price is under its ${s.shortSMA}\u2011day average.`}
              {shares != null && note ? ` ${note}` : null}
            </p>
            <dl className="mt-5 grid max-w-[34rem] grid-cols-4 gap-x-4">
              <Stat label="Price">{formatCurrency(price)}</Stat>
              <Stat label={`${verb} under`}>{range ? formatCurrency(range.buy) : "—"}</Stat>
              <Stat label="To target">
                <span className={upsideTextClass(upside)}>{formatUpsidePct(upside).replace("-", "−")}</span>
              </Stat>
              <Stat label="Score">
                <span className={scoreTextClass(s.score)}>{formatScore(s.score)}</span>
              </Stat>
            </dl>
            <div className="mt-6 flex items-center gap-3">
              <Button
                look={i === 0 ? "primary" : "outline"}
                onClick={() => openTrade({ symbol: s.symbol, side: "BUY", quantity: shares ?? undefined, price: price || undefined })}
              >
                {verb} {shares != null ? `${shares} ${shares === 1 ? "share" : "shares"}` : s.symbol}
              </Button>
              {shares != null ? <span className="text-sm text-subtle">about {formatWholeCurrency(shares * price)}</span> : null}
            </div>
          </article>
        );
      })}
    </section>
  );
}
