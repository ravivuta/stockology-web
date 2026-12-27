"use client";

import { useEffect, useState, type ReactNode } from "react";
import { cashEquivalentShareOfInvestedPct } from "@/lib/cash-accounts";
import { fixedIncomeTotal } from "@/lib/fixed-income-accounts";
import { ETF_SHARE_BAND_POINTS, ETF_SHARE_TARGET_DEFAULTS, etfShareBand } from "@/lib/ios-recommendation";
import { formatWholePercent } from "@/lib/numberFormat";
import { cn } from "@/lib/utils";
import { usePortfolioStore } from "@/store/portfolioStore";

type Range = { min: number; max: number; step: number };

function snap(raw: number, { min, max, step }: Range): number {
  return Math.min(max, Math.max(min, min + Math.round((raw - min) / step) * step));
}

/** Typed percentages take effect when valid, and snap to the nearest allowed value on leaving the field. */
function PercentInput({ label, value, onChange, ...range }: Range & { label: string; value: number; onChange: (value: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);

  return (
    <span className="relative inline-block">
      <input
        type="number"
        inputMode="numeric"
        aria-label={label}
        min={range.min}
        max={range.max}
        step={range.step}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          const n = Number(e.target.value);
          if (e.target.value !== "" && n !== value && snap(n, range) === n) onChange(n);
        }}
        onBlur={() => {
          const next = draft === "" || !Number.isFinite(Number(draft)) ? value : snap(Number(draft), range);
          setDraft(String(next));
          if (next !== value) onChange(next);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        className="field-input w-[5.25rem] !pr-8 text-right [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
      />
      <span aria-hidden="true" className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-subtle">
        %
      </span>
    </span>
  );
}

/** A native range input under a drawn track, so dragging, arrow keys and screen readers all work. */
function Track({ label, value, onChange, children, ...range }: Range & { label: string; value: number; onChange: (value: number) => void; children: ReactNode }) {
  return (
    <div className="relative h-11">
      {/* 24px thumb: the input overhangs by half of it so the thumb's center meets both ends of the track. */}
      <input
        type="range"
        aria-label={label}
        aria-valuetext={`${value}%`}
        {...range}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="peer absolute -left-3 top-0 z-10 h-11 w-[calc(100%+24px)] cursor-pointer touch-pan-y appearance-none opacity-0 [&::-moz-range-thumb]:h-11 [&::-moz-range-thumb]:w-6 [&::-webkit-slider-thumb]:h-11 [&::-webkit-slider-thumb]:w-6 [&::-webkit-slider-thumb]:appearance-none"
      />
      {children}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 h-6 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground ring-[3px] ring-background peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-primary"
        style={{ left: `${((value - range.min) / (range.max - range.min)) * 100}%` }}
      />
    </div>
  );
}

function Axis({ at, min = 0, max = 100, className }: { at: readonly number[]; min?: number; max?: number; className?: string }) {
  return (
    <div aria-hidden="true" className={cn("relative h-5 text-xs text-subtle", className)}>
      {at.map((n) => (
        <span
          key={n}
          className={cn("absolute", n === max ? "right-0" : n !== min && "-translate-x-1/2")}
          style={n === max ? undefined : { left: `${((n - min) / (max - min)) * 100}%` }}
        >
          {n}%
        </span>
      ))}
    </div>
  );
}

const SHARE: Range = { min: 0, max: 100, step: 1 };

/** The split that was picked. Near either end the saved range is cut short, so its midpoint is no longer the pick. */
export function etfTargetFromRange({ min, max }: { min: number; max: number }): number {
  if (max === 100 && min >= 80) return Math.min(100, min + ETF_SHARE_BAND_POINTS);
  if (min === 0 && max <= 20) return Math.max(0, max - ETF_SHARE_BAND_POINTS);
  return Math.round((min + max) / 2);
}

/** One bar for the whole shortlist: ETFs on the left, stocks on the right, with the allowed range and each risk level's usual split. */
export function EtfSplitEditor({ target, onChange }: { target: number; onChange: (target: number) => void }) {
  const band = etfShareBand(target);
  return (
    <div className="-mb-2 pt-4">
      <div className="flex items-center gap-3">
        <PercentInput label="ETF share" value={target} onChange={onChange} {...SHARE} />
        <span className="text-[15px]">ETFs</span>
        <span className="ml-auto text-[15px]">{100 - target}% stocks</span>
      </div>
      <div className="mt-2">
        <Track label="Desired split of ETFs and individual stocks" value={target} onChange={onChange} {...SHARE}>
          <span aria-hidden="true" className="absolute inset-x-0 top-1/2 h-3 -translate-y-1/2 overflow-hidden rounded-full bg-[var(--chart-paid)]">
            <span className="grow-x absolute inset-y-0 left-0 bg-[var(--chart-you)]" style={{ width: `${target}%` }} />
          </span>
        </Track>
        <div aria-hidden="true" className="relative h-2">
          <span className="absolute inset-y-0 border-x border-b border-subtle" style={{ left: `${band.min}%`, width: `${band.max - band.min}%` }} />
        </div>
      </div>
      <p className="mt-2 text-sm text-subtle">
        {band.min}% to {band.max}% of shortlist places go to ETFs.
      </p>
      <div className="mt-1 flex flex-wrap items-center gap-x-1 text-sm text-subtle">
        <span className="mr-0.5">Usual:</span>
        {(["Low", "Medium", "High"] as const).map((risk) => {
          const usual = ETF_SHARE_TARGET_DEFAULTS[risk];
          return (
            <button
              key={risk}
              type="button"
              aria-pressed={target === usual}
              aria-label={`Set ETFs to ${usual}%, the usual split for ${risk.toLowerCase()} risk`}
              onClick={() => onChange(usual)}
              className={cn("min-h-11 rounded-full px-2 sm:px-2.5", target === usual ? "text-foreground" : "hover:text-foreground")}
            >
              {risk} {usual}%
            </button>
          );
        })}
      </div>
    </div>
  );
}

const PROFIT: Range = { min: 5, max: 100, step: 5 };

/** Both targets on one scale, so they can be compared at a glance. */
export function ProfitTargets({
  etf,
  stock,
  onEtf,
  onStock,
}: {
  etf: number;
  stock: number;
  onEtf: (value: number) => void;
  onStock: (value: number) => void;
}) {
  const rows = [
    { name: "ETFs", note: "Sell when the gain reaches this.", label: "ETF profit target", value: etf, set: onEtf },
    { name: "Stocks", note: "Used without an analyst target.", label: "Stock profit target (fallback)", value: stock, set: onStock },
  ];
  const columns = "sm:grid-cols-[13.5rem_minmax(0,1fr)_5.25rem] sm:gap-x-8";
  return (
    <div className="pt-3">
      {rows.map((row, i) => (
        <div key={row.name} className={cn("grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 py-2", columns)}>
          <div>
            <p className="text-[15px]">{row.name}</p>
            <p className="text-sm text-subtle">{row.note}</p>
          </div>
          <div className="max-sm:order-last max-sm:col-span-2">
            <Track label={row.label} value={row.value} onChange={row.set} {...PROFIT}>
              <span aria-hidden="true" className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 overflow-hidden rounded-full bg-border">
                <span
                  className="grow-x absolute inset-y-0 left-0 bg-[var(--chart-you)]"
                  style={{ width: `${((row.value - PROFIT.min) / (PROFIT.max - PROFIT.min)) * 100}%`, "--i": i * 3 } as React.CSSProperties}
                />
              </span>
            </Track>
          </div>
          <PercentInput label={`${row.label}, exact`} value={row.value} onChange={row.set} {...PROFIT} />
        </div>
      ))}
      <div className={cn("sm:grid", columns)}>
        <Axis at={[5, 25, 50, 75, 100]} min={PROFIT.min} max={PROFIT.max} className="sm:col-start-2" />
      </div>
    </div>
  );
}

/** Fixed by the app (see `effectiveOutlookCashTargetPct`), so these are shown, not edited. */
const CASH_TARGETS = [
  { outlook: "Bullish", pct: 10 },
  { outlook: "Mildly bullish", pct: 30 },
  { outlook: "Neutral", pct: 25 },
  { outlook: "Mildly bearish", pct: 35 },
  { outlook: "Strongly bearish", pct: 50 },
];

export function CashTargets() {
  const outlook = usePortfolioStore((s) => s.marketOutlook);
  const stocks = usePortfolioStore((s) => s.stocks);
  const cashBalance = usePortfolioStore((s) => s.cashBalance);
  const fixedIncomeByAccount = usePortfolioStore((s) => s.fixedIncomeByAccount);
  const cost = stocks.reduce((sum, s) => sum + Math.max(0, s.quantity) * Math.max(0, s.averageCost ?? 0), 0);
  const held = cashEquivalentShareOfInvestedPct(cashBalance, fixedIncomeTotal(fixedIncomeByAccount), cost);
  const now = outlook && !outlook.stale ? outlook.label : null;
  const scaleMax = held > 60 ? 100 : 60;
  const heldAt = held > 0 ? (held / scaleMax) * 100 : null;

  return (
    <div className="pb-1 pt-5">
      <dl className="relative">
        {CASH_TARGETS.map((t, i) => (
          <div key={t.outlook} className="grid min-h-10 grid-cols-[8.5rem_minmax(0,1fr)_2.75rem] items-center gap-x-4 text-sm sm:grid-cols-[13.5rem_minmax(0,1fr)_5.25rem] sm:gap-x-8">
            <dt className={now === t.outlook ? "font-medium" : "text-subtle"}>
              {t.outlook}
              {now === t.outlook ? <span className="font-normal text-subtle"> now</span> : null}
            </dt>
            <dd aria-hidden="true" className="relative flex h-full items-center">
              <span
                className={cn("grow-x h-1.5 rounded-full", now === t.outlook ? "bg-gold" : "bg-gold/45")}
                style={{ width: `${(t.pct / scaleMax) * 100}%`, "--i": i * 2 } as React.CSSProperties}
              />
              {heldAt != null ? <span className="absolute inset-y-0 border-l border-dashed border-subtle" style={{ left: `${heldAt}%` }} /> : null}
            </dd>
            <dd className={cn("text-right", now === t.outlook ? "font-medium" : "text-subtle")}>{t.pct}%</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 max-w-[60ch] text-sm text-subtle">
        {heldAt != null ? `The dashed line is the ${formatWholePercent(held)} you hold in cash and bonds, measured at cost. ` : null}
        The app sets these targets. Below target, buys pause. Only the two bearish outlooks also sell to raise cash.
      </p>
    </div>
  );
}
