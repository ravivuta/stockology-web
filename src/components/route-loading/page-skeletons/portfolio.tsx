"use client";

import { routeBusy, Sk } from "@/components/route-loading/page-skeletons/_common";

const BARS = [250, 170, 160, 110, 96, 84, 80, 74, 66, 60, 54, 50, 46];

/** Mirrors `app/(app)/portfolio/page.tsx`: header, account tabs, split bar, bars, holdings rows. */
export function PortfolioPageSkeleton() {
  return (
    <div {...routeBusy}>
      <div className="mb-7 flex flex-wrap items-center justify-between gap-3">
        <Sk className="h-11 w-40 rounded-lg" />
        <div className="ml-auto flex gap-2">
          <Sk className="h-11 w-24 rounded-full" />
          <Sk className="h-11 w-28 rounded-full" />
          <Sk className="h-11 w-11 rounded-full" />
        </div>
      </div>
      <div className="flex gap-10 overflow-hidden border-b border-border pb-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="shrink-0 space-y-2">
            <Sk className="h-4 w-20 rounded" />
            <Sk className="h-6 w-24 rounded" />
          </div>
        ))}
      </div>
      <Sk className="mt-7 h-2.5 w-full rounded-[3px]" />
      <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-4 sm:flex sm:gap-x-12">
        {[0, 1, 2, 3].map((i) => (
          <Sk key={i} className="h-11 w-28 rounded" />
        ))}
      </div>
      <Sk className="mt-12 h-6 w-56 rounded" />
      <div className="mt-8 flex h-[326px] items-end gap-2.5 overflow-hidden pb-[52px] sm:gap-3.5">
        {BARS.map((height, i) => (
          <div key={i} className="min-w-[3.75rem] flex-1" style={{ height }}>
            <Sk className="h-full rounded-t" />
          </div>
        ))}
      </div>
      <Sk className="mt-24 h-6 w-72 max-w-full rounded" />
      <div className="mt-16 border-t border-border">
        {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
          <div key={i} className="flex h-[60px] items-center justify-between border-b border-border-subtle">
            <Sk className="h-5 w-32 rounded" />
            <Sk className="h-5 w-24 rounded" />
          </div>
        ))}
      </div>
    </div>
  );
}
