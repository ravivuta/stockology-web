"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { PageHeader, SectionTitle } from "@/components/ui/kit";

const TOOLS = [
  { href: "/simulation", title: "Lab", text: "Replay the app’s rules on one stock or your watchlist, over one to five years." },
  { href: "/dashboard", title: "Dashboard", text: "Refresh quotes and see what to do next." },
  { href: "/portfolio", title: "Portfolio", text: "Refresh quotes and recommendations for everything you hold." },
];

export default function OptimizationPage() {
  return (
    <>
      <PageHeader title="Optimization" />
      <p className="max-w-[62ch] text-pretty text-lg leading-relaxed">
        Optimization runs in the mobile app. It tunes the rules against your watchlist and logs the trades it suggests.
      </p>
      <div className="mt-12 grid gap-x-12 gap-y-12 xl:grid-cols-[minmax(0,1fr)_300px]">
        <section aria-labelledby="on-the-web">
          <SectionTitle>
            <span id="on-the-web">On the web, use</span>
          </SectionTitle>
          <ul className="border-t border-border">
            {TOOLS.map((tool, i) => (
              <li key={tool.href} className="rise border-b border-border" style={{ "--i": i } as React.CSSProperties}>
                <Link href={tool.href} className="flex min-h-16 items-center gap-6 py-4 hover:bg-row-hover">
                  <span className="grid min-w-0 flex-1 gap-x-6 gap-y-0.5 sm:grid-cols-[8rem_minmax(0,1fr)]">
                    <span className="font-medium">{tool.title}</span>
                    <span className="text-[15px] text-subtle">{tool.text}</span>
                  </span>
                  <ArrowRight aria-hidden="true" className="h-[18px] w-[18px] shrink-0 text-subtle" strokeWidth={1.75} />
                </Link>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-sm text-subtle">While the web app is open, quotes refresh about every 5 minutes.</p>
        </section>
        <section aria-labelledby="coming-next">
          <SectionTitle>
            <span id="coming-next">Coming next</span>
          </SectionTitle>
          <ul className="border-t border-border text-[15px] text-subtle [&>li]:border-b [&>li]:border-border [&>li]:py-4">
            <li>The full optimization trade log, as in the mobile app</li>
            <li>Optimization on our servers, so long runs don’t tie up your device</li>
          </ul>
        </section>
      </div>
    </>
  );
}
