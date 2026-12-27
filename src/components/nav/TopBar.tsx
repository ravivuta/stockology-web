"use client";

import Link from "next/link";
import { useState } from "react";
import { CircleHelp, Plus, Search, Settings2 } from "lucide-react";
import { BrandMark } from "@/components/landing/BrandMark";
import { SymbolSearch } from "@/components/nav/SymbolSearch";
import { openTrade } from "@/components/trade/openTrade";
import { Button, IconButton } from "@/components/ui/kit";
import { usePortfolioStore } from "@/store/portfolioStore";

function pricesFrom(at: string | null): string | null {
  const d = at ? new Date(at) : null;
  if (!d || Number.isNaN(d.getTime())) return null;
  return d.toDateString() === new Date().toDateString()
    ? `Prices from ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`
    : `Prices from ${d.toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
}

export function TopBar({ pathname }: { pathname: string }) {
  const lastRefreshAt = usePortfolioStore((s) => s.lastRefreshAt);
  const [searching, setSearching] = useState(false);
  const icon = { className: "h-5 w-5", strokeWidth: 1.75 } as const;

  return (
    <header className="sticky top-0 z-30 border-b border-border bg-background pt-[env(safe-area-inset-top)] lg:border-transparent">
      <div className="mx-auto hidden h-20 max-w-[1440px] items-center gap-4 px-9 lg:flex">
        <SymbolSearch className="w-full max-w-[360px]" />
        <p className="ml-auto whitespace-nowrap text-sm text-subtle max-xl:invisible">{pricesFrom(lastRefreshAt)}</p>
        {/* Watchlist has its own import, which adds symbols instead of holdings. */}
        {pathname === "/watchlist" ? null : <Button href="/portfolio?import=1">Import CSV</Button>}
        <Button look="primary" onClick={() => openTrade()}>
          Record trade
        </Button>
      </div>
      <div className="flex h-16 items-center gap-1 px-4 lg:hidden">
        {searching ? (
          <>
            <SymbolSearch autoFocus onDone={() => setSearching(false)} className="flex-1" />
            <Button look="quiet" small onClick={() => setSearching(false)}>
              Close
            </Button>
          </>
        ) : (
          <>
            <Link href="/dashboard" className="mr-auto flex min-h-11 items-center gap-2 text-[17px] font-semibold tracking-[-0.01em]">
              <BrandMark />
              Stocks PM
            </Link>
            <IconButton label="Search a symbol" onClick={() => setSearching(true)}>
              <Search {...icon} />
            </IconButton>
            <Link
              href={pathname === "/settings" ? "/help" : "/settings"}
              aria-label={pathname === "/settings" ? "Help" : "Settings"}
              className="ui-press inline-flex h-11 w-11 items-center justify-center rounded-full text-subtle hover:text-foreground"
            >
              {pathname === "/settings" ? <CircleHelp {...icon} /> : <Settings2 {...icon} />}
            </Link>
            <button
              type="button"
              aria-label="Record trade"
              onClick={() => openTrade()}
              className="ml-1 inline-flex h-10 w-10 items-center justify-center rounded-full bg-lime text-lime-ink"
            >
              <Plus className="h-5 w-5" strokeWidth={2.25} />
            </button>
          </>
        )}
      </div>
    </header>
  );
}
