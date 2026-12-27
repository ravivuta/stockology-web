"use client";

import { routeBusy, Sk } from "@/components/route-loading/page-skeletons/_common";

/** The headline list alone. The page shows it while stories load, so the route skeleton hands over without a jump. */
export function NewsListSkeleton() {
  return (
    <>
      <div className="flex min-h-9 items-center pb-2">
        <Sk className="h-4 w-20 rounded" />
      </div>
      {[0, 1, 2, 3, 4, 5, 6].map((i) => (
        <div
          key={i}
          className={`flex items-start gap-6 border-t border-border-subtle ${i === 0 ? "py-6" : "py-4"}`}
        >
          <div className="min-w-0 flex-1">
            <Sk className={i === 0 ? "h-8 w-[88%] rounded-md" : "h-6 w-[82%] rounded"} />
            {i === 0 ? <Sk className="mt-2 h-8 w-2/3 rounded-md" /> : null}
            <Sk className="mt-3 h-4 w-36 rounded" />
          </div>
          <div className="hidden w-[272px] justify-between md:flex">
            <Sk className="h-9 w-20 rounded" />
            <Sk className="h-9 w-14 rounded" />
            <Sk className="h-4 w-12 rounded" />
          </div>
        </div>
      ))}
    </>
  );
}

export function NewsPageSkeleton() {
  return (
    <div {...routeBusy}>
      <Sk className="mb-7 h-[2.5rem] w-28 rounded-lg sm:h-[2.8125rem]" />
      <div className="min-[1360px]:grid min-[1360px]:grid-cols-[minmax(0,1fr)_304px] min-[1360px]:gap-x-14">
        <div className="mb-6 border-t border-border min-[1360px]:col-start-2 min-[1360px]:row-start-1 min-[1360px]:mb-0 min-[1360px]:border-0">
          <div className="flex min-h-14 items-center justify-between border-b border-border min-[1360px]:hidden">
            <Sk className="h-4 w-20 rounded" />
            <Sk className="h-4 w-24 rounded" />
          </div>
          <div className="hidden min-[1360px]:block">
            <Sk className="mt-2 h-4 w-20 rounded" />
            <Sk className="mt-5 h-8 w-32 rounded-md" />
            <Sk className="mt-4 h-[230px] w-full rounded-md" />
          </div>
        </div>
        <div className="min-w-0 min-[1360px]:col-start-1 min-[1360px]:row-start-1">
          <div className="mb-7 flex flex-col gap-3 sm:flex-row-reverse sm:items-center sm:justify-between">
            <Sk className="h-11 w-full rounded-[10px] sm:w-64" />
            <Sk className="h-11 w-64 rounded-full sm:h-9" />
          </div>
          <NewsListSkeleton />
        </div>
      </div>
    </div>
  );
}
