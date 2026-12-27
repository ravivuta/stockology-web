"use client";

import { routeBusy, Sk } from "@/components/route-loading/page-skeletons/_common";

/** Mirrors `app/(app)/simulation/page.tsx`: title and tabs, one row of inputs, rules line, chart. */
export function SimulationPageSkeleton() {
  return (
    <div {...routeBusy}>
      <div className="mb-7 flex flex-wrap items-center gap-x-4 gap-y-3">
        <Sk className="h-10 w-20 rounded-lg sm:h-11" />
        <Sk className="h-5 w-64 rounded-md" />
        <Sk className="h-11 w-60 rounded-full sm:ml-auto" />
      </div>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-5">
        {[0, 1].map((i) => (
          <div key={i} className="min-w-0 flex-1 basis-32 sm:max-w-44">
            <Sk className="mb-1.5 h-5 w-16 rounded-md" />
            <Sk className="h-11 w-full rounded-[10px]" />
          </div>
        ))}
        <div>
          <Sk className="mb-1.5 h-5 w-24 rounded-md" />
          <Sk className="h-11 w-64 rounded-full" />
        </div>
        <Sk className="h-11 w-32 rounded-full max-sm:w-full lg:ml-auto" />
      </div>
      <Sk className="mt-4 h-5 w-full max-w-2xl rounded-md" />
      <div className="mt-8 border-t border-border pt-8">
        <Sk className="h-6 w-48 rounded-md" />
        <Sk className="mt-6 h-[clamp(260px,42vh,400px)] w-full rounded-lg" />
      </div>
    </div>
  );
}
