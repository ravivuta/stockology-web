"use client";

import { useEffect, useLayoutEffect, useState } from "react";
import Link from "next/link";
import { SymbolLab } from "@/components/lab/SymbolLab";
import { WatchlistLab } from "@/components/lab/WatchlistLab";
import { Collapse, Disclosure, PageHeader, Segmented } from "@/components/ui/kit";
import { useSubscriptionGate } from "@/hooks/useSubscriptionGate";
import { withAppBasePath } from "@/lib/base-path";
import { syncStocksPmAuthUser } from "@/lib/stocks-pm-account";
import { hasPremiumFeatureAccess } from "@/lib/subscription-limits";
import { createClient } from "@/lib/supabase/client";

/** The Portfolio page links straight to this section. */
const WATCHLIST_ANCHOR = "watchlist-simulation";
const TABS = [
  { value: "symbol", label: "One stock" },
  { value: "watchlist", label: "Your watchlist" },
] as const;

export default function SimulationPage() {
  const [userId, setUserId] = useState<string | undefined>();
  const [accountChecked, setAccountChecked] = useState(false);
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const { row, loading: subscriptionLoading } = useSubscriptionGate(userId);
  const premium = !subscriptionLoading && hasPremiumFeatureAccess(row ?? null, accountEmail);
  const [tab, setTab] = useState<(typeof TABS)[number]["value"]>("symbol");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const supabase = createClient();
        const { data } = await supabase.auth.getUser();
        const uid = data.user?.id;
        if (!uid || cancelled) return;
        setAccountEmail(data.user?.email ?? null);
        const resolved = await syncStocksPmAuthUser(supabase, uid);
        if (!cancelled) setUserId(resolved);
      } finally {
        if (!cancelled) setAccountChecked(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useLayoutEffect(() => {
    const follow = () => {
      if (window.location.hash === `#${WATCHLIST_ANCHOR}`) setTab("watchlist");
    };
    follow();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, []);

  return (
    <>
      <PageHeader title="Lab" note="Replay the app’s rules on past prices">
        <Segmented
          label="What to replay"
          className="max-sm:w-[calc(100vw-2rem)] max-sm:[&_button]:flex-1 [&_button]:min-h-11"
          options={TABS}
          value={tab}
          onChange={setTab}
        />
      </PageHeader>
      <Collapse open={accountChecked && !subscriptionLoading && !premium}>
        <p className="mb-7 border-y border-border py-4 text-[15px]">
          Running a replay is a premium feature.{" "}
          <Link href={withAppBasePath("/billing/start?next=/simulation")} className="font-medium text-primary underline underline-offset-4">
            Subscribe
          </Link>{" "}
          to test the same recommendation rules the app uses.
        </p>
      </Collapse>
      <section hidden={tab !== "symbol"} aria-label="Replay one stock">
        <SymbolLab premium={premium} />
      </section>
      <section id={WATCHLIST_ANCHOR} hidden={tab !== "watchlist"} aria-label="Replay your watchlist" className="scroll-mt-24">
        <WatchlistLab premium={premium} />
      </section>
      <div className="mt-14 border-t border-border">
        <Disclosure title="How a replay works">
          <p>
            A replay walks through past closing prices one day at a time and trades whenever the app would have told you to. One stock uses its own
            saved average and the app&apos;s buy, add and trim rules, with its own RSI gate switch. Its max investment is the stock limit, and each
            trade takes the share of it the strategy recommends for that kind of stock. Your watchlist uses the same shortlist and risk rules as the
            iOS app and shares one pot of cash. When the size limit is on, only the top list and ETFs take part.
          </p>
          <p className="mt-3">
            One stock is plotted as its max investment plus what the trades have gained or lost, and compared with putting that whole max investment into SPY on the first day. For your watchlist, buy and hold is the same
            money spread evenly over the same stocks on the first day and left alone.
          </p>
          <p className="mt-3">
            Score checks for new buys, AI sentiment, wash-sale and long-term-only rules are left out on purpose, as in the iOS app. Past results do not predict future
            ones.
          </p>
        </Disclosure>
      </div>
    </>
  );
}
