"use client";

import { routeBusy, Sk } from "@/components/route-loading/page-skeletons/_common";

/** Stands in for `AuthForm`; the brand and scene come from `(auth)/layout.tsx` and stay on screen. */
export function AuthRouteLoadingSkeleton() {
  return (
    <div {...routeBusy}>
      <Sk className="h-12 w-52 rounded-lg" />
      <Sk className="mt-5 h-4 w-full rounded" />
      <Sk className="mt-3 h-4 w-2/3 rounded" />
      <div className="mt-10 flex gap-3">
        <Sk className="h-5 w-5 shrink-0 rounded" />
        <div className="flex-1 space-y-2.5">
          <Sk className="h-3.5 w-full rounded" />
          <Sk className="h-3.5 w-full rounded" />
          <Sk className="h-3.5 w-3/4 rounded" />
        </div>
      </div>
      <Sk className="mt-7 h-[52px] w-full rounded-full" />
      <Sk className="mt-6 h-3.5 w-full rounded" />
      <Sk className="mt-2.5 h-3.5 w-3/4 rounded" />
      <div className="mt-8 flex justify-between border-t border-border pt-6">
        <Sk className="h-4 w-44 rounded" />
        <Sk className="h-4 w-24 rounded" />
      </div>
    </div>
  );
}

export { AuthRouteLoadingSkeleton as AuthLoginPageSkeleton, AuthRouteLoadingSkeleton as AuthSignupPageSkeleton };
