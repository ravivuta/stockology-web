"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { money, percent, plainComment, shares, signedMoney } from "@/components/stock/format";
import { useTickerClass } from "@/hooks/useShortlist";
import { StockDetailPageSkeleton } from "@/components/route-loading/page-skeletons/stock-detail";
import { DecisionPath, RecommendationTreeModal } from "@/components/stock/RecommendationFlow";
import { actionWord, decisionSteps, recommendationFlow } from "@/components/stock/recommendationPaths";
import { ShortlistHeart } from "@/components/stock/ShortlistHeart";
import { StockHistoricalChart } from "@/components/stock/StockHistoricalChart";
import { StockLots } from "@/components/stock/StockLots";
import { RecommendationChecks, StockAnalysts, StockNews, StockNumbers, StockRules, StockScore, StockShortlist } from "@/components/stock/StockSections";
import { useStockDetail } from "@/components/stock/useStockDetail";
import { openTrade } from "@/components/trade/openTrade";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { Button, Change, Chevron, Collapse, EmptyState, Figure, SectionTitle } from "@/components/ui/kit";
import { accountKey } from "@/lib/cash-accounts";
import { recommendationTextClass } from "@/lib/recommendation";
import { cn } from "@/lib/utils";
import { parseSuggestedQuantity, suggestedTradeType } from "@/lib/tradePrefill";


/** Everything about one stock. `inModal` leaves the name to the window's own heading. */
export function StockDetail({ symbol, inModal = false }: { symbol: string; inModal?: boolean }) {
  const d = useStockDetail(symbol);
  const tickerClass = useTickerClass();
  const [treeOpen, setTreeOpen] = useState(false);
  const [checksOpen, setChecksOpen] = useState(false);
  const [changingShortlist, setChangingShortlist] = useState(false);
  const { stock, rec, shortlist } = d;
  // The server has no portfolio. Wait for the browser's copy before saying a stock is missing.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);

  if (!stock && !ready) return <StockDetailPageSkeleton />;
  if (!stock) {
    return (
      <EmptyState
        title={`${symbol} isn’t in your portfolio`}
        action={
          <>
            <Button look="primary" onClick={() => openTrade({ symbol, side: "BUY" })}>
              Record a buy
            </Button>
            <Button href="/watchlist">Open watchlist</Button>
          </>
        }
      >
        Record a buy, import a file, or add it to your watchlist to see its details here.
      </EmptyState>
    );
  }

  const held = stock.quantity > 0;
  const last = stock.lastPrice ?? 0;
  const value = stock.quantity * last;
  const paid = stock.quantity * stock.averageCost;
  const gain = value - paid;
  const dayPercent = stock.dailyChangePercent;
  const dayMove = dayPercent != null && last > 0 && dayPercent > -100 ? last - last / (1 + dayPercent / 100) : null;

  const side = rec ? suggestedTradeType(rec.action) : null;
  // A sell is for the whole holding. A trim or a buy names its size in the comment.
  const quantity =
    rec?.action === "SELL"
      ? stock.quantity || null
      : rec && side
        ? (parseSuggestedQuantity(rec.comments ?? "") ?? (Number(rec.comments?.match(/\btrim ([\d.]+) shares/i)?.[1]) || null))
        : null;
  const word = actionWord(rec?.action);
  const verdict = quantity ? `${word} ${shares(quantity)}` : word;
  const adding = side === "BUY" && quantity && held;
  // After many buys the engine drops its add level to a tenth of the average, which means "no more adding".
  const buyLevel = rec && rec.nextBuyPrice > (held ? stock.averageCost * 0.11 : 0) ? { price: rec.nextBuyPrice, word: held ? "Add" : "Buy" } : null;
  const steps = rec
    ? decisionSteps({
        stock,
        rec,
        closes: d.closesCount,
        accounts: new Set(d.openLots.map((l) => accountKey(l.account))).size,
        sellTarget: d.sellTarget?.price ?? null,
        sellTargetManual: d.sellTarget?.manual === true,
        shortlisted: shortlist.pinned || shortlist.ranked,
        outlookOn: d.outlook.on,
        cashPct: d.outlook.cashPct,
        cashTargetPct: d.outlook.targetPct,
      })
    : [];

  const [shortlistState, shortlistTone, heartMeaning] = shortlist.pinned
    ? ["Shortlisted by you", "text-blue-600 dark:text-blue-400", "Blue: you pinned it."]
    : shortlist.excluded
      ? ["Taken off by you", "text-blue-600 dark:text-blue-400", shortlist.ranked ? "Blue with a slash: you took it off." : "Slash: not shortlisted."]
      : shortlist.ranked
        ? ["Shortlisted by the app", "text-emerald-600 dark:text-emerald-400", "Green: shortlisted by risk and score."]
        : ["Not shortlisted", "text-foreground", "Slash: not shortlisted."];
  const shortlistButton = (
    <button
      type="button"
      onClick={() => setChangingShortlist(true)}
      title={`${heartMeaning} ${shortlist.held ? "Filled: you hold it." : "Outline: you don’t hold it."} ${shortlist.change.confirm}.`}
      className={cn("inline-flex min-h-11 items-center gap-2 rounded-full bg-muted px-4 text-sm font-medium hover:bg-row-hover sm:min-h-9", shortlistTone)}
    >
      <ShortlistHeart held={shortlist.held} appearance={shortlist.appearance} className="h-[18px] w-[18px]" />
      {shortlistState}
    </button>
  );

  const facts: [string, ReactNode][] = held
    ? [
        ["You hold", shares(stock.quantity)],
        ["Value", <Figure key="v" value={value} format={money} />],
        ["Paid", money(paid)],
        [
          gain < 0 ? "Loss" : "Gain",
          <Change key="g" value={gain}>
            {signedMoney(gain)}
            {paid > 0 ? ` (${percent(Math.abs((gain / paid) * 100))})` : ""}
          </Change>,
        ],
        ["Average price", money(stock.averageCost)],
        ...(adding ? [["Average after adding", money((paid + quantity * last) / (stock.quantity + quantity))] as [string, ReactNode]] : []),
      ]
    : [];

  return (
    <div className="page-in">
      <header className="mb-8">
        {inModal ? null : (
          <Link
            href={held ? "/portfolio" : "/watchlist"}
            className="-ml-1 inline-flex min-h-11 items-center gap-1 text-sm text-subtle hover:text-foreground sm:min-h-9"
          >
            <ChevronLeft aria-hidden="true" className="h-[18px] w-[18px]" strokeWidth={1.75} />
            {held ? "Portfolio" : "Watchlist"}
          </Link>
        )}
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          {inModal ? null : (
            <h1 className="min-w-0 text-[2rem] leading-tight tracking-[-0.025em] sm:text-[2.25rem]">
              {stock.name ? <>{stock.name} </> : null}
              <span className={cn(tickerClass(symbol), "font-medium")}>{symbol}</span>
            </h1>
          )}
          {shortlistButton}
          <p className="flex w-full flex-wrap items-baseline gap-x-2 sm:ml-auto sm:w-auto">
            <span className="text-[1.75rem] leading-tight tracking-[-0.03em]">{last > 0 ? <Figure value={last} format={money} /> : "No price"}</span>
            {dayPercent != null && last > 0 ? (
              <Change value={dayPercent}>
                {dayMove != null ? `${signedMoney(dayMove)} ` : ""}({percent(Math.abs(dayPercent))}) today
              </Change>
            ) : null}
          </p>
        </div>
      </header>

      <div className="grid gap-x-12 gap-y-8 xl:grid-cols-[minmax(0,1fr)_300px] xl:grid-rows-[auto_1fr]">
        <section aria-label="Recommendation" className="xl:col-start-2">
          <h2 className="text-[2rem] leading-tight tracking-[-0.03em]">
            {rec ? (
              <>
                <span className={recommendationTextClass(rec.action)}>{word}</span>
                {quantity ? ` ${shares(quantity)}` : ""}
              </>
            ) : (
              "No recommendation"
            )}
          </h2>
          {quantity && last > 0 ? <p className="mt-1 text-[15px] text-subtle">About {money(quantity * last)}</p> : null}
          <p className="mt-4 max-w-[62ch]">
            {rec
              ? plainComment(rec.comments)
              : shortlist.excluded
                ? "You took it off your shortlist, so it gets no recommendation."
                : "It isn’t on your shortlist, based on your portfolio size, risk level and settings."}
          </p>
          <div className="mt-5 flex flex-wrap gap-2 xl:flex-col xl:items-stretch">
            {side ? (
              <Button look="primary" onClick={() => openTrade({ symbol, side, quantity: quantity ?? undefined, price: last > 0 ? last : undefined })}>
                Record this trade
              </Button>
            ) : rec ? (
              <Button onClick={() => openTrade({ symbol, side: "BUY" })}>Record a trade</Button>
            ) : (
              <>
                <Button look="primary" onClick={() => setChangingShortlist(true)}>
                  {shortlist.change.confirm}
                </Button>
                <Button onClick={() => openTrade({ symbol, side: "BUY" })}>Record a trade</Button>
              </>
            )}
          </div>
        </section>

        <section aria-label="Price chart" className="min-w-0 xl:col-start-1 xl:row-span-2 xl:row-start-1">
          <StockHistoricalChart
            symbol={symbol}
            smaPeriod={stock.shortSMA}
            averageCost={held ? stock.averageCost : null}
            buyLots={d.openLots}
            soldLots={d.soldLots}
            buyLevel={buyLevel}
            sellLevel={d.sellTarget?.price}
            points={d.points}
            loading={d.historyLoading}
            error={d.historyError}
            initialRange="1y"
          />
        </section>

        <dl className="grid content-start border-t border-border empty:hidden text-[15px] sm:grid-cols-2 sm:gap-x-10 xl:grid-cols-1">
          {facts.map(([label, content]) => (
            <div key={label} className="flex min-h-11 items-center justify-between gap-4 border-b border-border-subtle py-2">
              <dt className="text-subtle">{label}</dt>
              <dd className="text-right">{content}</dd>
            </div>
          ))}
        </dl>
      </div>

      {rec ? (
        <section className="mt-14">
          <SectionTitle
            action={
              <Button look="quiet" small onClick={() => setTreeOpen(true)} className="-mr-3.5">
                Every possible path
              </Button>
            }
          >
            Why it says {word.toLowerCase()}
          </SectionTitle>
          <div className="mt-5">
            <DecisionPath steps={steps} result={verdict} action={rec.action} />
          </div>
          {d.checksTotal > 0 ? (
            <div className="mt-8 border-y border-border">
              <button
                type="button"
                aria-expanded={checksOpen}
                onClick={() => setChecksOpen(!checksOpen)}
                className="no-press flex min-h-14 w-full items-center gap-3 py-3 text-left text-[15px]"
              >
                <span className="font-medium">What was checked</span>
                <span className="flex-1 text-subtle">{`${d.checksPassed} of ${d.checksTotal} passed`}</span>
                <Chevron open={checksOpen} />
              </button>
              <Collapse open={checksOpen}>
                <div className="pb-8 pt-2">
                  <RecommendationChecks groups={d.recommendationGroups} />
                </div>
              </Collapse>
            </div>
          ) : null}
        </section>
      ) : null}

      <div className="mt-14">
        <StockLots symbol={symbol} open={d.openLots} sold={d.soldLots} price={last} />
      </div>

      <div className="mt-14 grid gap-x-16 gap-y-14 xl:grid-cols-2">
        <StockNumbers d={{ ...d, stock }} />
        <StockAnalysts d={{ ...d, stock }} />
        <StockScore d={{ ...d, stock }} />
        <StockNews d={{ ...d, stock }} />
        <StockRules d={{ ...d, stock }} />
        <StockShortlist
          d={{ ...d, stock }}
          action={
            <Button look="quiet" small onClick={() => setChangingShortlist(true)} className="-mr-3.5">
              {shortlist.change.confirm}
            </Button>
          }
        />
      </div>

      <RecommendationTreeModal open={treeOpen} onClose={() => setTreeOpen(false)} symbol={symbol} flow={rec ? recommendationFlow(stock.quantity, rec) : undefined} />
      <ConfirmModal
        open={changingShortlist}
        onClose={() => setChangingShortlist(false)}
        onConfirm={shortlist.change.apply}
        title={shortlist.change.title}
        description={shortlist.change.message}
        confirmLabel={shortlist.change.confirm}
        variant={shortlist.change.danger ? "danger" : "default"}
      />
    </div>
  );
}
