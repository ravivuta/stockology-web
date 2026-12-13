"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { ShieldAlert, TrendingUp } from "lucide-react";
import type { StockHolding } from "@/store/portfolioStore";
import { usePortfolioStore } from "@/store/portfolioStore";
import { isBuyOrSellAction } from "@/lib/recommendation";
import { fetchLatestMarketOutlook, type MarketOutlook } from "@/lib/market-outlook";
import { createClient } from "@/lib/supabase/client";
import { fixedIncomeTotal } from "@/lib/fixed-income-accounts";
import { cashEquivalentShareOfInvestedPct } from "@/lib/cash-accounts";

const MAX_VISIBLE = 4;

function outlookIconMeta(outlook: MarketOutlook): {
  Icon: typeof TrendingUp;
  toneColor: string;
  bgClass: string;
} {
  if (outlook.preferCash) {
    return {
      Icon: ShieldAlert,
      toneColor: "#F26B0D", // iOS: Color(red: 0.95, green: 0.42, blue: 0.05)
      bgClass: "border-[color:#F26B0D]/45 bg-[color:#F26B0D]/10",
    };
  }
  return {
    Icon: TrendingUp,
    toneColor: "#1F7AF2", // iOS: Color(red: 0.12, green: 0.48, blue: 0.95)
    bgClass: "border-[color:#1F7AF2]/40 bg-[color:#1F7AF2]/10",
  };
}

function pickActions(stocks: StockHolding[]) {
  const held = stocks
    .filter((s) => s.quantity > 0 && isBuyOrSellAction(s.recommendation?.action))
    .sort((a, b) => a.symbol.localeCompare(b.symbol));
  const watch = stocks
    .filter((s) => s.quantity === 0 && isBuyOrSellAction(s.recommendation?.action))
    .sort((a, b) => a.symbol.localeCompare(b.symbol));
  const source: "holdings" | "watchlist" | "mixed" =
    held.length > 0 && watch.length > 0 ? "mixed" : held.length > 0 ? "holdings" : "watchlist";
  const list = source === "mixed" ? [...held, ...watch] : source === "holdings" ? held : watch;
  return {
    items: list,
    source,
  };
}

function ActionBadge({ action }: { action: string }) {
  const u = action.toUpperCase();
  const sell = u === "SELL";
  const reduce = u === "REDUCE";
  return (
    <span
      className={`inline-flex shrink-0 rounded-md px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide ${
        sell
          ? "bg-red-600/12 text-red-700 dark:bg-red-400/18 dark:text-red-200"
          : reduce
            ? "bg-amber-500/15 text-amber-800 dark:bg-amber-400/20 dark:text-amber-200"
            : "bg-primary/15 text-primary dark:bg-primary/20 dark:text-primary"
      }`}
    >
      {u}
    </span>
  );
}

function ActionRow({ stock, dimmed }: { stock: StockHolding; dimmed?: boolean }) {
  const rec = stock.recommendation!;
  return (
    <Link
      href={`/stock/${encodeURIComponent(stock.symbol)}`}
      className={`ui-hover-surface flex w-full items-start gap-3 rounded-xl border border-border bg-background/60 px-3 py-2.5 text-left shadow-sm dark:bg-white/5 ${
        dimmed ? "pointer-events-none" : ""
      }`}
    >
      <ActionBadge action={rec.action} />
      <div className="min-w-0 flex-1">
        <div className="font-semibold text-foreground">{stock.symbol}</div>
        <p className="mt-0.5 line-clamp-2 text-xs leading-snug text-subtle">{rec.comments}</p>
      </div>
    </Link>
  );
}

export function RecommendedActionsWidget({ stocks }: { stocks: StockHolding[] }) {
  const reduceMotion = useReducedMotion();
  const { items, source } = useMemo(() => pickActions(stocks), [stocks]);
  const destination = source === "holdings" ? "/portfolio" : "/watchlist";
  const outlookEnabled = usePortfolioStore((s) => s.useMarketRegimeCashTilt);
  const outlook = usePortfolioStore((s) => s.marketOutlook);
  const cashBalance = usePortfolioStore((s) => s.cashBalance);
  const fixedIncomeByAccount = usePortfolioStore((s) => s.fixedIncomeByAccount);
  const [outlookOpen, setOutlookOpen] = useState(false);
  const [isRefreshingRecommendations, setIsRefreshingRecommendations] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setIsRefreshingRecommendations(outlookEnabled);
    void fetchLatestMarketOutlook(createClient()).then((next) => {
      if (cancelled || !next) return;
      const state = usePortfolioStore.getState();
      usePortfolioStore.setState({ marketOutlook: next });
      if (state.useMarketRegimeCashTilt) {
        state.setSettings({ useMarketRegimeCashTilt: true });
      }
    }).finally(() => {
      if (!cancelled) setIsRefreshingRecommendations(false);
    });
    return () => {
      cancelled = true;
    };
  }, [outlookEnabled]);

  const hasOverflow = items.length > MAX_VISIBLE;
  const visible = hasOverflow ? items.slice(0, MAX_VISIBLE) : items;
  const recommendationsReady = !isRefreshingRecommendations;

  return (
    <motion.section
      className="dashboard-panel p-5 text-foreground sm:p-6"
      initial={reduceMotion ? false : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1], delay: reduceMotion ? 0 : 0.08 }}
    >
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h2 className="text-base font-semibold tracking-tight">Recommended Actions</h2>
          {outlookEnabled && outlook && !outlook.stale ? (
            (() => {
              const { Icon, toneColor, bgClass } = outlookIconMeta(outlook);
              return (
                <button
                  type="button"
                  onClick={() => setOutlookOpen((open) => !open)}
                  className={`inline-flex h-12 w-12 items-center justify-center rounded-full border ${bgClass}`}
                  aria-expanded={outlookOpen}
                  aria-label={`Market outlook: ${outlook.label}`}
                  title={`Market outlook: ${outlook.label}`}
                >
                  <Icon className={`${reduceMotion ? "" : "animate-pulse"} h-6 w-6`} style={{ color: toneColor }} />
                </button>
              );
            })()
          ) : null}
        </div>
        {recommendationsReady && items.length > 0 ? (
          <Link href={destination} className="ui-hover-text text-xs font-semibold text-primary">
            See all
          </Link>
        ) : null}
      </div>

      {outlookOpen && outlook ? (
        <div className="mb-4 rounded-xl border border-border bg-background/60 px-3 py-3 text-sm dark:bg-white/5">
          {(() => {
            const backdropToneClass = outlook.preferCash ? "text-amber-700 dark:text-amber-300" : "text-subtle";
            return (
              <>
          <p className="font-semibold text-foreground">{outlook.label}</p>
          <p className={`mt-0.5 text-xs font-semibold ${backdropToneClass}`}>
            {outlook.backdrop}
          </p>
          <p className="mt-2 text-xs leading-relaxed text-subtle">{outlook.explanation}</p>
          <p className={`mt-2 text-xs leading-relaxed ${backdropToneClass}`}>
            {(() => {
              const holdingsCost = stocks.reduce(
                (sum, stock) => sum + Math.max(0, stock.quantity) * Math.max(0, stock.averageCost ?? 0),
                0
              );
              const cashShare = cashEquivalentShareOfInvestedPct(
                cashBalance,
                fixedIncomeTotal(fixedIncomeByAccount),
                holdingsCost
              );
              const belowTarget = cashShare + 0.5 < outlook.cashTargetPct;
              const target = Math.round(outlook.cashTargetPct);
              const have = Math.round(cashShare);
              const base = `Cash-equivalent target: ${target}%. You currently have ${have}% of invested amount (cash + bonds/CDs).`;
              if (!belowTarget) return base;
              return outlook.preferCash
                ? `${base} New buys are paused until this is rebuilt.`
                : `${base} This target is a guide only, so buys and adds continue.`;
            })()}
          </p>
          {outlook.influences.length > 0 ? (
            <div className="mt-3">
              <p className="text-xs font-semibold text-foreground">What is influencing this outlook</p>
              <ul className="mt-1 space-y-1">
                {outlook.influences.map((line) => (
                  <li key={line} className="text-xs leading-snug text-subtle">
                    {line}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <p className="mt-3 text-[10px] text-subtle">
            Outlook computed {new Date(outlook.computedAt).toLocaleString()}
          </p>
              </>
            );
          })()}
        </div>
      ) : null}

      {!recommendationsReady ? (
        <div className="flex items-center gap-2.5 rounded-xl border border-border bg-background/50 px-3 py-3 dark:bg-white/5">
          <span className="inline-flex h-4 w-4 animate-spin rounded-full border-2 border-primary/30 border-t-primary" aria-hidden />
          <p className="text-sm text-subtle">Refreshing recommendations…</p>
        </div>
      ) : visible.length === 0 ? (
        <div className="flex items-center gap-2.5 rounded-xl border border-border bg-background/50 px-3 py-3 dark:bg-white/5">
          <span className="text-base leading-none text-primary" aria-hidden>
            ✓
          </span>
          <p className="text-sm text-subtle">No actions needed — all stocks are in WAIT status</p>
        </div>
      ) : (
        <div className="space-y-2">
          <ul className="grid gap-2 lg:grid-cols-2">
            {visible.map((s) => (
              <li key={s.symbol}>
                <ActionRow stock={s} />
              </li>
            ))}
          </ul>

          {hasOverflow ? (
            <Link
              href={destination}
              className="ui-hover-text block pt-1 text-center text-xs font-medium text-subtle"
            >
              +{items.length - MAX_VISIBLE} more
            </Link>
          ) : null}
        </div>
      )}
    </motion.section>
  );
}
