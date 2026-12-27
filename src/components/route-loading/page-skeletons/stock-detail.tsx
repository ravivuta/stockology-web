"use client";

import { routeBusy, Sk } from "@/components/route-loading/page-skeletons/_common";

/** Same places as `StockDetail`: name and price, verdict, chart, position, then the steps. */
export function StockDetailPageSkeleton() {
  return (
    <div {...routeBusy}>
      <div className="mb-8">
        <Sk className="my-2 h-5 w-20 rounded" />
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <Sk className="h-11 w-64 max-w-full rounded-lg" />
          <Sk className="h-9 w-32 rounded-full" />
          <Sk className="h-9 w-52 rounded-lg sm:ml-auto" />
        </div>
      </div>
      <div className="grid gap-x-12 gap-y-8 xl:grid-cols-[minmax(0,1fr)_300px] xl:grid-rows-[auto_1fr]">
        <div className="xl:col-start-2">
          <Sk className="h-10 w-48 rounded-lg" />
          <Sk className="mt-5 h-5 w-full rounded" />
          <Sk className="mt-2 h-5 w-3/4 rounded" />
          <Sk className="mt-5 h-11 w-full rounded-full" />
        </div>
        <div className="xl:col-start-1 xl:row-span-2 xl:row-start-1">
          <Sk className="mb-5 h-9 w-72 max-w-full rounded-full" />
          <Sk className="h-[clamp(280px,44dvh,400px)] w-full rounded-lg" />
        </div>
        <div className="border-t border-border">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="flex min-h-11 items-center justify-between border-b border-border-subtle">
              <Sk className="h-4 w-20 rounded" />
              <Sk className="h-4 w-24 rounded" />
            </div>
          ))}
        </div>
      </div>
      <Sk className="mt-14 h-5 w-36 rounded" />
      <div className="mt-6 grid gap-5 xl:grid-cols-6">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <Sk key={i} className="h-16 rounded-lg" />
        ))}
      </div>
    </div>
  );
}
