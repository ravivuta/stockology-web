"use client";

import { routeBusy, Sk } from "@/components/route-loading/page-skeletons/_common";

/** Mirrors `app/(app)/settings/page.tsx`: title, sections on the left, section index on the right (a strip on phones). */
export function SettingsPageSkeleton() {
  return (
    <div {...routeBusy}>
      <Sk className="mb-7 h-10 w-40 rounded-lg" />
      <div className="lg:grid lg:grid-cols-[minmax(0,52rem)_11rem] lg:justify-between lg:gap-x-16">
        <div className="-mx-4 mb-8 flex gap-2 overflow-hidden border-b border-border px-5 py-2.5 sm:-mx-6 lg:order-2 lg:mx-0 lg:mb-0 lg:flex-col lg:border-0 lg:p-0">
          {[0, 1, 2, 3, 4, 5, 6].map((i) => (
            <Sk key={i} className="h-8 w-24 shrink-0 rounded-[10px] lg:w-32" />
          ))}
        </div>
        <div className="min-w-0">
          <Sk className="mb-5 h-6 w-16 rounded-md" />
          <div className="border-t border-border pt-6">
            <Sk className="h-11 w-64 max-w-full rounded-lg" />
            <Sk className="mt-3 h-5 w-80 max-w-full rounded-md" />
            <Sk className="mt-6 h-11 w-52 rounded-full" />
          </div>
          <Sk className="mb-5 mt-28 h-6 w-28 rounded-md" />
          <div className="grid grid-cols-3 gap-3 sm:gap-5">
            {[0, 1, 2].map((i) => (
              <Sk key={i} className="aspect-[4/5] rounded-[14px] sm:aspect-[8/5]" />
            ))}
          </div>
          <Sk className="mb-5 mt-32 h-6 w-24 rounded-md" />
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex items-center gap-8 border-t border-border py-4">
              <div className="flex-1 space-y-2">
                <Sk className="h-5 w-56 max-w-full rounded-md" />
                <Sk className="h-4 w-80 max-w-full rounded-md" />
              </div>
              <Sk className="h-7 w-12 rounded-full" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
