"use client";

import { useEffect, useLayoutEffect, useState } from "react";
import Link from "next/link";
import { SHORTLIST_CHOICE, SymbolLab } from "@/components/lab/SymbolLab";
import { Collapse, Disclosure, PageHeader } from "@/components/ui/kit";
import { useSubscriptionGate } from "@/hooks/useSubscriptionGate";
import { withAppBasePath } from "@/lib/base-path";
import { syncStocksPmAuthUser } from "@/lib/stocks-pm-account";
import { hasPremiumFeatureAccess } from "@/lib/subscription-limits";
import { createClient } from "@/lib/supabase/client";

/** The Portfolio page links straight to the shortlist replay. */
const WATCHLIST_ANCHOR = "watchlist-simulation";

export default function SimulationPage() {
  const [userId, setUserId] = useState<string | undefined>();
  const [accountChecked, setAccountChecked] = useState(false);
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const { row, loading: subscriptionLoading } = useSubscriptionGate(userId);
  const premium = !subscriptionLoading && hasPremiumFeatureAccess(row ?? null, accountEmail);
  const [choice, setChoice] = useState<string | null>(null);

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
      if (window.location.hash === `#${WATCHLIST_ANCHOR}`) setChoice(SHORTLIST_CHOICE);
    };
    follow();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, []);

  return (
    <>
      <PageHeader title="Lab" note="Replay the app’s rules on past prices" />
      <Collapse open={accountChecked && !subscriptionLoading && !premium}>
        <p className="mb-7 border-y border-border py-4 text-[15px]">
          Running a replay is a premium feature.{" "}
          <Link href={withAppBasePath("/billing/start?next=/simulation")} className="font-medium text-primary underline underline-offset-4">
            Subscribe
          </Link>{" "}
          to test the same recommendation rules the app uses.
        </p>
      </Collapse>
      <section id={WATCHLIST_ANCHOR} aria-label="Replay" className="scroll-mt-24">
        <SymbolLab premium={premium} choice={choice} onChoose={setChoice} />
      </section>
      <div className="mt-14 border-t border-border">
        <Disclosure title="How a replay works">
          <p>
            A replay walks through past closing prices one day at a time and trades whenever the app would have told you to. Each stock uses its
            optimized parameters and the app&apos;s buy, add and trim rules, with the Lab&apos;s own RSI gate switch. For one stock, the max
            investment is the stock limit, and each trade takes the share of it the strategy recommends for that kind of stock. The entire
            shortlist replays every shortlisted stock, including pinned ones, on one shared portfolio with the limits the app recommends.
          </p>
          <p className="mt-3">
            The strategy is plotted as its starting money plus what the trades have gained or lost, and compared with putting that whole amount
            into SPY on the first day.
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
