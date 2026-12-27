"use client";

import { routeBusy, Sk } from "@/components/route-loading/page-skeletons/_common";

/** Mirrors `app/(app)/csv-help/page.tsx`: header, intro, sections with an example table. */
export function CsvHelpPageSkeleton() {
  return (
    <div {...routeBusy}>
      <div className="mb-7 flex flex-wrap items-center justify-between gap-3">
        <Sk className="h-11 w-36 rounded-lg" />
        <Sk className="ml-auto h-11 w-40 rounded-full" />
      </div>
      <div className="max-w-[72ch] space-y-14">
        <Sk className="h-[88px] w-full rounded" />
        {[0, 1].map((i) => (
          <div key={i} className="space-y-4">
            <Sk className="h-8 w-64 max-w-full rounded" />
            <Sk className="h-12 w-full rounded" />
            <Sk className="h-36 w-full rounded-xl" />
          </div>
        ))}
      </div>
    </div>
  );
}
