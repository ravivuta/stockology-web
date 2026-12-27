"use client";

import { useState, type ReactNode } from "react";
import { Check, X } from "lucide-react";
import { money, percent, signedPercent, targetSource } from "@/components/stock/format";
import { ManualProfitTargetMark } from "@/components/stock/ManualProfitTargetMark";
import { plainDetail, plainLabel } from "@/components/stock/recommendationPaths";
import { StockStrategyModal } from "@/components/stock/StockStrategyModal";
import { analystRatingTone, scoreTone, sentimentFill, sentimentTone } from "@/components/stock/tones";
import type { StockDetailData } from "@/components/stock/useStockDetail";
import { Button, SectionTitle, Stat, Switch } from "@/components/ui/kit";
import { analystTargetSourceLabel, dividendYieldPercent, payoutRatioDecimal, sentimentLabelForScore, snapshotSectorDisplay } from "@/lib/ios-recommendation";
import { analystTargetUpsidePct } from "@/lib/marketFormat";
import { formatNewsRelativeDate, sentimentDotClass } from "@/lib/news-feed";
import { formatCompactCurrency, formatDecimal, formatNumberMax2 } from "@/lib/numberFormat";
import { cn } from "@/lib/utils";
import type { StockHolding } from "@/store/portfolioStore";

type Detail = StockDetailData & { stock: StockHolding };
const NONE = <span className="text-subtle">–</span>;

export function CheckRow({ label, detail, passes, manual }: { label: string; detail: string; passes: boolean; manual?: boolean }) {
  const Icon = passes ? Check : X;
  return (
    <li className="flex gap-3 border-b border-border-subtle py-2.5 text-[15px]">
      <Icon aria-hidden="true" className={cn("mt-0.5 h-[18px] w-[18px] shrink-0", passes ? "text-emerald-600 dark:text-emerald-400" : "text-loss")} strokeWidth={1.75} />
      <span className="min-w-0">
        <span className="sr-only">{passes ? "Passed: " : "Not met: "}</span>
        {plainLabel(label)}
        {manual ? <ManualProfitTargetMark className="ml-1.5 align-text-bottom" /> : null}
        {detail ? <span className="block text-sm text-subtle">{plainDetail(detail)}</span> : null}
      </span>
    </li>
  );
}

/** Every check behind the recommendation, by group. */
export function RecommendationChecks({ groups }: { groups: Detail["recommendationGroups"] }) {
  return (
    <div className={cn("grid gap-x-16 gap-y-8", groups.length > 1 && "md:grid-cols-2")}>
      {groups.map((group) => (
        <div key={group.title}>
          <h3 className="text-[15px] font-semibold">{group.title}</h3>
          {group.description ? <p className="text-sm text-subtle">{group.description}</p> : null}
          <ul className={cn("mt-2", groups.length === 1 && "gap-x-16 md:grid md:grid-cols-2")}>
            {group.factors.map((f) => (
              <CheckRow key={`${f.label}-${f.detail}`} label={f.label} detail={f.detail} passes={f.passes} manual={f.usesManualProfitTarget} />
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

export function StockNumbers({ d }: { d: Detail }) {
  const { stock, etf } = d;
  const facts: [string, ReactNode][] = [
    ["Market cap", stock.marketCap != null ? formatCompactCurrency(stock.marketCap) : NONE],
    ["P/E", stock.trailingPE != null ? formatNumberMax2(stock.trailingPE) : NONE],
    ["PEG", stock.peg != null ? formatDecimal(stock.peg) : NONE],
    ["Beta", stock.beta != null ? formatDecimal(stock.beta) : NONE],
    ["Return on equity", stock.returnOnEquity != null ? percent(stock.returnOnEquity * 100) : NONE],
    ["Profit margin", stock.profitMargin != null ? percent(stock.profitMargin * 100) : NONE],
    ["Debt to equity", stock.debtToEquity != null ? formatNumberMax2(stock.debtToEquity) : NONE],
    ["Dividend yield", stock.dividendYield != null ? percent(dividendYieldPercent(stock.dividendYield)) : NONE],
    ["Payout ratio", stock.payoutRatio != null ? percent(payoutRatioDecimal(stock.payoutRatio) * 100) : NONE],
    [`${stock.shortSMA}-day average`, d.movingAverage != null ? money(d.movingAverage) : NONE],
    ["Sector", snapshotSectorDisplay(stock).replace("—", "–")],
    ...(etf.isAdmin ? [] : [["ETF", stock.isETF === true ? "Yes" : stock.isETF === false ? "No" : "Unknown"] as [string, ReactNode]]),
  ];
  return (
    <section>
      <SectionTitle>Numbers</SectionTitle>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-3">
        {facts.map(([label, value]) => (
          <Stat key={label} label={label}>
            {value}
          </Stat>
        ))}
      </dl>
      {etf.isAdmin ? (
        <div className="mt-5 border-t border-border pt-2">
          <Switch checked={stock.isETF === true} disabled={etf.saving} onChange={(next) => void etf.set(next)} label="This is an ETF" note="Saves for every account." />
        </div>
      ) : null}
      {etf.error ? (
        <p role="alert" className="mt-2 text-sm text-error">
          {etf.error}
        </p>
      ) : null}
    </section>
  );
}

export function StockAnalysts({ d }: { d: Detail }) {
  const { stock, selectedTarget } = d;
  const price = stock.lastPrice ?? 0;
  const upside = analystTargetUpsidePct(stock.lastPrice, selectedTarget.value);
  const targets = [
    ["Low", stock.analystTargetLow],
    ["Median", stock.analystTargetMedian],
    ["Average", stock.analystTargetMean ?? stock.analystTarget],
    ["High", stock.analystTargetHigh],
  ].filter((t): t is [string, number] => typeof t[1] === "number" && t[1] > 0);
  const values = [...targets.map((t) => t[1]), ...(price > 0 ? [price] : [])];
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const at = (v: number) => `${hi > lo ? ((v - lo) / (hi - lo)) * 100 : 50}%`;

  return (
    <section>
      <SectionTitle note={stock.analystAvg?.trim() ? <span className={analystRatingTone(stock.analystAvg)}>Rated {stock.analystAvg.trim()}</span> : undefined}>Analysts</SectionTitle>
      {selectedTarget.value != null ? (
        <p className="text-[15px]">
          <span className="mr-2 text-[1.75rem] leading-tight tracking-[-0.03em]">{money(selectedTarget.value)}</span>
          {upside != null ? <span className={upside > 0 ? "text-primary" : "text-loss"}>{signedPercent(upside)} from here</span> : null}
          <span className="block text-sm text-subtle">{targetSource(analystTargetSourceLabel(selectedTarget.tier))}, used as the target</span>
        </p>
      ) : (
        <p className="text-[15px] text-subtle">{targets.length > 0 ? "Analyst targets aren’t used for this one." : "No price target for this one."}</p>
      )}
      {targets.length > 1 ? (
        <>
          <div className="relative mx-1.5 my-7 h-px bg-border-strong" aria-hidden="true">
            {targets.map(([label, v]) => (
              <span key={label} className="absolute -top-1.5 h-3 w-px bg-subtle" style={{ left: at(v) }} />
            ))}
            {selectedTarget.value != null && selectedTarget.value >= lo && selectedTarget.value <= hi ? (
              <span className="absolute -top-1.5 h-3 w-3 -translate-x-1/2 rounded-full bg-primary" style={{ left: at(selectedTarget.value) }} />
            ) : null}
            {price > 0 ? <span className="absolute -top-1.5 h-3 w-3 -translate-x-1/2 rounded-full border-2 border-foreground bg-background" style={{ left: at(price) }} /> : null}
          </div>
          <dl className="grid grid-cols-3 gap-x-6 gap-y-3 sm:grid-cols-5">
            {price > 0 ? <Stat label="Price now">{money(price)}</Stat> : null}
            {targets.map(([label, v]) => (
              <Stat key={label} label={label}>
                {money(v)}
              </Stat>
            ))}
          </dl>
        </>
      ) : null}
    </section>
  );
}

const share = (points: string) => {
  const [got, of] = points.split("/").map(Number.parseFloat);
  return of > 0 && Number.isFinite(got) ? Math.max(0, Math.min(1, got / of)) : 0;
};

export function StockScore({ d }: { d: Detail }) {
  const { stock, scoreRows: s } = d;
  const rows = s
    ? [
        { label: "Analyst rating", value: s.analystLine, points: s.analystPoints, tone: analystRatingTone(stock.analystAvg) },
        { label: "Market cap", value: s.capLine, points: s.capPoints },
        ...(s.groupQualityMetrics && s.qualityMetrics.length > 0 ? [{ label: "Quality", value: "", points: s.qualityPoints }] : []),
        ...s.qualityMetrics.map((m) => ({ ...m, nested: s.groupQualityMetrics })),
      ]
    : [];
  return (
    <section>
      <SectionTitle note={stock.score != null && Number.isFinite(stock.score) ? <span className={scoreTone(stock.score)}>{Math.round(stock.score)} of 100</span> : "No score yet"}>Score</SectionTitle>
      <ul className="border-t border-border text-[15px]">
        {rows.map((r, i) => (
          <li key={r.label} className="grid min-h-10 grid-cols-[minmax(0,1fr)_auto_5rem] items-center gap-4 border-b border-border-subtle py-2 sm:grid-cols-[minmax(0,1fr)_auto_6rem_5rem]">
            <span className={cn("nested" in r && r.nested && "pl-4 text-subtle")}>{r.label}</span>
            <span className={cn("text-right", "tone" in r && stock.analystAvg ? r.tone : "text-subtle")}>{r.value.replace("—", "–").trim()}</span>
            <span className="hidden h-1 overflow-hidden rounded-full bg-muted sm:block" aria-hidden="true">
              <span className="grow-x block h-full rounded-full bg-primary" style={{ width: `${share(r.points) * 100}%`, "--i": i } as React.CSSProperties} />
            </span>
            <span className="text-right">{r.points.replace(/\s*\/\s*/, " / ")}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function StockShortlist({ d, action }: { d: Detail; action: ReactNode }) {
  const { shortlist } = d;
  return (
    <section>
      <SectionTitle note={<span className={shortlist.getsRecommendations ? "text-emerald-700 dark:text-emerald-300" : "text-loss"}>{shortlist.getsRecommendations ? "Gets recommendations" : "No recommendations"}</span>} action={action}>
        Shortlist
      </SectionTitle>
      <ul className="border-t border-border">
        {shortlist.checks.map((c, i) => (
          <CheckRow key={`${c.label}-${i}`} label={i === 1 && shortlist.checks.length > 1 ? `Or: ${c.label}` : c.label} detail={c.detail} passes={c.passes} />
        ))}
      </ul>
      {shortlist.reasons.map((r) => (
        <p key={r} className="mt-3 text-sm text-subtle">
          {r}
        </p>
      ))}
    </section>
  );
}

export function StockNews({ d }: { d: Detail }) {
  const score = d.sentiment;
  return (
    <section aria-busy={d.newsLoading}>
      <SectionTitle note={score != null ? <span className={sentimentTone(score)}>{`AI sentiment ${Math.round(score)} of 100, ${sentimentLabelForScore(score).toLowerCase()}`}</span> : undefined}>News</SectionTitle>
      {score != null ? (
        <div className="mb-4 h-1 overflow-hidden rounded-full bg-muted" aria-hidden="true">
          <div className={cn("grow-x h-full rounded-full", sentimentFill(score))} style={{ width: `${Math.max(0, Math.min(100, score))}%` }} />
        </div>
      ) : null}
      {d.news.length > 0 ? (
        <ul className="border-t border-border">
          {d.news.map((item) => (
            <li key={item.id} className="border-b border-border-subtle py-3">
              {item.url ? (
                <a href={item.url} target="_blank" rel="noopener noreferrer" className="line-clamp-2 text-[15px] hover:text-primary">
                  {item.title}
                </a>
              ) : (
                <p className="line-clamp-2 text-[15px]">{item.title}</p>
              )}
              <p className="mt-0.5 flex flex-wrap gap-x-3 text-sm text-subtle">
                <span>{item.source}</span>
                {item.publishedAtRaw ? <span>{formatNewsRelativeDate(item.publishedAt)}</span> : null}
                {d.showAiScore && item.sentiment ? (
                  <span className="inline-flex items-center gap-1.5">
                    <span aria-hidden="true" className={cn("h-1.5 w-1.5 rounded-full", sentimentDotClass(item.sentiment))} />
                    {item.sentiment}
                  </span>
                ) : null}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="border-t border-border py-4 text-[15px] text-subtle">{d.newsLoading ? "Loading news…" : "No news yet. Stories appear after the next refresh."}</p>
      )}
    </section>
  );
}

export function StockRules({ d }: { d: Detail }) {
  const { stock, settings, sellTarget } = d;
  const [editing, setEditing] = useState(false);
  const rows: [string, ReactNode][] = [
    ["Average price line", `${stock.shortSMA} days`],
    ["Add discount", `${formatNumberMax2(stock.dynamicFactor)}%`],
    ["Most to hold", money(stock.stockLimit)],
    ["Most per trade", money(stock.transactionLimit)],
    [
      "Sells from",
      <>
        {sellTarget?.price != null && sellTarget.manual ? <ManualProfitTargetMark className="mr-1.5 align-text-bottom" /> : null}
        {sellTarget?.price != null ? money(sellTarget.price) : NONE}
        <span className="block text-sm text-subtle">{sellTarget?.source}</span>
      </>,
    ],
  ];
  return (
    <section>
      <SectionTitle
        note={stock.pendingOptimization ? "Not tuned yet" : <span className="text-emerald-700 dark:text-emerald-300">Tuned to past prices</span>}
        action={
          <>
            <Button look="quiet" small disabled={d.optimizing} onClick={() => void d.optimize()}>
              {d.optimizing ? "Optimizing…" : stock.pendingOptimization ? "Optimize" : "Optimize again"}
            </Button>
            <Button look="quiet" small onClick={() => setEditing(true)} className="-mr-3.5">
              Edit rules
            </Button>
          </>
        }
      >
        Rules
      </SectionTitle>
      <dl className="border-t border-border text-[15px]">
        {rows.map(([label, value]) => (
          <div key={label} className="flex min-h-11 items-center justify-between gap-4 border-b border-border-subtle py-2">
            <dt className="text-subtle">{label}</dt>
            <dd className="text-right">{value}</dd>
          </div>
        ))}
      </dl>
      <p role="status" className={cn("mt-3 text-sm empty:hidden", d.optimizationMessage?.failed ? "text-error" : "text-subtle")}>
        {d.optimizationMessage?.text}
      </p>
      <StockStrategyModal
        open={editing}
        onClose={() => setEditing(false)}
        stock={stock}
        etfProfitTarget={settings.etfProfitTarget}
        stockProfitTarget={settings.stockProfitTarget}
        portfolioSize={settings.portfolioSize}
        limitWatchlistSize={settings.limitWatchlistSize}
        activeStockCount={d.stocks.filter((s) => !s.excludeFromShortlist).length}
        onSave={(patch) => d.updateStock(stock.symbol, patch)}
      />
    </section>
  );
}
