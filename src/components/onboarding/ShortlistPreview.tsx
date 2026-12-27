"use client";

import { Figure, Stat } from "@/components/ui/kit";
import { desiredEtfSharePercent, recommendedWatchlistSize, reservedEtfSlots } from "@/lib/ios-recommendation";
import { formatWholeCurrency } from "@/lib/numberFormat";
import { cn } from "@/lib/utils";

export type Risk = "Low" | "Medium" | "High";

const whole = (n: number) => String(Math.round(n));

/** What the answers so far lead to: one mark per shortlist slot, gold for the ETF share. */
export function ShortlistPreview({ cash, risk }: { cash: number; risk: Risk }) {
  const size = recommendedWatchlistSize(cash);
  const etfPercent = desiredEtfSharePercent(risk);
  const etfSlots = reservedEtfSlots(size, 1, etfPercent);

  return (
    <section aria-label="What this gives you">
      <h2 className="text-sm text-subtle">Your shortlist</h2>
      <p className="mt-1 flex items-baseline gap-2.5">
        <Figure value={size} format={whole} className="text-[2.75rem] leading-tight tracking-[-0.03em]" />
        <span className="text-[15px] text-subtle">stocks and ETFs</span>
      </p>
      <div className={cn("mt-5 flex h-10", size > 30 ? "gap-0.5" : "gap-1")} aria-hidden="true">
        {Array.from({ length: size }, (_, i) => (
          <span
            key={i}
            style={{ "--i": i } as React.CSSProperties}
            className={cn("grow-y h-full min-w-0 flex-1 rounded-sm transition-colors duration-300", i < size - etfSlots ? "bg-[var(--chart-you)]" : "bg-[var(--chart-market)]")}
          />
        ))}
      </div>
      <dl className="mt-5 grid grid-cols-3 gap-4 border-t border-border pt-5">
        <Stat label="Stocks">
          <span className="text-primary">
            <Figure value={size - etfSlots} format={whole} />
          </span>
        </Stat>
        <Stat label="ETFs">
          <span className="text-gold">
            <Figure value={etfSlots} format={whole} />
          </span>
        </Stat>
        <Stat label="Limit per stock">
          up to <Figure value={cash / size} format={formatWholeCurrency} />
        </Stat>
      </dl>
    </section>
  );
}
