"use client";

import { motion, useReducedMotion } from "framer-motion";
import { UiSkeleton } from "@/components/route-loading/SkeletonPrimitives";
import { usePortfolioStore } from "@/store/portfolioStore";
import { formatCurrency } from "@/lib/numberFormat";
import { cn } from "@/lib/utils";

const STAGES = ["Choosing starter stocks", "Saving your cash and risk", "Getting prices and tuning each stock", "Building your portfolio"];
export const SETUP_DONE = STAGES.length;

/** Follows the real work in `finish()`. Starter stocks appear as they are added and fill in as prices land. */
export function SetupProgress({ stage }: { stage: number }) {
  const stocks = usePortfolioStore((s) => s.stocks);
  const reduce = useReducedMotion();
  const done = stage >= SETUP_DONE;

  return (
    <div className="grid content-center gap-x-20 gap-y-10 lg:grid-cols-2">
      <div>
        <h1 className="text-[2.25rem] leading-[1.12] tracking-[-0.03em] sm:text-[2.75rem]" aria-live="polite">
          {done ? "Your portfolio is ready" : "Setting up your portfolio"}
        </h1>
        <ol className="mt-8 space-y-4">
          {STAGES.map((label, i) => (
            <li
              key={label}
              aria-current={i === stage ? "step" : undefined}
              className={cn("flex items-center gap-3.5 transition-colors duration-300", i <= stage ? "text-foreground" : "text-subtle")}
            >
              <svg viewBox="0 0 20 20" className="h-5 w-5 shrink-0" fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                {i < stage ? (
                  <motion.path
                    d="M4 10.5 8.5 15 16 6"
                    stroke="var(--theme-primary)"
                    initial={reduce ? false : { pathLength: 0 }}
                    animate={{ pathLength: 1 }}
                    transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
                  />
                ) : i === stage ? (
                  <g className="origin-center animate-spin motion-reduce:animate-none">
                    <path d="M10 3a7 7 0 1 1-7 7" stroke="var(--theme-text-secondary)" />
                  </g>
                ) : (
                  <circle cx="10" cy="10" r="1.5" fill="var(--theme-border-strong)" />
                )}
              </svg>
              {label}
            </li>
          ))}
        </ol>
      </div>

      <ul className="min-h-[352px] self-start max-lg:border-t max-lg:border-border" aria-label="Starter stocks">
        {stocks.slice(0, 8).map((stock, i) => (
          <li key={stock.symbol} style={{ "--i": i * 2 } as React.CSSProperties} className="rise flex h-11 items-center gap-4 border-b border-border text-[15px]">
            <span className="w-16 font-semibold">{stock.symbol}</span>
            {stock.quantity > 0 ? <span className="text-subtle">{stock.quantity} shares</span> : null}
            <span className="ml-auto">
              {stock.lastPrice ? <span className="page-in block">{formatCurrency(stock.lastPrice)}</span> : <UiSkeleton className="h-3.5 w-14 rounded" />}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
