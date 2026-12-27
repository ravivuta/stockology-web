"use client";

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { dayLabel, money, shares, signedPercent } from "@/components/stock/format";
import { Segmented } from "@/components/ui/kit";
import { LineChart, type ChartLevel, type ChartMark, type ChartSeries } from "@/components/ui/LineChart";
import { paddedValueDomain } from "@/lib/chart-y-domain";
import { formatNumberMax2, formatWholeCurrency } from "@/lib/numberFormat";
import {
  CHART_RANGES,
  chartBuyMarks,
  chartSellMarks,
  rangePercentChange,
  sliceForRange,
  type ChartBuyLot,
  type ChartRange,
  type ChartSoldLot,
  type PricePoint,
} from "@/lib/stock-chart";
import { recommendationTextClass } from "@/lib/recommendation";
import { cn } from "@/lib/utils";

type Props = {
  symbol: string;
  smaPeriod: number;
  /** Draw several averages at once instead of `smaPeriod`. */
  overlaySmaPeriods?: number[];
  smaDashed?: boolean;
  averageCost?: number | null;
  /** Open lots, marked where they were bought. */
  buyLots?: ChartBuyLot[] | null;
  /** Sold lots, marked where they were sold. */
  soldLots?: (ChartSoldLot & { quantity?: number })[] | null;
  /** Shades the prices under this level as the place to buy. */
  buyLevel?: { price: number; word: string } | null;
  /** Shades the prices over this level as the place to sell. */
  sellLevel?: number | null;
  points: PricePoint[] | null;
  loading: boolean;
  error: string | null;
  /** Shorter, for rows that open in place and side panels. */
  compact?: boolean;
  initialRange?: ChartRange;
  allowedRanges?: readonly ChartRange[];
  /** Draws the price in the market color instead of plain ink. */
  lineColor?: "var(--chart-market)";
  dashedPattern?: string;
};

const RANGE_LABEL: Record<ChartRange, string> = { "1w": "1W", "1mo": "1M", "3mo": "3M", "6mo": "6M", "1y": "1Y", "5y": "5Y" };
/** A level is drawn while the price line keeps at least this share of the height. */
const MIN_PRICE_SHARE = 0.3;

/** The chart's two accents carry the buy and sell colors here: green zones and dots to buy, red to sell. */
const SIGNALS = {
  "--chart-you": "var(--rec-buy)",
  "--chart-market": "var(--rec-sell)",
  "--chart-price": "var(--stock-chart-price-line)",
  "--chart-quiet": "var(--stock-chart-sma-line)",
} as CSSProperties;

type Trade = { index: number; quantity: number; price: number };

export function StockHistoricalChart({
  symbol,
  smaPeriod,
  overlaySmaPeriods,
  smaDashed,
  averageCost,
  buyLots,
  soldLots,
  buyLevel,
  sellLevel,
  points,
  loading,
  error,
  compact,
  initialRange = "3mo",
  allowedRanges = CHART_RANGES,
  lineColor,
  dashedPattern,
}: Props) {
  const [picked, setPicked] = useState<ChartRange>(initialRange);
  const range = allowedRanges.includes(picked) ? picked : (allowedRanges[0] ?? "3mo");
  const periodsKey = (overlaySmaPeriods?.length ? overlaySmaPeriods : [smaPeriod]).filter((p) => p > 1).join();
  const market = lineColor === "var(--chart-market)";
  const phone = usePhone();

  const { dates, series, change } = useMemo(() => {
    const all = points ?? [];
    const visible = sliceForRange(all, range).filter((p) => Number.isFinite(p.close));
    const first = visible.length ? all.indexOf(visible[0]) : 0;
    const averages = periodsKey
      ? periodsKey.split(",").map(Number).map((period) => {
          let sum = 0;
          const values = all.map((p, i) => {
            sum += p.close - (i >= period ? all[i - period].close : 0);
            return i + 1 >= period ? sum / period : null;
          });
          return { period, values: values.slice(first) };
        })
      : [];
    return {
      dates: visible.map((p) => p.date.slice(0, 10)),
      change: rangePercentChange(visible),
      series: [
        { name: "Price", values: visible.map((p) => p.close), tone: market ? "market" : "price" },
        ...averages
          .filter((a) => a.values.some((v) => v != null))
          .map((a, i) => ({ name: `${a.period}-day average`, values: a.values, tone: market && i > 0 ? "price" : "quiet", dashed: smaDashed })),
      ] as ChartSeries[],
    };
  }, [points, range, periodsKey, market, smaDashed]);

  const { buys, sells } = useMemo(() => {
    const at = (date: string) => dates.indexOf(date);
    return {
      buys: (buyLots ?? []).flatMap((l) => chartBuyMarks([l], dates).map((m): Trade => ({ index: at(m.dateStr), quantity: l.quantity, price: m.price }))),
      sells: (soldLots ?? []).flatMap((l) => chartSellMarks([l], dates).map((m): Trade => ({ index: at(m.dateStr), quantity: l.quantity ?? 0, price: m.price }))),
    };
  }, [buyLots, soldLots, dates]);

  const marks = useMemo(() => {
    const byDay = new Map<number, number>();
    for (const b of buys) byDay.set(b.index, (byDay.get(b.index) ?? 0) + b.quantity);
    for (const s of sells) byDay.set(s.index, (byDay.get(s.index) ?? 0) - s.quantity);
    let lastLabel = -Infinity;
    return [...byDay]
      .sort((a, b) => a[0] - b[0])
      .map(([index, net]): ChartMark => {
        // Close neighbors keep their dot and drop the number.
        const roomy = !compact && (index - lastLabel) / dates.length > (phone ? 0.16 : 0.07);
        if (roomy) lastLabel = index;
        return { index, label: roomy ? `${net < 0 ? "−" : "+"}${formatNumberMax2(Math.abs(net))}` : "", tone: net < 0 ? "market" : "you" };
      });
  }, [buys, sells, dates.length, compact, phone]);

  const buyPrice = buyLevel && buyLevel.price > 0 ? buyLevel.price : null;
  const buyWord = buyLevel?.word;
  const sellPrice = sellLevel && sellLevel > 0 ? sellLevel : null;
  const paid = averageCost && averageCost > 0 ? averageCost : null;
  const { domain, levels } = useMemo(() => {
    const prices = series.flatMap((s) => s.values).filter((v): v is number => v != null);
    let lo = Math.min(...prices);
    let hi = Math.max(...prices);
    const span = Math.max(hi - lo, hi * 0.01);
    // Nearest levels first, so a far one is the one left out.
    const wanted = [paid, buyPrice, sellPrice]
      .filter((v): v is number => v != null)
      .sort((a, b) => Math.max(lo - a, a - hi) - Math.max(lo - b, b - hi));
    const drawn = new Set<number>();
    for (const v of wanted) {
      const nextLo = Math.min(lo, v);
      const nextHi = Math.max(hi, v);
      if (span / (nextHi - nextLo) < MIN_PRICE_SHARE) continue;
      [lo, hi] = [nextLo, nextHi];
      drawn.add(v);
    }
    const bounds = paddedValueDomain([lo, hi], 0.12);
    const out: ChartLevel[] = [];
    if (sellPrice != null && drawn.has(sellPrice)) out.push({ value: sellPrice, label: "Sell zone", tone: "market", fill: "above", dashed: true, labelInFill: true });
    if (buyPrice != null && drawn.has(buyPrice)) out.push({ value: buyPrice, label: "Buy zone", tone: "you", fill: "below", labelInFill: true });
    if (paid != null && drawn.has(paid)) {
      out.push({ value: paid, label: "", tone: "quiet", dashed: true });
    }
    return { domain: bounds, levels: out };
  }, [series, paid, buyPrice, sellPrice]);

  const last = series[0]?.values.at(-1);
  const away = (level: number) => (last ? `${signedPercent(((level - last) / last) * 100)} from here` : "");
  const key: { word: string; tone: string; text: string }[] = [
    ...(sellPrice != null ? [{ word: "Sell", tone: recommendationTextClass("SELL"), text: `from ${money(sellPrice)}` }] : []),
    ...(buyPrice != null ? [{ word: buyWord ?? "Buy", tone: recommendationTextClass("BUY"), text: `under ${money(buyPrice)}` }] : []),
  ];

  const axis = (d: string) =>
    new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", {
      timeZone: "UTC",
      ...(range === "5y" ? { month: "short", year: "numeric" } : range === "1y" ? { month: "short" } : { month: "short", day: "numeric" }),
    });
  const height = compact ? 190 : "clamp(280px, 44dvh, 400px)";

  return (
    <div aria-label={`Price chart for ${symbol}`} role="group" style={market ? undefined : SIGNALS}>
      <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-1", compact ? "mb-3" : "mb-5")}>
        <Segmented
          label="Time range"
          className="-ml-3.5 sm:-ml-3"
          options={allowedRanges.map((r) => ({ value: r, label: RANGE_LABEL[r] }))}
          value={range}
          onChange={setPicked}
        />
        {change != null ? (
          <p className={cn("text-sm", change > 0 ? "text-primary" : change < 0 ? "text-loss" : "text-subtle")}>
            {signedPercent(change)}
            <span className="sr-only"> over this range</span>
          </p>
        ) : null}
        <ul className={cn("flex flex-wrap gap-x-4 text-subtle sm:ml-auto", compact ? "text-xs" : "text-sm")}>
          {series.slice(1).map((s) => (
            <li key={s.name} className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className={cn("w-4 border-t-2", s.dashed && "border-dashed", s.tone === "price" ? "border-foreground" : "border-subtle")}
              />
              {s.name}
            </li>
          ))}
          {levels.some((l) => !l.label) ? (
            <li className="flex items-center gap-2">
              <span aria-hidden="true" className="w-4 border-t-2 border-dashed border-subtle" />
              Your average {money(paid)}
            </li>
          ) : null}
        </ul>
      </div>

      {loading && dates.length === 0 ? (
        <div className="ui-skeleton rounded-lg" style={{ height }} role="status" aria-label="Loading price history" />
      ) : error || dates.length === 0 ? (
        <p className="grid place-items-center text-sm text-subtle" style={{ height }}>
          {error ?? "No prices for this range"}
        </p>
      ) : (
        <LineChart
          label={`${symbol} price, ${RANGE_LABEL[range]}`}
          dates={dates}
          series={series}
          levels={levels}
          marks={marks}
          domain={domain}
          format={money}
          formatTick={domain[1] - domain[0] < 8 ? money : formatWholeCurrency}
          formatDate={(d, use) => (use === "axis" ? axis(d) : dayLabel(d))}
          ticks={compact ? 3 : 5}
          dateTicks={compact || phone ? 4 : 6}
          height={height}
          dashedPattern={dashedPattern}
          tip={(i) => (
            <>
              <p className="mb-1 whitespace-nowrap text-xs text-subtle">{dayLabel(dates[i])}</p>
              {series.map((s) =>
                s.values[i] == null ? null : (
                  <p key={s.name} className="flex justify-between gap-6 whitespace-nowrap">
                    <span className="text-subtle">{s.name}</span>
                    <span>{money(s.values[i])}</span>
                  </p>
                )
              )}
              {[...buys, ...sells]
                .filter((t) => t.index === i)
                .map((t, n) => (
                  <p key={n} className={cn("whitespace-nowrap", recommendationTextClass(sells.includes(t) ? "SELL" : "BUY"))}>
                    {sells.includes(t) ? "Sold" : "Bought"} {t.quantity ? shares(t.quantity) : ""} at {money(t.price)}
                  </p>
                ))}
            </>
          )}
        />
      )}

      {key.length > 0 && dates.length > 0 ? (
        <dl className="mt-5 flex flex-wrap gap-x-8 gap-y-2 text-sm">
          {key.map((k) => (
            <div key={k.word} className="flex gap-1.5">
              <dt className={cn("font-semibold", k.tone)}>{k.word}</dt>
              <dd>
                {k.text} <span className="text-subtle">({away(k.word === "Sell" ? sellPrice! : buyPrice!)})</span>
              </dd>
            </div>
          ))}
          <div className="flex gap-1.5">
            <dt className="font-semibold">Wait</dt>
            <dd>{buyPrice == null ? "below that" : sellPrice == null ? "above that" : "in between"}</dd>
          </div>
        </dl>
      ) : null}
    </div>
  );
}

function usePhone() {
  const [phone, setPhone] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 639px)");
    const read = () => setPhone(query.matches);
    read();
    query.addEventListener("change", read);
    return () => query.removeEventListener("change", read);
  }, []);
  return phone;
}
