"use client";

import { routeBusy, Sk } from "@/components/route-loading/page-skeletons/_common";

/** Mirrors `app/(app)/help/page.tsx`: title, search, index, topic rows. */
export function HelpPageSkeleton() {
  return (
    <div {...routeBusy}>
      <div className="mb-7 flex min-h-[45px] items-center justify-between">
        <Sk className="h-9 w-24 rounded-lg" />
        <Sk className="h-11 w-44 rounded-full" />
      </div>
      <Sk className="h-[52px] max-w-[640px] rounded-[10px]" />
      <div className="mt-[54px] grid gap-x-16 lg:grid-cols-[12rem_minmax(0,1fr)]">
        <div className="hidden space-y-6 pt-3 lg:block">
          {[0, 1, 2, 3, 4, 5, 6].map((i) => (
            <Sk key={i} className={`h-4 rounded ${["w-28", "w-24", "w-36"][i % 3]}`} />
          ))}
        </div>
        <div className="max-w-[820px] space-y-12">
          {[3, 3, 7].map((rows, s) => (
            <div key={s}>
              <div className="border-b border-border pb-3">
                <Sk className="h-7 w-36 rounded" />
              </div>
              {Array.from({ length: rows }, (_, i) => (
                <div key={i} className="flex h-[57px] items-center border-b border-border">
                  <Sk className={`h-4 rounded ${["w-44", "w-32", "w-40"][i % 3]}`} />
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
