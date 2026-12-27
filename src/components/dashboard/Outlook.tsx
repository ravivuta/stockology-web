"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { fetchLatestMarketOutlook } from "@/lib/market-outlook";
import { createClient } from "@/lib/supabase/client";
import { cashEquivalentShareOfInvestedPct } from "@/lib/cash-accounts";
import { usePortfolioStore } from "@/store/portfolioStore";
import { Chevron, Collapse, SectionTitle } from "@/components/ui/kit";
import { TargetBar } from "@/components/dashboard/Targets";
import { cn } from "@/lib/utils";

/** Fetches the newest outlook and recalculates recommendations with it. True while that runs. */
export function useOutlookRefresh(): boolean {
  const enabled = usePortfolioStore((s) => s.useMarketRegimeCashTilt);
  const [refreshing, setRefreshing] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setRefreshing(enabled);
    void fetchLatestMarketOutlook(createClient())
      .then((next) => {
        if (cancelled || !next) return;
        const state = usePortfolioStore.getState();
        usePortfolioStore.setState({ marketOutlook: next });
        if (state.useMarketRegimeCashTilt) {
          state.setSettings({ useMarketRegimeCashTilt: true });
        }
      })
      .finally(() => {
        if (!cancelled) setRefreshing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled]);
  return refreshing;
}

export function Outlook({ cash, fixedIncome, holdingsCost, refreshing }: { cash: number; fixedIncome: number; holdingsCost: number; refreshing: boolean }) {
  const enabled = usePortfolioStore((s) => s.useMarketRegimeCashTilt);
  const outlook = usePortfolioStore((s) => s.marketOutlook);
  const [open, setOpen] = useState(false);

  if (!enabled || !outlook || outlook.stale) {
    return (
      <section>
        <SectionTitle>Market outlook</SectionTitle>
        <p className="text-[15px] text-subtle">
          {!enabled ? (
            <>
              Off. It sets a cash target from index trends and economic news.{" "}
              <Link href="/settings" className="text-foreground underline decoration-border-strong underline-offset-4 hover:decoration-foreground">
                Change in settings
              </Link>
            </>
          ) : refreshing ? (
            "Loading the latest outlook…"
          ) : (
            "No recent outlook is available."
          )}
        </p>
      </section>
    );
  }

  const cashShare = cashEquivalentShareOfInvestedPct(cash, fixedIncome, holdingsCost);
  // Same two tones as the iOS app: orange when it prefers cash, blue otherwise.
  const tone = outlook.preferCash ? "text-[#b84a00] dark:text-[#f26b0d]" : "text-[#1f6fe0] dark:text-[#5b9ff7]";
  const belowTarget = cashShare + 0.5 < outlook.cashTargetPct;
  const target = Math.round(outlook.cashTargetPct);

  return (
    <section>
      <SectionTitle
        action={
          <span className={cn("text-[15px] font-medium", tone)}>
            {outlook.label}
          </span>
        }
      >
        Market outlook
      </SectionTitle>
      <p className="text-[15px] text-subtle">
        You hold {Math.round(cashShare)}% of invested money in cash, bonds and CDs. The outlook asks for {target}%,{" "}
        {belowTarget ? "so new buys are paused until you rebuild it." : "so new buys are open."}
      </p>
      <TargetBar className="mt-4" value={cashShare} target={outlook.cashTargetPct} scale={Math.min(100, Math.max(50, cashShare * 1.2, outlook.cashTargetPct * 1.2))} />
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="mt-2 inline-flex min-h-11 items-center gap-1.5 text-sm text-subtle hover:text-foreground"
      >
        Why
        <Chevron open={open} />
      </button>
      <Collapse open={open}>
        <div className="space-y-3 pb-2 text-sm text-subtle">
          <p className={outlook.preferCash ? "text-amber-700 dark:text-amber-300" : undefined}>{outlook.backdrop}</p>
          <p>{outlook.explanation}</p>
          {outlook.influences.length > 0 ? (
            <div>
              <h3 className="text-foreground">What is influencing this</h3>
              <ul className="mt-1 divide-y divide-border-subtle">
                {outlook.influences.map((text) => (
                  <li key={text} className="py-2">
                    {text}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <p className="text-xs">
            Calculated {new Date(outlook.computedAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}
            {outlook.aiInputLeveraged ? "" : ", without AI input"}
          </p>
        </div>
      </Collapse>
    </section>
  );
}
