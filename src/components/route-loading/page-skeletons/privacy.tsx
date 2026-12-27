"use client";

import { routeBusy, Sk } from "@/components/route-loading/page-skeletons/_common";

/** Title beside a column of paragraphs, like `components/public/PublicPage.tsx`. */
export function PrivacyPageSkeleton() {
  return (
    <div className="grid gap-x-12 gap-y-8 lg:grid-cols-[4fr_7fr]" {...routeBusy}>
      <Sk className="h-11 w-56 rounded-lg" />
      <div className="max-w-[66ch] space-y-8">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="space-y-3">
            <Sk className="h-4 w-full rounded" />
            <Sk className="h-4 w-full rounded" />
            <Sk className="h-4 w-2/3 rounded" />
          </div>
        ))}
      </div>
    </div>
  );
}
