"use client";

import { useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { normalizeAppPathname } from "@/lib/base-path";
import { usePortfolioStore } from "@/store/portfolioStore";
import { useSubscriptionGate, type SubRow } from "@/hooks/useSubscriptionGate";
import type { User } from "@supabase/supabase-js";
import Sidebar from "@/components/nav/Sidebar";
import { NAV_ITEMS } from "@/components/nav/navItems";
import { TopBar } from "@/components/nav/TopBar";
import { TradeDialog } from "@/components/trade/TradeDialog";
import { STOCKS_PM_ONBOARDING_USER_META_KEY } from "@/lib/onboarding-meta";
import { PageLoading } from "@/components/ui/PageLoading";
import { useHydrateTickerFundamentals } from "@/hooks/useHydrateTickerFundamentals";
import { isPaidSubscriptionTier } from "@/lib/subscription-state";
import { canUseAISentimentSetting, hasPremiumFeatureAccess } from "@/lib/subscription-limits";
import { cn } from "@/lib/utils";

function MobileNav({ pathname }: { pathname: string }) {
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background pb-[max(0.25rem,env(safe-area-inset-bottom))] lg:hidden"
    >
      <div className="mx-auto grid max-w-2xl grid-cols-5">
        {NAV_ITEMS.map(({ href, label, icon: Icon, also }) => {
          const active = pathname === href || also?.includes(pathname);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className={cn("ui-press relative flex h-14 flex-col items-center justify-center gap-1 text-xs", active ? "font-medium text-foreground" : "text-subtle")}
            >
              {active ? <span className="grow-x absolute inset-x-6 -top-px h-0.5 bg-primary" /> : null}
              <Icon className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
              {label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

function planFromSubscription(row: SubRow, allowed: boolean): string {
  if (!allowed) return "Free";
  if (row?.billing_exempt) return "Admin";
  if (isPaidSubscriptionTier(row?.subscription_tier)) {
    const tier = row?.subscription_tier?.trim().toLowerCase();
    return tier === "monthly" ? "Monthly" : tier === "yearly" ? "Yearly" : "Pro";
  }
  return row?.trial_expires_at ? "Trial" : "Free";
}

export function AppShell({
  user,
  dataUserId,
  children,
  serverSubscription,
  hasCloudPortfolio = false,
}: {
  user: User;
  /** `public.users.id` / snapshot owner: may differ from `user.id` when mobile used Google sub / Apple id. */
  dataUserId: string;
  children: React.ReactNode;
  serverSubscription: SubRow;
  /** True when Supabase has portfolio snapshots for this user (e.g. synced from iOS) — skip web onboarding. */
  hasCloudPortfolio?: boolean;
}) {
  const pathname = normalizeAppPathname(usePathname());
  const router = useRouter();
  const localOnboardingDone = usePortfolioStore((s) => s.onboardingComplete);
  const useAISentimentForRecommendations = usePortfolioStore((s) => s.useAISentimentForRecommendations);
  const useMarketRegimeCashTilt = usePortfolioStore((s) => s.useMarketRegimeCashTilt);
  const { row, allowed, loading } = useSubscriptionGate(dataUserId, serverSubscription);
  const canUseAISentiment = canUseAISentimentSetting(row ?? null, user.email);
  const hasPremiumFeatures = hasPremiumFeatureAccess(row ?? null, user.email);

  const serverOnboardingDone = user.user_metadata?.[STOCKS_PM_ONBOARDING_USER_META_KEY] === true;
  const onboardingDone = serverOnboardingDone || localOnboardingDone || hasCloudPortfolio;
  useHydrateTickerFundamentals({ enabled: allowed && onboardingDone });

  const metaDone = serverOnboardingDone;
  useEffect(() => {
    if (metaDone) return;
    const local = usePortfolioStore.getState().onboardingComplete;
    if (!local && !hasCloudPortfolio) return;
    void createClient()
      .auth.updateUser({ data: { [STOCKS_PM_ONBOARDING_USER_META_KEY]: true } })
      .then(() => router.refresh());
  }, [metaDone, user.id, hasCloudPortfolio, router]);

  useEffect(() => {
    if (!loading && !allowed && pathname !== "/settings") {
      router.replace("/settings");
      return;
    }
    if (pathname === "/onboarding" && onboardingDone) {
      router.replace("/dashboard");
    }
  }, [allowed, loading, pathname, onboardingDone, router]);

  useEffect(() => {
    if (!allowed) return;
    if (!onboardingDone && pathname !== "/onboarding") router.replace("/onboarding");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed, onboardingDone, pathname]);

  useEffect(() => {
    if (!allowed || !onboardingDone) return;
    usePortfolioStore.getState().recalcMetrics();
  }, [allowed, onboardingDone]);

  useEffect(() => {
    const disableAISentiment = !canUseAISentiment && useAISentimentForRecommendations;
    const disableMarketOutlook = !hasPremiumFeatures && useMarketRegimeCashTilt;
    if (!disableAISentiment && !disableMarketOutlook) return;
    usePortfolioStore.setState({
      ...(disableAISentiment ? { useAISentimentForRecommendations: false } : {}),
      ...(disableMarketOutlook ? { useMarketRegimeCashTilt: false } : {}),
    });
    usePortfolioStore.getState().recalcMetrics();
  }, [canUseAISentiment, hasPremiumFeatures, useAISentimentForRecommendations, useMarketRegimeCashTilt]);

  if (!loading && !allowed && pathname !== "/settings") {
    return (
      <div className="app-interactive-ui min-h-dvh bg-background">
        <PageLoading message="Checking subscription…" compact />
      </div>
    );
  }

  if (!allowed && pathname === "/onboarding") {
    return (
      <div className="app-interactive-ui min-h-dvh bg-background">
        <PageLoading message="Redirecting to billing…" compact />
      </div>
    );
  }

  if (allowed && !onboardingDone && pathname !== "/onboarding") {
    return (
      <div className="app-interactive-ui min-h-dvh bg-background">
        <PageLoading message="Preparing your workspace…" compact />
      </div>
    );
  }

  const displayName =
    (typeof user.user_metadata?.full_name === "string" && user.user_metadata.full_name) ||
    (typeof user.user_metadata?.name === "string" && user.user_metadata.name) ||
    "";
  const email = user.email ?? "";
  const planLabel = planFromSubscription(row ?? null, allowed);

  if (pathname === "/onboarding") {
    if (onboardingDone) {
      return (
        <div className="app-interactive-ui min-h-dvh bg-background">
          <PageLoading message="Redirecting…" compact />
        </div>
      );
    }
    return (
      <div className="app-interactive-ui min-h-screen min-h-dvh w-full bg-background">
        {children}
      </div>
    );
  }

  return (
    <div className="app-interactive-ui min-h-dvh bg-background lg:pl-[232px]">
      <a
        href="#content"
        className="sr-only z-[60] rounded-full bg-lime px-5 py-3 font-semibold text-lime-ink focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        Skip to content
      </a>
      <Sidebar userDisplayName={displayName} userEmail={email} planLabel={planLabel} />
      <TopBar pathname={pathname} />
      {/* The key replays the entrance once per page, not on every state change. */}
      <main id="content" key={pathname} className="page-in mx-auto w-full max-w-[1440px] px-4 pb-28 pt-6 sm:px-6 lg:px-9 lg:pb-16 lg:pt-7">
        {children}
      </main>
      <MobileNav pathname={pathname} />
      <TradeDialog />
    </div>
  );
}
