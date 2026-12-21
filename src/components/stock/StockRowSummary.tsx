"use client";

import { dividendYieldPercent, selectedAnalystTarget } from "@/lib/ios-recommendation";
import { analystTargetUpsidePct, formatScore, formatUpsidePct } from "@/lib/marketFormat";
import { formatCompactCurrency, formatCurrency, formatDecimal, formatNumberMax2, formatPercent, formatSignedCurrency } from "@/lib/numberFormat";
import { recommendationActionDisplay } from "@/lib/recommendation";
import type { StockHolding } from "@/store/portfolioStore";

export type StockRowHoldingSummary = {
  quantity: number;
  averageCost: number;
  costBasis: number;
  value: number;
};

function recBadgeClass(action: string): string {
  const u = action.toUpperCase();
  if (u === "SELL") return "bg-red-600/12 text-red-700 dark:bg-red-400/18 dark:text-red-200";
  if (u === "REDUCE") return "bg-amber-500/15 text-amber-800 dark:bg-amber-400/20 dark:text-amber-200";
  if (u.startsWith("WAIT")) return "bg-muted/80 text-subtle dark:bg-white/[0.08]";
  return "bg-primary/15 text-primary dark:bg-primary/20 dark:text-primary";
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
  yearPct,
  holding,
  onOpenDetails,
}: {
  stock: StockHolding;
  yearPct: number | null;
  holding?: StockRowHoldingSummary | null;
  onOpenDetails: () => void;
}) {
  const target = selectedAnalystTarget(stock);
  const upside = analystTargetUpsidePct(stock.lastPrice, target.value);
  const rating = stock.analystAvg?.trim();
  const ratingValue =
    rating && !Number.isNaN(Number.parseFloat(rating)) ? formatDecimal(Number.parseFloat(rating)) : "—";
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
  const rec = stock.recommendation;

  return (
    <div className="space-y-3 bg-muted px-3 py-3 text-left sm:px-4">
      <section>
        <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-subtle">Stock information</h3>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-3 lg:grid-cols-4">
          <SummaryItem label="Name" value={stock.name?.trim() || "—"} />
          <SummaryItem label="Last" value={formatCurrency(stock.lastPrice ?? 0)} />
          <SummaryItem
            label="Today"
            value={stock.dailyChangePercent != null ? formatPercent(stock.dailyChangePercent, true) : "—"}
          />
          <SummaryItem label="1Y" value={yearPct != null ? formatPercent(yearPct, true) : "—"} />
          <SummaryItem label="Analyst rating" value={ratingValue} />
          <SummaryItem label="Analyst target" value={target.value != null ? formatCurrency(target.value) : "—"} />
          <SummaryItem label="Upside" value={formatUpsidePct(upside)} />
          <SummaryItem label="Score" value={stock.score != null ? formatScore(stock.score) : "—"} />
          <SummaryItem label="PEG" value={stock.peg != null && stock.peg > 0 ? formatDecimal(stock.peg) : "—"} />
          <SummaryItem
            label="Debt ratio"
            value={stock.debtToEquity != null && stock.debtToEquity >= 0 ? String(Math.round(stock.debtToEquity)) : "—"}
          />
          <SummaryItem
            label="Dividend"
            value={
              stock.dividendYield != null && stock.dividendYield > 0
                ? `${dividendYieldPercent(stock.dividendYield).toFixed(1)}%`
                : "—"
            }
          />
          <SummaryItem label="Sector" value={stock.sector?.trim() || "—"} />
          <SummaryItem
            label="Market cap"
            value={stock.marketCap != null ? formatCompactCurrency(stock.marketCap) : "—"}
          />
          <SummaryItem label="Type" value={stock.isETF === true ? "ETF" : stock.isETF === false ? "Stock" : "—"} />
        </dl>
      </section>

      <section>
        <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-subtle">Holding information</h3>
        {position ? (
          <dl className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-3 lg:grid-cols-4">
            <SummaryItem label="Quantity" value={formatNumberMax2(position.quantity)} />
            <SummaryItem label="Average cost" value={formatCurrency(position.averageCost)} />
            <SummaryItem label="Cost basis" value={formatCurrency(position.costBasis)} />
            <SummaryItem label="Value" value={formatCurrency(position.value)} />
            <SummaryItem
              label="Gain"
              value={
                gain == null
                  ? "—"
                  : `${formatSignedCurrency(gain)}${
                      gainPct == null ? "" : ` (${gainPct >= 0 ? "+" : ""}${Math.round(gainPct)}%)`
                    }`
              }
            />
          </dl>
        ) : (
          <p className="text-xs text-subtle sm:text-sm">Not held.</p>
        )}
      </section>

      <section>
        <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-subtle">Current recommendation</h3>
        {rec ? (
          <div className="space-y-1.5">
            <span
              className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide ${recBadgeClass(rec.action)}`}
            >
              {recommendationActionDisplay(rec.action)}
            </span>
            {rec.comments ? <p className="text-xs leading-snug text-foreground sm:text-sm">{rec.comments}</p> : null}
          </div>
        ) : (
          <p className="text-xs text-subtle sm:text-sm">
            {stock.excludeFromShortlist
              ? "Excluded from the shortlist, so no recommendation is generated."
              : "No current recommendation."}
          </p>
        )}
      </section>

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
