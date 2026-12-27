"use client";

import { routeBusy, Sk } from "@/components/route-loading/page-skeletons/_common";

/**
 * Neutral in-app placeholder for `(app)/loading.tsx` while a child route’s own `loading.tsx`
 * has not replaced this yet — avoids flashing the dashboard-specific skeleton on every navigation.
 */
export function AppShellContentSkeleton() {
  return (
    <div {...routeBusy}>
      <Sk className="mb-7 h-[2.5rem] w-44 rounded-lg sm:h-[2.8125rem]" />
      <div className="border-t border-border">
        {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
          <div key={i} className="flex min-h-14 items-center gap-6 border-b border-border-subtle">
            <Sk className="h-4 w-14 rounded" />
            <Sk className="h-4 w-32 rounded" />
            <Sk className="ml-auto h-4 w-20 rounded" />
            <Sk className="hidden h-4 w-16 rounded sm:block" />
          </div>
        ))}
      </div>
    </div>
  );
}
