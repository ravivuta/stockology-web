"use client";

import Link from "next/link";
import { SectionTitle } from "@/components/ui/kit";
import { cn } from "@/lib/utils";
import { useMoney } from "@/components/dashboard/amounts";
import { ETF_HATCH } from "@/components/dashboard/MixBar";
import type { Target } from "@/components/dashboard/usePortfolioSummary";

/** Where you are, with a tick where you aim to be. */
export function TargetBar({
  value,
  target,
  scale,
  color = "var(--chart-you)",
  hatch,
  className,
}: {
  value: number;
  target: number;
  scale: number;
  color?: string;
  hatch?: boolean;
  className?: string;
}) {
  const at = (n: number) => `${Math.min(100, (Math.max(0, n) / scale) * 100)}%`;
  return (
    <div aria-hidden="true" className={cn("relative h-1.5 rounded-full bg-border", className)}>
      <span
        className="grow-x absolute inset-y-0 left-0 origin-left rounded-full"
        style={{ width: at(value), backgroundColor: color, backgroundImage: hatch ? ETF_HATCH : undefined }}
      />
      <span className="absolute -inset-y-1 w-0.5 -translate-x-1/2 bg-foreground ring-2 ring-background" style={{ left: at(target) }} />
    </div>
  );
}

export function Targets({ targets, invested }: { targets: Target[]; invested: number }) {
  const { shown, money } = useMoney();
  const scale = Math.min(100, Math.max(...targets.flatMap((t) => [t.actualPct, t.targetPct])) * 1.2);
  const barColor = (key: Target["key"]) => {
    if (key === "cash") return "var(--home-chart-cash-line)";
    return "var(--home-chart-cost-line)";
  };
  return (
    <section>
      <SectionTitle
        action={
          <Link href="/settings" className="inline-flex min-h-11 items-center text-sm text-subtle hover:text-foreground">
            Edit targets
          </Link>
        }
      >
        Mix against target
      </SectionTitle>
      <ul>
        {targets.map((t) => (
          <li key={t.key} className="py-3">
            <p className="mb-3 flex justify-between gap-4 text-[15px]">
              <span>
                {t.label}
                {shown ? <span className="ml-2 text-subtle">{money((t.actualPct / 100) * invested)}</span> : null}
              </span>
              <span className="whitespace-nowrap">
                {Math.round(t.actualPct)}% <span className="text-subtle">of {Math.round(t.targetPct)}%</span>
              </span>
            </p>
            <TargetBar value={t.actualPct} target={t.targetPct} scale={scale} hatch={t.key === "etf"} color={barColor(t.key)} />
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-subtle">Shares of what you paid. The tick is the target.</p>
    </section>
  );
}
