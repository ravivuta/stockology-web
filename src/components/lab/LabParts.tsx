"use client";

import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { Button, Change, Figure, Segmented } from "@/components/ui/kit";
import { LineChart, type ChartMark } from "@/components/ui/LineChart";
import { formatCurrency, formatNumberMax2, formatWholeCurrency } from "@/lib/numberFormat";
import { recommendationTextClass } from "@/lib/recommendation";
import { cn } from "@/lib/utils";
import { formatDay, formatMonth, formatPct, type ReplayLines } from "./replay";

/** Chart and table on the left, facts down the right. The facts take both rows. */
export const LAB_GRID = "grid gap-x-12 gap-y-12 xl:grid-cols-[minmax(0,1fr)_300px] xl:grid-rows-[auto_1fr]";
export const LAB_RAIL = "space-y-10 xl:row-span-2";

export const YEARS = ["1", "2", "3", "4", "5"] as const;

export function yearsLabel(years: string | number): string {
  return `${years} ${Number(years) === 1 ? "year" : "years"}`;
}

export function PeriodPicker({ value, onChange }: { value: string; onChange: (years: string) => void }) {
  return (
    <div>
      <p className="mb-1.5 text-sm text-subtle" aria-hidden="true">
        How far back
      </p>
      <Segmented
        label="How far back"
        className="[&_button]:min-h-11"
        options={YEARS.map((y) => ({ value: y, label: `${y}Y`, title: yearsLabel(y) }))}
        value={value as (typeof YEARS)[number]}
        onChange={onChange}
      />
    </div>
  );
}

export function SetupForm({
  onRun,
  running,
  disabled,
  action,
  children,
}: {
  onRun: () => void;
  running: boolean;
  disabled: boolean;
  action: string;
  children: ReactNode;
}) {
  return (
    <form
      className="flex flex-wrap items-end gap-x-6 gap-y-5"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        if (!disabled && !running) onRun();
      }}
    >
      {children}
      <Button look="primary" type="submit" disabled={disabled || running} className="max-sm:w-full lg:ml-auto">
        {running ? "Running…" : action}
      </Button>
    </form>
  );
}

/** What the run is doing right now. The line only moves when something has really finished. */
export function RunProgress({ step, done }: { step: string; done: number }) {
  return (
    <div role="status" className="py-1">
      <p className="text-[15px]">{step}</p>
      <div className="mt-3 h-0.5 w-full bg-border">
        <div className="h-full origin-left bg-primary transition-transform duration-300 ease-out" style={{ transform: `scaleX(${done})` }} />
      </div>
    </div>
  );
}

export function RunError({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="border-y border-border py-6 text-[15px] text-error">
      {children}
    </p>
  );
}

/** One block of facts in the right-hand column. */
export function FactSection({ title, children, foot }: { title: string; children: ReactNode; foot?: ReactNode }) {
  return (
    <section aria-label={title}>
      <h2 className="text-base font-semibold">{title}</h2>
      <dl className="mt-3 border-t border-border">{children}</dl>
      {foot}
    </section>
  );
}

/** Label left, value right, one rule per line. */
export function Fact({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-6 border-b border-border py-2.5 text-[15px]">
      <dt className="shrink-0 text-subtle">{label}</dt>
      <dd className="min-w-0 text-right">{children}</dd>
    </div>
  );
}

function RollingMoney({ from, to }: { from: number; to: number }) {
  const [value, setValue] = useState(from);
  useEffect(() => setValue(to), [to]);
  return <Figure value={value} format={formatCurrency} />;
}

export type DayNote = { label: string; text: string; sell: boolean };

export function ReplayHero({
  from,
  to,
  returnPct,
  what,
  holdNote,
  lines,
  notes,
  dollars = false,
  price,
}: {
  from: number;
  to: number;
  returnPct: number;
  what: string;
  /** Name of the comparison line. */
  holdNote: string;
  lines: ReplayLines | null;
  /** Trades by date, marked on the line. */
  notes?: Map<string, DayNote[]>;
  /** `lines` hold dollar values. An empty `hold` leaves the comparison out. */
  dollars?: boolean;
  /** One-stock close on each replay date. Drawn on the left axis; dollar lines move to the right. */
  price?: (number | null)[];
}) {
  const { marks, zero } = useMemo(() => {
    const out: ChartMark[] = [];
    let labelled = -Infinity;
    lines?.dates.forEach((date, index) => {
      const day = notes?.get(date);
      // The last day already carries the line's end dot.
      if (!notes || !day || index === lines.dates.length - 1) return;
      const last = day[day.length - 1];
      // A busy line shows dots only: green buys, red sells. A few trades also get a word, if it fits.
      const room = notes.size <= 6 && index - labelled > lines.dates.length * 0.1;
      if (room) labelled = index;
      out.push({ index, label: room ? last.label : "", tone: last.sell ? "sell" : "buy" });
    });
    return { marks: out, zero: [{ value: dollars ? from : 0, label: "", tone: "quiet" as const, dashed: true }] };
  }, [lines, notes, dollars, from]);
  const series = useMemo(
    () =>
      lines
        ? [
            ...(price?.length === lines.dates.length ? [{ name: "Price", values: price, tone: "buy" as const }] : []),
            { name: "Strategy", values: lines.strategy, tone: "you" as const, area: true, ...(price?.length === lines.dates.length ? { axis: "right" as const } : {}) },
            ...(lines.hold.length ? [{ name: holdNote, values: lines.hold, tone: "market" as const, ...(price?.length === lines.dates.length ? { axis: "right" as const } : {}) }] : []),
          ]
        : [],
    [lines, holdNote, price],
  );
  const holdEnd = lines?.hold.length ? lines.hold[lines.hold.length - 1] : null;
  const priceEnd = price?.length ? price[price.length - 1] : null;
  const value = (n: number) => (dollars ? `${n < 0 ? "−" : ""}$${formatCurrency(Math.abs(n))}` : formatPct(n));
  const priceLabel = (n: number) => `$${formatCurrency(n)}`;

  return (
    <div className="min-w-0">
      <p className="text-sm text-subtle">
        {formatWholeCurrency(from)} {what} became
      </p>
      <p className="mt-1 text-[2.5rem] leading-tight tracking-[-0.03em] sm:text-[2.875rem]">
        <RollingMoney from={from} to={to} />
      </p>
      <p className="mt-2 flex flex-wrap gap-x-7 gap-y-1 text-[15px]">
        {priceEnd != null ? (
          <LegendItem color="var(--rec-buy)" label="Price">
            {priceLabel(priceEnd)}
          </LegendItem>
        ) : null}
        <LegendItem color="var(--chart-you)" label="Strategy">
          <Change value={returnPct}>{dollars ? value(to) : formatPct(returnPct)}</Change>
        </LegendItem>
        {holdEnd != null ? (
          <LegendItem color="var(--chart-market)" label={holdNote}>
            {value(holdEnd)}
          </LegendItem>
        ) : null}
      </p>
      {lines ? (
        <LineChart
          className="mt-7"
          label={
            dollars
              ? `${what}: strategy${holdEnd != null ? ` compared with ${holdNote}` : ""} in dollars`
              : `${what}: strategy compared with ${holdNote.toLowerCase()}`
          }
          dates={lines.dates}
          series={series}
          levels={zero}
          marks={marks}
          height="clamp(260px, 42vh, 400px)"
          dateTicks={5}
          format={price?.length === lines.dates.length ? priceLabel : value}
          formatTick={
            price?.length === lines.dates.length
              ? (n) => `$${formatWholeCurrency(n)}`
              : (n) => (dollars ? `${n < 0 ? "−" : ""}$${formatWholeCurrency(Math.abs(n))}` : `${n > 0 ? "+" : n < 0 ? "−" : ""}${formatNumberMax2(Math.abs(n))}%`)
          }
          formatRight={price?.length === lines.dates.length ? value : undefined}
          formatRightTick={
            price?.length === lines.dates.length
              ? (n) => (dollars ? `${n < 0 ? "−" : ""}$${formatWholeCurrency(Math.abs(n))}` : `${n > 0 ? "+" : n < 0 ? "−" : ""}${formatNumberMax2(Math.abs(n))}%`)
              : undefined
          }
          formatDate={(d, use) => (use === "tip" ? formatDay(d) : formatMonth(d))}
          tip={(i) => (
            <>
              <p className="mb-1 whitespace-nowrap text-xs text-subtle">{formatDay(lines.dates[i])}</p>
              {price?.[i] != null ? (
                <p className="flex justify-between gap-6 whitespace-nowrap">
                  <span>Price</span>
                  <span style={{ color: "var(--rec-buy)" }}>{priceLabel(price[i] as number)}</span>
                </p>
              ) : null}
              <p className="flex justify-between gap-6 whitespace-nowrap">
                <span>Strategy</span>
                <span className="text-primary">{value(lines.strategy[i])}</span>
              </p>
              {holdEnd != null ? (
                <p className="flex justify-between gap-6 whitespace-nowrap">
                  <span>{holdNote}</span>
                  <span className="text-gold">{value(lines.hold[i])}</span>
                </p>
              ) : null}
              {notes?.get(lines.dates[i])?.map((n, k) => (
                <p key={k} className={cn("mt-1 whitespace-nowrap", recommendationTextClass(n.sell ? "SELL" : "BUY"))}>
                  {n.text}
                </p>
              ))}
            </>
          )}
        />
      ) : (
        <p className="mt-7 border-y border-border py-6 text-[15px] text-subtle">
          The day by day line is not available for this run. The figures are complete.
        </p>
      )}
    </div>
  );
}

function LegendItem({ color, label, children }: { color: string; label: string; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <span aria-hidden="true" className="h-0.5 w-3.5 rounded-full" style={{ background: color }} />
      <span className="text-subtle">{label}</span>
      <span>{children}</span>
    </span>
  );
}

/** Fades a finished result in; the chart and the figure then do their own entrance. */
export function ResultReveal({ children }: { children: ReactNode }) {
  const reduce = useReducedMotion();
  return (
    <motion.div initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.3 }}>
      {children}
    </motion.div>
  );
}

export function ShowAll({ total, shown, open, onToggle, noun }: { total: number; shown: number; open: boolean; onToggle: () => void; noun: string }) {
  if (total <= shown) return null;
  return (
    <Button look="quiet" className="-ml-5 mt-2" aria-expanded={open} onClick={onToggle}>
      {open ? "Show fewer" : `Show all ${total} ${noun}`}
    </Button>
  );
}

/** Which of the app's rules took part, across the foot of a result. */
export function RuleNotes({ considered, left }: { considered?: string[]; left?: string[] }) {
  return (
    <div className="mt-12 grid gap-x-12 gap-y-8 border-t border-border pt-6 sm:grid-cols-2">
      <RuleList title="Considered" items={considered} />
      <RuleList title="Not considered" items={left} />
    </div>
  );
}

function RuleList({ title, items }: { title: string; items?: string[] }) {
  if (!items?.length) return null;
  return (
    <div>
      <h3 className="text-[15px] font-medium">{title}</h3>
      <ul className="mt-2 space-y-1 text-[15px] text-subtle">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

/** The app-wide meaning of ticker colors. */
export function TickerKey() {
  return (
    <p className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-xs text-subtle">
      <span className="text-emerald-700 dark:text-emerald-400">Shortlisted by risk and score</span>
      <span className="text-blue-700 dark:text-blue-400">Pinned or removed by you</span>
      <span>
        <span className="rounded-sm border border-current px-0.5">ETF</span> outlined
      </span>
    </p>
  );
}
