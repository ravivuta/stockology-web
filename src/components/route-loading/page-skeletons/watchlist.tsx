"use client";

import { routeBusy, Sk } from "@/components/route-loading/page-skeletons/_common";

const ROWS = Array.from({ length: 9 }, (_, i) => i);

/** Same blocks as `app/(app)/watchlist/page.tsx`: title and actions, filters, then rows. */
export function WatchlistPageSkeleton() {
  return (
    <div {...routeBusy}>
      <div className="mb-7 flex items-center gap-3">
        <Sk className="h-10 w-36 rounded-lg" />
        <Sk className="ml-auto h-11 w-28 rounded-full" />
        <Sk className="h-11 w-28 rounded-full max-md:hidden" />
        <Sk className="h-11 w-28 rounded-full max-md:hidden" />
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-6 md:mb-2">
        <Sk className="mr-auto h-9 w-52 rounded-full" />
        <Sk className="h-9 w-72 rounded-full max-md:hidden" />
        <Sk className="h-11 w-full rounded-full md:w-48" />
      </div>
      <div className="mb-1 mt-3 flex h-11 items-center md:mt-5 md:h-9">
        <Sk className="h-5 w-40 rounded" />
        <Sk className="ml-auto h-9 w-56 rounded-full max-md:hidden" />
      </div>
      <div className="h-11 border-b border-border" />
      {ROWS.map((i) => (
        <div key={i} className="flex h-16 items-center gap-4 border-b border-border-subtle md:h-[53px]">
          <Sk className="h-4 w-4 rounded" />
          <Sk className="h-4 w-32 rounded md:w-40" />
          <Sk className="h-2 flex-1 rounded-full max-md:hidden" />
          <Sk className="ml-auto h-4 w-16 rounded md:w-72" />
        </div>
      ))}
    </div>
  );
}
