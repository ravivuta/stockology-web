"use client";

import { useState, type ReactNode } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { ArrowDown } from "lucide-react";
import { StockRowSummary } from "@/components/stock/StockRowSummary";
import { SortableHeaderCell, type SortDirection } from "@/components/ui/SortableHeaderCell";
import { Change, Chevron, Collapse, IconButton } from "@/components/ui/kit";
import type { positionMetrics } from "@/components/portfolio/holdingsMath";
import { BuyScale } from "@/app/(app)/watchlist/BuyScale";
import type { BuyRange } from "@/app/(app)/watchlist/watchlistRows";
import { dividendYieldPercent } from "@/lib/ios-recommendation";
import { formatScore, formatUpsidePct } from "@/lib/marketFormat";
import { formatCurrency, formatDecimal, formatNumberMax2, formatPercent, formatWholeCurrency, formatWholePercent } from "@/lib/numberFormat";
import { recommendationActionDisplay, recommendationTextClass } from "@/lib/recommendation";
import { cn } from "@/lib/utils";
import type { StockHolding } from "@/store/portfolioStore";

export type SortKey =
  | "symbol"
  | "shares"
  | "analyst"
  | "averageCost"
  | "costBasis"
  | "lastPrice"
  | "value"
  | "gainLoss"
  | "yield"
  | "peg"
  | "debt"
  | "upside"
  | "score"
  | "today"
  | "year"
  | "signal";

export type HoldingsView = "position" | "research" | "buyTarget";

export type HoldingRow = {
  stock: StockHolding;
  metrics: ReturnType<typeof positionMetrics>;
  /** Part of everything in the chosen account, 0 to 100. */
  share: number;
  /** The same, against the largest holding shown. Draws the small bar. */
  shareBar: number;
  year: number | null;
  upside: number | null;
  /** Green for shortlisted, blue for pinned or removed by hand. */
  tickerClass: string;
  /** The same in words, for screen readers and on hover. */
  shortlistNote: string | null;
  range: BuyRange | null;
};

type Column = {
  key: SortKey | "share" | "buyTarget" | "buyUnder";
  label: string;
  title?: string;
  cell: (row: HoldingRow) => ReactNode;
  className?: string;
};
type ColumnKey = Exclude<SortKey, "symbol"> | "share" | "buyTarget" | "buyUnder";

const MINUS = (text: string) => text.replace(/^-/, "−");
const percent = (n: number | null | undefined) => (n != null && Number.isFinite(n) ? MINUS(formatPercent(n, true)) : "—");
const NONE = <span className="text-subtle">—</span>;

function scoreTextClass(score: number | null | undefined): string {
  if (score == null || !Number.isFinite(score)) return "text-subtle";
  if (score >= 90) return "text-emerald-600 dark:text-emerald-400";
  if (score >= 80) return "text-emerald-600/90 dark:text-emerald-300";
  if (score >= 70) return "text-primary dark:text-primary";
  if (score >= 60) return "text-amber-600 dark:text-amber-300";
  if (score >= 50) return "text-[color:var(--status-loss)]";
  return "text-[color:var(--status-loss)]";
}

function analystRatingTextClass(value: string | null | undefined): string {
  const rating = typeof value === "string" ? Number.parseFloat(value) : Number.NaN;
  if (!Number.isFinite(rating)) return "text-subtle";
  if (rating >= 4.5) return "text-emerald-600 dark:text-emerald-400";
  if (rating >= 4.0) return "text-emerald-600/90 dark:text-emerald-300";
  if (rating >= 3.5) return "text-primary dark:text-primary";
  if (rating >= 3.0) return "text-amber-600 dark:text-amber-300";
  if (rating >= 2.5) return "text-[color:var(--status-loss)]";
  return "text-[color:var(--status-loss)]";
}

function pegTextClass(peg: number | null | undefined): string {
  if (peg == null || !Number.isFinite(peg) || peg <= 0) return "text-subtle";
  if (peg <= 1) return "text-emerald-700 dark:text-emerald-400";
  if (peg > 2) return "text-[color:var(--status-loss)]";
  return "text-foreground";
}

function debtRatioTextClass(raw: number | null | undefined): string {
  if (raw == null || !Number.isFinite(raw) || raw < 0) return "text-subtle";
  const ratio = raw > 1 ? raw / 100 : raw;
  if (ratio < 0.5) return "text-emerald-700 dark:text-emerald-400";
  if (ratio > 1) return "text-[color:var(--status-loss)]";
  return "text-foreground";
}

function upsideTextClass(upside: number | null | undefined): string {
  if (upside == null || !Number.isFinite(upside)) return "text-subtle";
  if (upside > 50) return "text-emerald-600 dark:text-emerald-400";
  if (upside >= 25) return "text-orange-600 dark:text-orange-400";
  return "text-[color:var(--status-loss)]";
}

type PortfolioValueTone = "green" | "yellow" | "orange" | "red";

/** Match iOS paid-vs-limit thresholds. */
function costBasisTone(costBasis: number, stockLimit: number): PortfolioValueTone {
  const limit = stockLimit > 0 ? stockLimit : 10_000;
  if (costBasis > limit * 2) return "red";
  if (costBasis < limit) return "green";
  if (costBasis < limit * 1.5) return "yellow";
  return "orange";
}

function costBasisTextClass(tone: PortfolioValueTone): string {
  switch (tone) {
    case "green":
      return "text-[var(--rec-buy)]";
    case "yellow":
      return "text-[var(--home-chart-cash-line)]";
    case "orange":
      return "text-[var(--rec-caution)]";
    case "red":
      return "text-[var(--chart-loss)]";
  }
}

const tier = (className: string, text: string) => <span className={className}>{text}</span>;

function gainOf({ metrics }: HoldingRow) {
  const amount = metrics.value - metrics.costBasis;
  return { amount, pct: metrics.costBasis > 0 ? (amount / metrics.costBasis) * 100 : null };
}

function NextStep({ stock }: { stock: StockHolding }) {
  const action = stock.recommendation?.action;
  if (!action) return NONE;
  const text = recommendationActionDisplay(action);
  return (
    <span className={cn("font-medium", recommendationTextClass(action))} title={stock.recommendation?.comments || undefined}>
      {text.charAt(0) + text.slice(1).toLowerCase()}
    </span>
  );
}

const COLUMN: Record<ColumnKey, Column> = {
  shares: { key: "shares", label: "Shares", cell: ({ metrics }) => formatNumberMax2(metrics.quantity), className: "hidden xl:table-cell" },
  lastPrice: { key: "lastPrice", label: "Price", cell: ({ stock }) => formatCurrency(stock.lastPrice ?? 0) },
  today: {
    key: "today",
    label: "Today",
    cell: ({ stock }) => <Change value={stock.dailyChangePercent}>{percent(stock.dailyChangePercent)}</Change>,
  },
  year: { key: "year", label: "1 year", title: "Change from the adjusted close about a year ago", cell: ({ year }) => percent(year) },
  averageCost: { key: "averageCost", label: "Avg cost", cell: ({ metrics }) => formatCurrency(metrics.averageCost) },
  costBasis: {
    key: "costBasis",
    label: "Paid",
    cell: ({ metrics, stock }) => {
      const tone = costBasisTone(metrics.costBasis, stock.stockLimit ?? 10_000);
      return <span className={cn("font-medium", costBasisTextClass(tone))}>{formatWholeCurrency(metrics.costBasis)}</span>;
    },
  },
  value: { key: "value", label: "Value", cell: ({ metrics }) => formatWholeCurrency(metrics.value) },
  share: {
    key: "share",
    label: "Share of total",
    className: "hidden xl:table-cell",
    cell: ({ share, shareBar }) => (
      <span className="inline-flex items-center gap-2.5">
        {formatWholePercent(share)}
        <span className="h-1 w-12 rounded-full bg-border" aria-hidden="true">
          <span className="grow-x block h-full rounded-full bg-foreground" style={{ width: `${shareBar}%` }} />
        </span>
      </span>
    ),
  },
  gainLoss: {
    key: "gainLoss",
    label: "Gain",
    cell: (row) => {
      const { amount, pct } = gainOf(row);
      return (
        <Change value={amount}>
          <span className="hidden font-medium xl:inline">{`${amount >= 0 ? "+" : ""}${formatWholeCurrency(amount)}`}</span>
          <span className="xl:ml-3 xl:inline-block xl:w-12">{pct == null ? "—" : `${Math.round(pct) >= 0 ? "+" : "−"}${Math.abs(Math.round(pct))}%`}</span>
        </Change>
      );
    },
  },
  yield: {
    key: "yield",
    label: "Dividend",
    title: "Dividends paid in a year, as a share of the price",
    cell: ({ stock }) => (stock.dividendYield != null && stock.dividendYield > 0 ? `${dividendYieldPercent(stock.dividendYield).toFixed(1)}%` : NONE),
  },
  analyst: {
    key: "analyst",
    label: "Analysts",
    title: "Average analyst rating, out of 5",
    cell: ({ stock }) => {
      const rating = Number.parseFloat(stock.analystAvg ?? "");
      return Number.isFinite(rating) ? tier(analystRatingTextClass(stock.analystAvg), formatDecimal(rating)) : NONE;
    },
  },
  peg: {
    key: "peg",
    label: "PEG",
    title: "Price against earnings growth. 1 or less is cheap for its growth",
    cell: ({ stock }) => (stock.peg != null && stock.peg > 0 ? tier(pegTextClass(stock.peg), formatDecimal(stock.peg)) : NONE),
  },
  debt: {
    key: "debt",
    label: "Debt ratio",
    title: "Debt against shareholders’ equity",
    cell: ({ stock }) =>
      stock.debtToEquity != null && stock.debtToEquity >= 0
        ? tier(debtRatioTextClass(stock.debtToEquity), String(Math.round(stock.debtToEquity)))
        : NONE,
  },
  upside: {
    key: "upside",
    label: "Upside",
    title: "From today’s price to the analysts’ target",
    cell: ({ upside }) => (upside == null ? NONE : tier(upsideTextClass(upside), MINUS(formatUpsidePct(upside)))),
  },
  score: {
    key: "score",
    label: "Score",
    title: "Risk and return score, out of 100",
    cell: ({ stock }) => (stock.score != null ? tier(scoreTextClass(stock.score), formatScore(stock.score)) : NONE),
  },
  signal: { key: "signal", label: "Next step", cell: ({ stock }) => <NextStep stock={stock} /> },
  buyTarget: {
    key: "buyTarget",
    label: "Price vs Buy/Target",
    className: "min-w-[320px]",
    cell: ({ range }) => <BuyScale range={range} order={0} tall />,
  },
  buyUnder: {
    key: "buyUnder",
    label: "Next Buy@",
    className: "hidden xl:table-cell",
    cell: ({ range }) => (range ? formatCurrency(range.buy) : NONE),
  },
};

const VIEWS: Record<HoldingsView, Column[]> = {
  position: [COLUMN.shares, COLUMN.lastPrice, COLUMN.today, COLUMN.averageCost, COLUMN.costBasis, COLUMN.value, COLUMN.share, COLUMN.gainLoss, COLUMN.signal],
  research: [COLUMN.lastPrice, COLUMN.today, COLUMN.year, COLUMN.yield, COLUMN.analyst, COLUMN.peg, COLUMN.debt, COLUMN.upside, COLUMN.score, COLUMN.signal],
  buyTarget: [COLUMN.buyTarget, COLUMN.gainLoss, COLUMN.upside, COLUMN.score],
};

const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: "symbol", label: "Symbol" },
  ...(["value", "gainLoss", "today", "year", "lastPrice", "shares", "averageCost", "costBasis", "yield", "analyst", "peg", "debt", "upside", "score", "signal"] as const).map(
    (key) => ({ value: key, label: COLUMN[key].label })
  ),
];

/** On a phone the second line shows whatever the list is sorted by; these are always on the row already. */
const ON_PHONE_ROW = new Set<SortKey>(["symbol", "value", "gainLoss", "signal", "today", "lastPrice"]);
const PHONE_MORE = ["shares", "averageCost", "costBasis", "share", "year", "yield", "analyst", "peg", "debt", "upside", "score", "buyTarget"] as const;

const SHORTLIST_HELP =
  "Green ticker is a holding shortlisted by risk and score. Blue ticker is a holding you pinned, or a holding you removed from the auto shortlist. Other holdings use the normal text color. Open a holding to see the heart. The heart is filled when you hold the name and an outline when you do not. A blue heart with no slash is pinned. A green heart with no slash is shortlisted by risk and score. A heart in the normal text color with a slash is not shortlisted. A blue heart with a slash is a holding you removed from the auto shortlist.";

const GREEN = "text-emerald-700 dark:text-emerald-400";
const BLUE = "text-blue-700 dark:text-blue-400";

function Company({ row }: { row: HoldingRow }) {
  const { stock, tickerClass, shortlistNote } = row;
  const name = stock.name?.trim() ?? "";
  return (
    <span className="block min-w-0">
      <span className={cn("inline-block text-[15px]", tickerClass)} title={shortlistNote ?? undefined}>
        <span className={stock.isETF === true ? "-ml-px rounded-sm border border-current px-1" : undefined}>{stock.symbol}</span>
        {shortlistNote ? <span className="sr-only">, {shortlistNote}</span> : null}
      </span>
      <span className="block truncate text-xs text-subtle">
        {name && name !== stock.symbol ? name : null}
        {stock.isETF === true && !/\bETF\b/i.test(name) ? " ETF" : null}
      </span>
    </span>
  );
}

export function HoldingsTable({
  rows,
  view,
  sort,
  direction,
  onSort,
  onFlip,
  onOpen,
}: {
  rows: HoldingRow[];
  view: HoldingsView;
  sort: SortKey;
  direction: SortDirection;
  onSort: (key: SortKey) => void;
  onFlip: () => void;
  onOpen: (symbol: string) => void;
}) {
  const reduce = useReducedMotion();
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const columns = VIEWS[view];
  // Measuring every row is only cheap for short lists.
  const slide = !reduce && rows.length <= 60;

  function toggle(symbol: string) {
    setExpanded((current) => {
      const next = new Set(current);
      if (!next.delete(symbol)) next.add(symbol);
      return next;
    });
  }

  const summary = (row: HoldingRow) => (
    <StockRowSummary stock={row.stock} holdingMode="portfolio" holding={row.metrics} onOpenDetails={() => onOpen(row.stock.symbol)} />
  );
  const expander = (symbol: string, className: string) => (
    <IconButton
      label={expanded.has(symbol) ? `Show less about ${symbol}` : `Show more about ${symbol}`}
      aria-expanded={expanded.has(symbol)}
      className={className}
      onClick={(event) => {
        event.stopPropagation();
        toggle(symbol);
      }}
    >
      <Chevron open={expanded.has(symbol)} />
    </IconButton>
  );

  return (
    <>
      <div className="flex items-center gap-1 border-b border-border pb-2 md:hidden">
        <label className="flex items-center gap-1 text-sm text-subtle">
          Sort by
          <select
            value={sort}
            onChange={(e) => onSort(e.target.value as SortKey)}
            className="min-h-11 rounded-lg bg-background pr-1 text-sm font-medium text-foreground"
          >
            {SORT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <IconButton label={direction === "asc" ? "Lowest first. Switch to highest first" : "Highest first. Switch to lowest first"} onClick={onFlip}>
          <ArrowDown className={cn("h-4 w-4 transition-transform duration-300", direction === "asc" && "rotate-180")} strokeWidth={1.75} />
        </IconButton>
      </div>

      <ul className="md:hidden">
        {rows.map((row, i) => {
          const { stock, metrics } = row;
          const gain = gainOf(row);
          const extra = ON_PHONE_ROW.has(sort) ? null : COLUMN[sort as Exclude<SortKey, "symbol">];
          return (
            <motion.li key={stock.symbol} layout={slide ? "position" : false} layoutDependency={`${sort}${direction}`} transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }} className="border-b border-border-subtle">
              <div className="rise flex items-center" style={{ "--i": i } as React.CSSProperties}>
                <button type="button" onClick={() => onOpen(stock.symbol)} className="no-press flex min-w-0 flex-1 items-center gap-4 py-3 text-left">
                  <span className="min-w-0 flex-1">
                    <Company row={row} />
                    <span className="mt-1 block whitespace-nowrap text-xs">
                      {formatCurrency(stock.lastPrice ?? 0)}{" "}
                      <Change value={stock.dailyChangePercent}>{percent(stock.dailyChangePercent)}</Change>
                    </span>
                  </span>
                  <span className="text-right">
                    <span className="block text-[15px]">{formatWholeCurrency(metrics.value)}</span>
                    <span className="block text-xs">
                      {extra ? (
                        <>
                          <span className="text-subtle">{extra.label}</span> {extra.cell(row)}
                        </>
                      ) : (
                        <Change value={gain.amount}>
                          {`${gain.amount >= 0 ? "+" : ""}${formatWholeCurrency(gain.amount)}`}
                          {gain.pct == null ? "" : ` (${Math.abs(Math.round(gain.pct))}%)`}
                        </Change>
                      )}
                    </span>
                    <span className="mt-1 block text-xs">
                      {view === "buyTarget" ? (
                        <Change value={gain.amount}>
                          {`${gain.amount >= 0 ? "+" : ""}${formatWholeCurrency(gain.amount)}`}
                          {gain.pct == null ? "" : ` (${Math.abs(Math.round(gain.pct))}%)`}
                        </Change>
                      ) : (
                        <NextStep stock={stock} />
                      )}
                    </span>
                  </span>
                </button>
                {expander(stock.symbol, "-mr-3")}
              </div>
              <Collapse open={expanded.has(stock.symbol)}>
                <dl className="grid grid-cols-3 gap-x-4 gap-y-4 pb-5 pt-2">
                  {PHONE_MORE.map((key) => (
                    <div key={key} className="min-w-0">
                      <dt className="text-xs text-subtle">{COLUMN[key].label}</dt>
                      <dd className="text-sm">{key === "share" ? formatWholePercent(row.share) : COLUMN[key].cell(row)}</dd>
                    </div>
                  ))}
                </dl>
                {summary(row)}
              </Collapse>
            </motion.li>
          );
        })}
      </ul>

      <table className="hidden w-full border-separate border-spacing-0 text-[15px] md:table">
        <thead className="sticky top-16 z-10 bg-background shadow-[inset_0_-1px_0_var(--theme-border)] lg:top-20">
          <tr>
            <SortableHeaderCell label="Symbol" title={SHORTLIST_HELP} column="symbol" activeColumn={sort} direction={direction} onSort={onSort} className="first:pl-[34px]" />
            {columns.map((column) =>
              column.key === "share" || column.key === "buyTarget" || column.key === "buyUnder" ? (
                <th key={column.key} scope="col" className={cn("whitespace-nowrap px-3 text-right text-xs font-normal text-subtle", column.className)}>
                  {column.label}
                </th>
              ) : (
                <SortableHeaderCell
                  key={column.key}
                  label={column.label}
                  title={column.title}
                  column={column.key}
                  activeColumn={sort}
                  direction={direction}
                  onSort={onSort}
                  align="right"
                  className={cn("px-2 xl:px-3", column.className)}
                />
              )
            )}
          </tr>
        </thead>
        {rows.map((row, i) => {
          const { symbol } = row.stock;
          return (
            <motion.tbody
              key={symbol}
              layout={slide ? "position" : false}
              layoutDependency={`${sort}${direction}`}
              transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
            >
              <tr
                className="rise cursor-pointer transition-colors duration-150 hover:bg-row-hover"
                style={{ "--i": i } as React.CSSProperties}
                onClick={() => onOpen(symbol)}
              >
                <th scope="row" className="h-[60px] border-b border-border-subtle p-0 text-left font-normal">
                  <span className="flex items-center">
                    {expander(symbol, "-ml-3 mr-0.5")}
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        onOpen(symbol);
                      }}
                      className="no-press w-24 min-w-0 py-2 text-left lg:w-28 xl:w-40"
                    >
                      <Company row={row} />
                    </button>
                  </span>
                </th>
                {columns.map((column) => (
                  <td key={column.key} className={cn("whitespace-nowrap border-b border-border-subtle px-2 text-right last:pr-0 xl:px-3", column.className)}>
                    {column.cell(row)}
                  </td>
                ))}
              </tr>
              <tr>
                <td colSpan={columns.length + 1} className="p-0">
                  <Collapse open={expanded.has(symbol)} className="border-b border-border">
                    {summary(row)}
                  </Collapse>
                </td>
              </tr>
            </motion.tbody>
          );
        })}
      </table>

      <p className="mt-4 flex flex-wrap gap-x-6 gap-y-1 text-xs text-subtle" title={SHORTLIST_HELP}>
        <span>
          <span className={cn("font-semibold", GREEN)}>Green</span> is shortlisted for you
        </span>
        <span>
          <span className={cn("font-semibold", BLUE)}>Blue</span> is pinned or removed by you
        </span>
        <span>
          <span className="rounded-sm border border-current px-1 font-semibold text-foreground">Outlined</span> is an ETF
        </span>
      </p>
    </>
  );
}
