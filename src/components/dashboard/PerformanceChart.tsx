"use client";

import { useMemo, useState, type CSSProperties } from "react";
import { CHART_RANGE_LABEL, HOME_COMPARE_DURATION_ORDER, type ChartRangePreset } from "@/lib/chart-range-presets";
import { formatCurrency, formatWholePercent } from "@/lib/numberFormat";
import { Chevron, Collapse, Segmented } from "@/components/ui/kit";
import { CHART_INK, LineChart, type ChartSeries } from "@/components/ui/LineChart";
import { useMoney } from "@/components/dashboard/amounts";
import { usePerformance, type HomeChartMode } from "@/components/dashboard/usePerformance";

const SPY_RANGES: ChartRangePreset[] = ["1m", "3m", "1y"];
const HEIGHT = "clamp(250px, 34vh, 330px)";
const pct = (n: number) => formatWholePercent(n, true);
const axisPct = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n)}%`;
const compact = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });

type Line = ChartSeries & { swatch: string };
const line = (name: string, values: (number | null)[], tone: ChartSeries["tone"], more?: Partial<ChartSeries>): Line => ({
  name,
  values,
  tone,
  swatch: CHART_INK[tone],
  ...more,
});

/** Days without a saved figure repeat the last one, so the line has no holes. */
function carry(values: (number | null | undefined)[]) {
  let last: number | null = null;
  return values.map((v) => (last = v != null && Number.isFinite(v) ? v : last));
}

export function PerformanceChart({ className, todayNote }: { className?: string; todayNote: string }) {
  const { shown } = useMoney();
  const p = usePerformance();
  const { mode, rows, range, showSpyLine } = p;
  const [about, setAbout] = useState(false);
  const [showCash, setShowCash] = useState(false);
  const [showFixedAssets, setShowFixedAssets] = useState(false);

  const dates = useMemo(() => rows.map((r) => String(r.dateMs)), [rows]);
  const lines = useMemo<Line[]>(() => {
    if (mode === "vsSpy")
      return [
        line("You", rows.map((r) => r.portfolioPct), "you", { area: true }),
        ...(showSpyLine ? [line("S&P 500", rows.map((r) => r.spyPct), "market")] : []),
      ];
    if (mode === "spy")
      return [
        line("SPY", rows.map((r) => r.value), "market"),
        line("50-day average", rows.map((r) => r.sma50 ?? null), "quiet", { dashed: true }),
        line("200-day average", rows.map((r) => r.sma200 ?? null), "price", { dashed: true }),
      ];
    const has = (key: "fixedAssetsValue" | "cashValue" | "equityCostBasis") => rows.some((r) => (r[key] ?? 0) > 0.005);
    return [
      line("Current value", rows.map((r) => r.valueGain ?? null), "you"),
      ...(rows.some((r) => r.valueLoss != null) ? [line("Below what you paid", rows.map((r) => r.valueLoss ?? null), "loss")] : []),
      ...(has("equityCostBasis") ? [line("Paid", carry(rows.map((r) => r.equityCostBasis)), "price")] : []),
      ...(showCash && has("cashValue") ? [line("Cash", carry(rows.map((r) => r.cashValue)), "market")] : []),
      ...(showFixedAssets && has("fixedAssetsValue") ? [line("Bonds and CDs", carry(rows.map((r) => r.fixedAssetsValue)), "fixed")] : []),
    ];
  }, [mode, rows, showSpyLine, showCash, showFixedAssets]);

  const percent = mode === "vsSpy";
  const hide = mode === "portfolio" && !shown;
  const format = percent ? pct : hide ? () => "••••" : formatCurrency;
  const formatTick = percent ? axisPct : hide ? () => "" : (n: number) => compact.format(n);
  const span = rows.length > 1 ? Number(rows[rows.length - 1]!.dateMs) - Number(rows[0]!.dateMs) : 0;
  const long = mode === "portfolio" ? span > 120 * 86_400_000 : range === "1y" || range === "max";
  const formatDate = (d: string, use: "tip" | "axis") =>
    new Date(Number(d)).toLocaleDateString(
      "en-US",
      use === "tip"
        ? { weekday: "short", month: "short", day: "numeric", year: "numeric" }
        : long
          ? { month: "short", ...(range === "max" ? { year: "numeric" } : {}) }
          : { month: "short", day: "numeric" }
    );
  const ranges = mode === "spy" ? SPY_RANGES : mode === "portfolio" ? p.portfolioDurationOptions : HOME_COMPARE_DURATION_ORDER;
  const chartSignals = useMemo<CSSProperties>(() => {
    if (mode === "vsSpy") {
      return {
        "--chart-you": "var(--home-chart-portfolio-line)",
        "--chart-market": "var(--home-chart-spy-line)",
      } as CSSProperties;
    }
    if (mode === "spy") {
      return {
        "--chart-market": "var(--home-chart-spy-line)",
        "--chart-quiet": "var(--home-chart-sma50-line)",
        "--chart-price": "var(--home-chart-sma200-line)",
      } as CSSProperties;
    }
    return {
      "--chart-you": "var(--home-chart-gain-line)",
      "--chart-loss": "var(--home-chart-loss-line)",
      "--chart-price": "var(--home-chart-cost-line)",
      "--chart-market": "var(--home-chart-cash-line)",
      "--chart-fixed": "var(--home-chart-fixed-line)",
    } as CSSProperties;
  }, [mode]);

  return (
    <div className={className} style={chartSignals}>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        {p.canChooseMode ? (
          <Segmented<HomeChartMode>
            label="What the chart shows"
            value={mode}
            onChange={p.chooseMode}
            options={[
              { value: "vsSpy", label: "vs S&P 500" },
              { value: "portfolio", label: "Value" },
              { value: "spy", label: "SPY" },
            ]}
          />
        ) : (
          <h2 className="text-base font-semibold">S&amp;P 500 (SPY)</h2>
        )}
        <Segmented
          label="Chart time range"
          value={range}
          onChange={p.setRange}
          options={ranges.map((r) => ({ value: r, label: CHART_RANGE_LABEL[r] }))}
        />
      </div>

      {p.loading || rows.length === 0 ? (
        <div className="grid place-items-center border-y border-border-subtle px-4 text-center text-sm text-subtle" style={{ height: HEIGHT }} role="status">
          {p.loading ? "Loading chart…" : mode === "spy" ? "Unable to load S&P 500 history yet." : "Check back later to see history as it gets built."}
        </div>
      ) : (
        <LineChart
          label={percent ? "Your return against the S&P 500" : mode === "spy" ? "SPY price" : "Portfolio value"}
          dates={dates}
          series={lines}
          height={HEIGHT}
          format={format}
          formatTick={formatTick}
          formatDate={formatDate}
          levels={percent ? [{ value: 0, label: "", tone: "quiet", dashed: true }] : undefined}
          dashedPattern="20 14"
        />
      )}

      {mode === "portfolio" ? (
        <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
          <label className="inline-flex min-h-11 cursor-pointer items-center gap-2">
            <input type="checkbox" checked={showCash} onChange={(e) => setShowCash(e.target.checked)} />
            <span>Cash</span>
          </label>
          <label className="inline-flex min-h-11 cursor-pointer items-center gap-2">
            <input type="checkbox" checked={showFixedAssets} onChange={(e) => setShowFixedAssets(e.target.checked)} />
            <span>Bonds and CDs</span>
          </label>
        </div>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-1 text-sm">
        {!p.loading && rows.length > 0
          ? lines.map((l) => {
              const last = l.values[l.values.length - 1];
              return (
                <span key={l.name} className="inline-flex items-center gap-2.5">
                  <span className="w-4 border-t-2" style={{ borderColor: l.swatch, borderStyle: l.dashed ? "dashed" : "solid" }} aria-hidden="true" />
                  <span className="text-subtle">{l.name}</span>
                  {last != null && !hide ? <span>{percent ? pct(last) : compact.format(last)}</span> : null}
                </span>
              );
            })
          : null}
        {percent && !showSpyLine && !p.loading ? <span className="text-subtle">S&amp;P 500 unavailable</span> : null}
        <button
          type="button"
          aria-expanded={about}
          onClick={() => setAbout(!about)}
          className="inline-flex min-h-11 items-center gap-1.5 text-subtle hover:text-foreground sm:ml-auto"
        >
          About these numbers
          <Chevron open={about} />
        </button>
      </div>
      {p.usedFullHistoryFallback ? (
        <p className="text-sm text-subtle">
          Not enough points in {CHART_RANGE_LABEL[range]}, so all available {mode === "spy" ? "SPY " : ""}history is shown.
        </p>
      ) : null}
      <Collapse open={about}>
        <div className="max-w-[72ch] space-y-3 pb-1 pt-2 text-sm text-subtle">
          <p>{todayNote}</p>
          {p.forcedSpyOnly ? (
            <p>
              There is not enough portfolio history yet for a comparison, so the chart shows SPY market prices with 50-day and 200-day moving averages. They come from
              shared market data, not from your account. The comparison appears once your portfolio has some history.
            </p>
          ) : mode === "spy" ? (
            <p>SPY is a fund that tracks the S&amp;P 500. The chart shows its market price with 50-day and 200-day moving averages.</p>
          ) : mode === "vsSpy" ? (
            <p>
              Both lines show percent change from the first visible day, with money you added or withdrew taken out. There is one point per S&amp;P 500 trading day, and
              your line uses the latest total saved on or before that day. If the S&amp;P 500 line is missing, its prices are not available yet.
            </p>
          ) : (
            <p>
              Current value covers your stocks and ETFs. What you paid is drawn separately. Cash and bonds and CDs stay hidden until you turn them on. The value line turns red while it is below what you
              paid. This view starts on the first day your portfolio saved all of these figures.
            </p>
          )}
        </div>
      </Collapse>
    </div>
  );
}
