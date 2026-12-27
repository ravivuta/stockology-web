"use client";

import { routeBusy, Sk } from "@/components/route-loading/page-skeletons/_common";

/** Same blocks as Today: total and chart, next moves beside it, then holdings. */
export function DashboardPageSkeleton() {
  return (
    <div className="space-y-14" {...routeBusy}>
      <div className="grid gap-x-14 gap-y-12 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div>
          <div className="flex h-9 items-center">
            <Sk className="h-4 w-20 rounded" />
          </div>
          <Sk className="h-[46px] w-56 rounded-lg sm:h-[53px]" />
          <Sk className="mt-2 h-[22px] w-64 max-w-full rounded" />
          <div className="mb-5 mt-6 flex flex-wrap justify-between gap-x-4 gap-y-1">
            <Sk className="h-9 w-56 rounded-full" />
            <Sk className="h-9 w-44 rounded-full" />
          </div>
          <Sk className="h-[clamp(250px,34vh,330px)] w-full rounded-lg" />
          <div className="mt-8 flex h-11 items-center">
            <Sk className="h-4 w-52 rounded" />
          </div>
        </div>
        <div>
          <div className="mb-3 flex h-11 items-center">
            <Sk className="h-4 w-24 rounded" />
          </div>
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex h-[92px] justify-between gap-6 border-b border-border-subtle py-3.5 last:border-0">
              <div className="flex-1 space-y-2">
                <Sk className="h-4 w-32 rounded" />
                <Sk className="h-3.5 w-full rounded" />
              </div>
              <Sk className="h-4 w-16 rounded" />
            </div>
          ))}
        </div>
      </div>
      <div>
        <div className="mb-3 flex h-9 items-center">
          <Sk className="h-4 w-24 rounded" />
        </div>
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="flex h-14 items-center justify-between gap-6 border-b border-border-subtle">
            <Sk className="h-4 w-40 rounded" />
            <Sk className="h-4 w-24 rounded" />
          </div>
        ))}
      </div>
    </div>
  );
}
