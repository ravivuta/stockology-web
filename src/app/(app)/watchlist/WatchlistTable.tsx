"use client";

import { Fragment, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { X } from "lucide-react";
import { ShortlistHeart } from "@/components/stock/ShortlistHeart";
import { StockRowSummary } from "@/components/stock/StockRowSummary";
import { SortableHeaderCell, type SortDirection } from "@/components/ui/SortableHeaderCell";
import { Button, Chevron, Collapse, IconButton, Stat } from "@/components/ui/kit";
import { dividendYieldPercent, selectedAnalystTarget, symbolShortlistTextClass } from "@/lib/ios-recommendation";
import { formatScore, formatUpsidePct } from "@/lib/marketFormat";
import { formatCurrency, formatDecimal, formatPercent } from "@/lib/numberFormat";
import { recommendationActionDisplay, recommendationTextClass } from "@/lib/recommendation";
import { cn } from "@/lib/utils";
import type { StockHolding } from "@/store/portfolioStore";
import { analystRatingTextClass, debtRatioTextClass, pegTextClass, scoreTextClass, upsideTextClass } from "./tiers";
import { BuyScale, ScaleHeader } from "./BuyScale";
import { BUY_GROUPS, SORTS, buyGroup, isActionable, suggestedShares, type SortKey, type WatchRow } from "./watchlistRows";

export type WatchView = "range" | "numbers";

function useMinWidth(px: number) {
  const media = `(min-width: ${px}px)`;
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia(media);
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    () => window.matchMedia(media).matches,
    () => true
  );
}

/* ── Values ──────────────────────────────────────────────────────────── */

const minus = (text: string) => text.replace("-", "−");
const signed = (n: number | null | undefined) => (n == null ? "—" : minus(formatPercent(n, true)));

type Cell = { text: string; className: string; title?: string };
type Numbers = Record<"price" | "buy" | "change" | "year" | "analyst" | "peg" | "debt" | "upside" | "score" | "yield" | "shortlisted", Cell>;

function numbersFor({ stock: s, yearPct, upside, range }: WatchRow): Numbers {
  const rating = Number.parseFloat(s.analystAvg ?? "");
  const peg = s.peg != null && s.peg > 0 ? s.peg : null;
  const debt = s.debtToEquity != null && s.debtToEquity >= 0 ? s.debtToEquity : null;
  const score = s.score != null && Number.isFinite(s.score) ? s.score : null;
  const target = selectedAnalystTarget(s).value;
  return {
    price: { text: formatCurrency(s.lastPrice ?? 0), className: "text-foreground" },
    buy: { text: range ? formatCurrency(range.buy) : "—", className: "text-subtle" },
    change: { text: signed(s.dailyChangePercent), className: (s.dailyChangePercent ?? 0) > 0 ? "text-primary" : (s.dailyChangePercent ?? 0) < 0 ? "text-loss" : "text-subtle" },
    year: { text: signed(yearPct), className: "text-foreground", title: "Change from the adjusted close about one year ago" },
    analyst: {
      text: Number.isFinite(rating) ? formatDecimal(rating) : "—",
      className: analystRatingTextClass(s.analystAvg),
      title: "Average analyst rating out of 5",
    },
    peg: { text: peg != null ? formatDecimal(peg) : "—", className: pegTextClass(s.peg) },
    debt: {
      text: debt != null ? String(Math.round(debt)) : "—",
      className: debtRatioTextClass(s.debtToEquity),
    },
    upside: {
      text: minus(formatUpsidePct(upside)),
      className: upsideTextClass(upside),
      title: target != null && s.lastPrice ? `Analyst target price ${formatCurrency(target)}, price ${formatCurrency(s.lastPrice)}` : undefined,
    },
    score: { text: formatScore(score), className: scoreTextClass(score) },
    yield: {
      text: s.dividendYield != null && s.dividendYield > 0 ? `${dividendYieldPercent(s.dividendYield).toFixed(1)}%` : "—",
      className: "text-foreground",
    },
    shortlisted: { text: s.isShortlisted ? "Yes" : "No", className: s.isShortlisted ? "text-foreground" : "text-subtle" },
  };
}

const STEP_WORD: Record<string, string> = { BUY: "Buy", ADD: "Add", SELL: "Sell", REDUCE: "Trim", WAIT: "Wait", HOLD: "Hold" };

function NextStep({ stock }: { stock: StockHolding }) {
  const rec = stock.recommendation;
  if (!rec) return <span className="text-subtle">—</span>;
  const shown = recommendationActionDisplay(rec.action);
  return (
    <span
      title={rec.comments || rec.action}
      className={cn(isActionable(rec.action) && "font-semibold", recommendationTextClass(rec.action))}
    >
      {STEP_WORD[shown] ?? shown} {suggestedShares(rec.comments)}
    </span>
  );
}

function heartLabel({ stock: s, heart }: WatchRow): string {
  const held = s.quantity > 0 ? "You own it." : "You don’t own it.";
  return `${s.symbol}: ${
    {
      manual: "blue, pinned to the shortlist by you.",
      automatic: "green, shortlisted by risk and score.",
      removedAuto: "blue with a slash, removed from the shortlist by you.",
      outside: "slash, not on the shortlist.",
    }[heart]
  } ${held}`;
}

/** The symbol in its shortlist color. ETFs keep a thin outline. */
function Ticker({ stock, autoShortlisted, shortlisted, limited }: { stock: StockHolding } & Shortlist) {
  return (
    <span
      className={cn(
        symbolShortlistTextClass(stock, shortlisted, { limitWatchlistSize: limited, mode: "watchlist", autoShortlisted }),
        stock.isETF === true && "rounded-[4px] border border-current px-1 leading-snug"
      )}
    >
      {stock.symbol}
    </span>
  );
}

/* ── List ────────────────────────────────────────────────────────────── */

type Shortlist = { shortlisted: Set<string>; autoShortlisted: Set<string>; limited: boolean };

type Props = {
  shortlist: Shortlist;
  rows: WatchRow[];
  view: WatchView;
  sort: SortKey;
  direction: SortDirection;
  expanded: Set<string>;
  onSort: (key: SortKey) => void;
  onToggle: (symbol: string) => void;
  onOpen: (symbol: string) => void;
  onHeart: (row: WatchRow) => void;
  onRemove: (symbol: string) => void;
};

export function WatchlistTable(props: Props) {
  return useMinWidth(768) ? <WideTable {...props} /> : <PhoneList {...props} />;
}

function HeartButton({ row, onHeart, className }: { row: WatchRow; onHeart: Props["onHeart"]; className?: string }) {
  return (
    <IconButton
      label={`${heartLabel(row)} Change`}
      title={heartLabel(row)}
      className={className}
      onClick={(event) => {
        event.stopPropagation();
        onHeart(row);
      }}
    >
      <ShortlistHeart held={row.stock.quantity > 0} appearance={row.heart} className="h-[17px] w-[17px]" />
    </IconButton>
  );
}

/** For layouts with no room for a remove button on the row itself. Holdings cannot be removed. */
function RemoveButton({ stock, onRemove }: { stock: StockHolding; onRemove: Props["onRemove"] }) {
  if (stock.quantity > 0) return null;
  return (
    <Button look="quiet" onClick={() => onRemove(stock.symbol)}>
      Remove
    </Button>
  );
}

/** Rows in runs that share a group heading. Only the buy sort is grouped. */
function groupRows(rows: WatchRow[], sort: SortKey): { title: string | null; rows: { row: WatchRow; order: number }[] }[] {
  const groups: { title: string | null; rows: { row: WatchRow; order: number }[] }[] = [];
  rows.forEach((row, order) => {
    const title = sort === "buy" ? BUY_GROUPS[buyGroup(row.range)] : null;
    const last = groups[groups.length - 1];
    if (last && last.title === title) last.rows.push({ row, order });
    else groups.push({ title, rows: [{ row, order }] });
  });
  return groups;
}

const rise = (order: number) => ({ "--i": order }) as CSSProperties;

function GroupTitle({ title, count }: { title: string; count: number }) {
  return (
    <>
      {title} <span className="ml-1.5 font-normal text-subtle">{count}</span>
    </>
  );
}

function WideTable({ shortlist, rows, view, sort, direction, expanded, onSort, onToggle, onOpen, onHeart, onRemove }: Props) {
  const range = view === "range";
  const roomy = useMinWidth(1280);
  const head = "sticky top-16 z-20 bg-background shadow-[inset_0_-1px_0_var(--theme-border)] lg:top-20";
  const col = (column: SortKey, className?: string, label = SORTS[column].label) => (
    <SortableHeaderCell
      label={label}
      column={column}
      activeColumn={sort}
      direction={direction}
      onSort={onSort}
      align="right"
      className={cn(head, pad, className)}
    />
  );
  const num = (cell: Cell) => (
    <td className={cn("whitespace-nowrap text-right", pad, cell.className)} title={cell.title}>
      {cell.text}
    </td>
  );

  // Hearts, company (takes what is left), then the view's own columns, then the row buttons.
  const columns = range
    ? ["w-10", "", "w-[42%] xl:w-[52%]", "w-[5.5rem]", "w-16", "w-20"]
    : roomy
      ? ["w-10", "", "w-[5.5rem]", ...Array<string>(3).fill("w-[4.75rem]"), "w-14", "w-14", "w-[4.5rem]", "w-[4.5rem]", "w-14", "w-[4.5rem]", "w-20", "w-20"]
      : ["w-10", "", "w-[4.5rem]", ...Array<string>(3).fill("w-[3.9rem]"), "w-11", "w-11", "w-14", "w-16", "w-12", "w-[4.1rem]", "w-10"];
  const tight = !range && !roomy;
  const pad = tight ? "px-1" : "px-2";

  return (
    <table className={cn("w-full table-fixed border-separate border-spacing-0", tight ? "text-[14px]" : "text-[15px]")}>
      <colgroup>
        {columns.map((width, i) => (
          <col key={i} className={width} />
        ))}
      </colgroup>
      <thead>
        <tr>
          <th scope="col" className={head}>
            <span className="sr-only">Shortlist</span>
          </th>
          <SortableHeaderCell
            label="Company"
            column="symbol"
            activeColumn={sort}
            direction={direction}
            onSort={onSort}
            className={cn(head, "pl-1")}
            title="Sort by symbol. Green is shortlisted by risk and score. Blue is pinned by you, or, with a slash, taken off by you. Normal text with a slash is not shortlisted. A filled heart means you own it. An outlined symbol is an ETF."
          />
          {range ? (
            <th
              scope="col"
              aria-sort={sort === "buy" ? (direction === "asc" ? "ascending" : "descending") : "none"}
              className={cn(head, "p-0")}
            >
              <ScaleHeader>
                <button
                  type="button"
                  onClick={() => onSort("buy")}
                  title="Sort by how close the price is to your buy price"
                  className="h-11 whitespace-nowrap text-primary"
                >
                  Price vs Buy/Target
                </button>
              </ScaleHeader>
            </th>
          ) : null}
          {range ? (
            <>
              {col("upside")}
              {col("score")}
            </>
          ) : (
            <>
              {col("lastPrice")}
              {col("change")}
              {col("year")}
              {col("analyst", undefined, "Analysts")}
              {col("peg")}
              {col("debt", undefined, "Debt")}
              {col("yield")}
              {col("upside")}
              {col("score")}
              {roomy ? (
                <th scope="col" className={cn(head, "whitespace-nowrap px-2 text-right text-xs font-normal text-subtle")}>
                  Shortlist
                </th>
              ) : null}
              {col("signal")}
            </>
          )}
          <th scope="col" className={head}>
            <span className="sr-only">Remove or show more</span>
          </th>
        </tr>
      </thead>
      {groupRows(rows, sort).map((group, g) => (
        <tbody key={group.title ?? "all"}>
          {group.title ? (
            <tr>
              <th colSpan={columns.length} scope="rowgroup" className={cn("pb-2 text-left text-sm font-semibold", g ? "pt-8" : "pt-4")}>
                <GroupTitle title={group.title} count={group.rows.length} />
              </th>
            </tr>
          ) : null}
          {group.rows.map(({ row, order }) => {
            const s = row.stock;
            const n = numbersFor(row);
            const open = expanded.has(s.symbol);
            return (
              <Fragment key={s.symbol}>
                <tr
                  className="rise group cursor-pointer hover:bg-row-hover [&>td]:border-t [&>td]:border-border-subtle"
                  style={rise(order)}
                  onClick={() => onOpen(s.symbol)}
                >
                  <td>
                    <HeartButton row={row} onHeart={onHeart} className="-ml-3" />
                  </td>
                  <td className="py-0 pl-1 pr-1 xl:pr-3">
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        onOpen(s.symbol);
                      }}
                      title={s.name}
                      className="no-press flex h-[52px] w-full min-w-0 items-center gap-2 text-left"
                    >
                      <span className={cn(!tight && "min-w-[3.6rem]")}>
                        <Ticker stock={s} {...shortlist} />
                      </span>
                      <span className={cn("truncate text-subtle", !roomy && "hidden")}>{s.name}</span>
                    </button>
                  </td>
                  {range ? (
                    <td className="p-0">
                      <BuyScale range={row.range} order={order} tall />
                    </td>
                  ) : null}
                  {range ? (
                    <>
                      {num(n.upside)}
                      {num(n.score)}
                    </>
                  ) : (
                    <>
                      {num(n.price)}
                      {num(n.change)}
                      {num(n.year)}
                      {num(n.analyst)}
                      {num(n.peg)}
                      {num(n.debt)}
                      {num(n.yield)}
                      {num(n.upside)}
                      {num(n.score)}
                      {roomy && num(n.shortlisted)}
                      <td className={cn("whitespace-nowrap text-right", pad)}>
                        <NextStep stock={s} />
                      </td>
                    </>
                  )}
                  <td className="whitespace-nowrap text-right" onClick={(event) => event.stopPropagation()}>
                    {s.quantity <= 0 && !tight ? (
                      <IconButton label={`Remove ${s.symbol}`} className="h-9 w-9" onClick={() => onRemove(s.symbol)}>
                        <X className="h-4 w-4" strokeWidth={1.75} />
                      </IconButton>
                    ) : null}
                    <IconButton
                      label={open ? `Hide ${s.symbol} summary` : `Show ${s.symbol} summary`}
                      aria-expanded={open}
                      className="h-9 w-9"
                      onClick={() => onToggle(s.symbol)}
                    >
                      <Chevron open={open} />
                    </IconButton>
                  </td>
                </tr>
                <tr>
                  <td colSpan={columns.length} className="p-0">
                    <Collapse open={open}>
                      <StockRowSummary
                        stock={s}
                        holdingMode="watchlist"
                        onOpenDetails={() => onOpen(s.symbol)}
                        action={tight ? <RemoveButton stock={s} onRemove={onRemove} /> : null}
                      />
                    </Collapse>
                  </td>
                </tr>
              </Fragment>
            );
          })}
        </tbody>
      ))}
    </table>
  );
}

/* ── Phone ───────────────────────────────────────────────────────────── */

const PHONE_GRID = "grid grid-cols-[40px_minmax(0,1fr)_84px_36px] items-center";

function PhoneList({ shortlist, rows, sort, expanded, onToggle, onOpen, onHeart, onRemove }: Props) {
  return (
    <div className="overflow-x-clip">
      <div className={cn(PHONE_GRID, "sticky top-16 z-20 border-b border-border bg-background")} aria-hidden="true">
        <span />
        <ScaleHeader>
          <span className="inline-flex h-11 items-center whitespace-nowrap text-primary">Price vs Buy/Target</span>
        </ScaleHeader>
        <span className="text-right text-xs text-subtle">Score / Upside</span>
      </div>
      {groupRows(rows, sort).map((group, g) => (
        <section key={group.title ?? "all"}>
          {group.title ? (
            <h3 className={cn("pb-2 text-sm font-semibold", g ? "pt-8" : "pt-4")}>
              <GroupTitle title={group.title} count={group.rows.length} />
            </h3>
          ) : null}
          <ul>
            {group.rows.map(({ row, order }) => {
              const s = row.stock;
              const open = expanded.has(s.symbol);
              const n = numbersFor(row);
              return (
                <li key={s.symbol} className="rise border-t border-border-subtle" style={rise(order)}>
                  <div className={cn(PHONE_GRID, "py-2")}>
                    <HeartButton row={row} onHeart={onHeart} className="-ml-3" />
                    <button type="button" onClick={() => onOpen(s.symbol)} className="no-press col-span-2 grid grid-cols-[minmax(0,1fr)_84px] items-center text-left">
                      <span className="flex min-w-0 items-baseline gap-2 text-[15px]">
                        <Ticker stock={s} {...shortlist} />
                        <span className="truncate text-sm text-subtle">{s.name}</span>
                      </span>
                      <span className="text-right text-[15px]">{formatCurrency(s.lastPrice ?? 0)}</span>
                      <BuyScale range={row.range} order={order} />
                      <span className="text-right text-sm leading-tight">
                        <span className={n.score.className}>{n.score.text}</span>
                        <span className={cn("block", n.upside.className)}>{n.upside.text}</span>
                      </span>
                    </button>
                    <IconButton
                      label={open ? `Hide ${s.symbol} summary` : `Show ${s.symbol} summary`}
                      aria-expanded={open}
                      className="-mr-2 justify-self-end"
                      onClick={() => onToggle(s.symbol)}
                    >
                      <Chevron open={open} />
                    </IconButton>
                  </div>
                  <Collapse open={open}>
                    <PhoneNumbers row={row} />
                    <StockRowSummary
                      stock={s}
                      holdingMode="watchlist"
                      onOpenDetails={() => onOpen(s.symbol)}
                      action={<RemoveButton stock={s} onRemove={onRemove} />}
                    />
                  </Collapse>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

function PhoneNumbers({ row }: { row: WatchRow }) {
  const n = numbersFor(row);
  const items: [ReactNode, Cell][] = [
    ["Today", n.change],
    ["1 year", n.year],
    ["Next Buy@", n.buy],
    ["Upside", n.upside],
    ["Score", n.score],
    ["Analysts", n.analyst],
    ["PEG", n.peg],
    ["Debt ratio", n.debt],
    ["Dividend", n.yield],
    ["Shortlist", n.shortlisted],
  ];
  return (
    <dl className="grid grid-cols-3 gap-x-4 gap-y-4 border-t border-border-subtle pt-4">
      {items.map(([label, cell], i) => (
        <Stat key={i} label={label}>
          <span className={cell.className}>{cell.text}</span>
        </Stat>
      ))}
    </dl>
  );
}
