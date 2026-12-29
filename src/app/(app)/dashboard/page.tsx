"use client";

import { useSyncExternalStore } from "react";
import { usePortfolioStore } from "@/store/portfolioStore";
import { Accounts } from "@/components/dashboard/Accounts";
import { Allocation } from "@/components/dashboard/Allocation";
import { NextMoves } from "@/components/dashboard/NextMoves";
import { Outlook, useOutlookRefresh } from "@/components/dashboard/Outlook";
import { PerformanceChart } from "@/components/dashboard/PerformanceChart";
import { Targets } from "@/components/dashboard/Targets";
import { TotalValue } from "@/components/dashboard/TotalValue";
import { usePortfolioSummary } from "@/components/dashboard/usePortfolioSummary";
import { DashboardPageSkeleton } from "@/components/route-loading/page-skeletons/dashboard";
import { SectionTitle } from "@/components/ui/kit";
import { cn } from "@/lib/utils";

function Dashboard() {
  const stocks = usePortfolioStore((s) => s.stocks);
  const summary = usePortfolioSummary();
  const refreshing = useOutlookRefresh();
  const { accountBreakdown: accounts, targets } = summary;
  const todayNote = summary.showTodayChange
    ? summary.quotesReady
      ? "Today’s change compares live prices with each holding’s previous close."
      : "Today’s change is the last live calculation, shown while prices refresh."
    : summary.todayStatusLoading
      ? "Today’s change is loading from live prices."
      : "Today’s change appears on U.S. trading days from 8:00 AM ET, once live prices are available.";

  return (
    <div className="space-y-14">
      <div className="space-y-10">
        <TotalValue summary={summary} />
        <div className="grid gap-x-14 gap-y-12 xl:grid-cols-[minmax(0,1fr)_320px]">
          <section className="min-w-0">
            <SectionTitle>Performance</SectionTitle>
            <PerformanceChart className="mt-5" todayNote={todayNote} />
          </section>
          <div className="grid min-w-0 content-start gap-x-14 gap-y-8 md:max-xl:grid-cols-2">
            <Outlook cash={summary.cash} fixedIncome={summary.fixedIncomeValue} holdingsCost={summary.holdingsCostBasis} refreshing={refreshing} />
            <div className="border-t border-border pt-5 md:max-xl:border-0 md:max-xl:pt-0">
              <NextMoves stocks={stocks} refreshing={refreshing} />
            </div>
          </div>
        </div>
      </div>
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
  return inBrowser ? <Dashboard /> : <DashboardPageSkeleton />;
}
