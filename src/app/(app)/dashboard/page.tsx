"use client";

import { useSyncExternalStore } from "react";
import { usePortfolioStore } from "@/store/portfolioStore";
import { Accounts } from "@/components/dashboard/Accounts";
import { Allocation } from "@/components/dashboard/Allocation";
import { Holdings } from "@/components/dashboard/Holdings";
import { NextMoves } from "@/components/dashboard/NextMoves";
import { Outlook, useOutlookRefresh } from "@/components/dashboard/Outlook";
import { Targets } from "@/components/dashboard/Targets";
import { TotalValue } from "@/components/dashboard/TotalValue";
import { usePortfolioSummary } from "@/components/dashboard/usePortfolioSummary";
import { DashboardPageSkeleton } from "@/components/route-loading/page-skeletons/dashboard";
import { cn } from "@/lib/utils";

function Today() {
  const stocks = usePortfolioStore((s) => s.stocks);
  const summary = usePortfolioSummary();
  const refreshing = useOutlookRefresh();
  const { accountBreakdown: accounts, targets } = summary;

  return (
    <div className="space-y-14">
      <div className="grid gap-x-14 gap-y-12 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0">
          <TotalValue summary={summary} />
        </div>
        <div className="grid min-w-0 content-start gap-x-14 gap-y-8 md:max-xl:grid-cols-2">
          <NextMoves stocks={stocks} refreshing={refreshing} />
          <div className="border-t border-border pt-5 md:max-xl:border-0 md:max-xl:pt-0">
            <Outlook cash={summary.cash} fixedIncome={summary.fixedIncomeValue} holdingsCost={summary.holdingsCostBasis} refreshing={refreshing} />
          </div>
        </div>
      </div>
      <Holdings held={summary.held} />
      <div className={cn("grid gap-x-14 gap-y-12", targets.length > 0 && "xl:grid-cols-[minmax(0,1fr)_320px]")}>
        <Allocation summary={summary} />
        {targets.length > 0 ? <Targets targets={targets} invested={summary.totalInvested} /> : null}
      </div>
      {accounts ? <Accounts rows={accounts.rows} total={accounts.total + accounts.cashTotal + accounts.fixedIncomeTotal} /> : null}
    </div>
  );
}

const never = () => () => {};

/** Totals, today's change and chart caches live in the browser, so the server draws the skeleton. */
export default function DashboardPage() {
  const inBrowser = useSyncExternalStore(never, () => true, () => false);
  return inBrowser ? <Today /> : <DashboardPageSkeleton />;
}
