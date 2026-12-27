"use client";

import { Eye, EyeOff } from "lucide-react";
import { formatWholePercent } from "@/lib/numberFormat";
import { usePortfolioStore } from "@/store/portfolioStore";
import { Change, Figure, IconButton } from "@/components/ui/kit";
import { useMoney } from "@/components/dashboard/amounts";
import type { usePortfolioSummary } from "@/components/dashboard/usePortfolioSummary";

export function TotalValue({ summary }: { summary: ReturnType<typeof usePortfolioSummary> }) {
  const { shown, money, signedMoney } = useMoney();
  const setShown = usePortfolioStore((s) => s.setHomeShowsAmountValues);
  const { totalBalance, holdingsPnL, holdingsPnLPctVsInvested, todayChange, showTodayChange, quotesReady, todayStatusLoading } = summary;
  const cents = Math.floor((Math.abs(totalBalance) % 1) * 100 + 1e-6).toString().padStart(2, "0");

  return (
    <div>
      <div className="flex h-9 items-center gap-1">
        <h1 className="text-[15px] text-subtle">Total value</h1>
        <IconButton label={shown ? "Hide amounts" : "Show amounts"} onClick={() => setShown(!shown)}>
          {shown ? <Eye className="h-[18px] w-[18px]" strokeWidth={1.75} /> : <EyeOff className="h-[18px] w-[18px]" strokeWidth={1.75} />}
        </IconButton>
      </div>
      <p className="text-[2.5rem] leading-[1.15] tracking-[-0.03em] sm:text-[2.875rem]">
        {shown ? (
          <>
            <Figure value={totalBalance} format={money} />
            <span className="text-subtle">.{cents}</span>
          </>
        ) : (
          <span className="font-[system-ui] text-subtle">••••••</span>
        )}
      </p>
      <div className="mt-2 flex flex-wrap gap-x-7 gap-y-1 text-[15px]">
        <p>
          <Change value={holdingsPnL} className="font-medium">
            {shown ? `${signedMoney(holdingsPnL)} (${formatWholePercent(holdingsPnLPctVsInvested)})` : formatWholePercent(holdingsPnLPctVsInvested, true)}
          </Change>{" "}
          <span className="text-subtle">on equities</span>
        </p>
        <p className="text-subtle">
          {showTodayChange ? (
            <>
              <Change value={todayChange.change} className="font-medium">
                {shown ? `${signedMoney(todayChange.change)} (${formatWholePercent(todayChange.percent)})` : formatWholePercent(todayChange.percent, true)}
              </Change>{" "}
              today{quotesReady ? "" : ", updating"}
            </>
          ) : todayStatusLoading ? (
            "Loading today’s change"
          ) : (
            "Today’s change shows on trading days"
          )}
        </p>
      </div>
    </div>
  );
}
