"use client";

import { routeBusy, Sk } from "@/components/route-loading/page-skeletons/_common";

/** Mirrors the first step of `app/(app)/onboarding/page.tsx`. */
export function OnboardingPageSkeleton() {
  return (
    <div className="flex min-h-dvh flex-col" {...routeBusy}>
      <div className="mx-auto flex h-[72px] w-full max-w-[1120px] shrink-0 items-center justify-between px-5 sm:px-8">
        <Sk className="h-6 w-32 rounded" />
        <Sk className="h-4 w-20 rounded" />
      </div>
      <div className="mx-auto w-full max-w-[1120px] px-5 sm:px-8">
        <div className="h-0.5 rounded-full bg-border" />
      </div>
      <div className="mx-auto flex w-full max-w-[1120px] flex-1 flex-col px-5 py-10 sm:px-8 lg:pb-14 lg:pt-[max(3.5rem,14vh)]">
        <div className="grid gap-x-20 gap-y-10 lg:grid-cols-2">
          <div>
            <Sk className="h-12 w-4/5 rounded-lg" />
            <Sk className="mt-5 h-4 w-full max-w-md rounded" />
            <Sk className="mt-3 h-4 w-3/4 max-w-sm rounded" />
          </div>
          <div className="border-t border-border">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="flex gap-6 border-b border-border py-5">
                <Sk className="h-4 w-10 rounded" />
                <Sk className="h-4 flex-1 rounded" />
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="border-t border-border">
        <div className="mx-auto flex h-20 max-w-[1120px] items-center justify-end px-5 sm:px-8">
          <Sk className="h-11 w-36 rounded-full" />
        </div>
      </div>
    </div>
  );
}
