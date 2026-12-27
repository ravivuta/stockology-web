"use client";

import { routeBusy, Sk } from "@/components/route-loading/page-skeletons/_common";

/** Mirrors `app/(app)/optimization/page.tsx`: title, one paragraph, three links, coming next. */
export function OptimizationPageSkeleton() {
  return (
    <div {...routeBusy}>
      <Sk className="mb-7 h-10 w-52 rounded-lg sm:h-11" />
      <Sk className="h-14 w-full max-w-xl rounded-md" />
      <div className="mt-12 grid gap-x-12 gap-y-12 xl:grid-cols-[minmax(0,1fr)_300px]">
        {[3, 2].map((rows) => (
          <div key={rows}>
            <Sk className="mb-3 h-6 w-36 rounded-md" />
            <div className="border-t border-border">
              {Array.from({ length: rows }, (_, i) => (
                <div key={i} className="flex min-h-16 items-center border-b border-border">
                  <Sk className="h-5 w-3/4 rounded-md" />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
