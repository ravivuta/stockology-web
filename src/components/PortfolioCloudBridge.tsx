"use client";

import { useEffect, useState } from "react";
import { parseCloudSnapshotForStore } from "@/lib/cloud-snapshot-hydration";
import { mergeLocalScoreCache } from "@/lib/local-score-cache";
import {
  portfolioHoldingsIdentityFingerprint,
  portfolioOptimizationFingerprint,
  portfolioSyncFingerprint,
  loadGlobalSettingsForUser,
  patchFromCloudGlobalSettings,
  saveGlobalSettingsForUser,
  globalSettingsFromStore,
} from "@/lib/portfolio-cloud-sync";
import { createClient } from "@/lib/supabase/client";
import {
  ACTIVE_AUTH_USER_KEY,
  ACTIVE_DATA_USER_KEY,
  clearPortfolioSessionStorageFlags,
  emptyPortfolioStore,
  readPortfolioDraftForUser,
  saveCurrentPortfolioDraftForUser,
} from "@/lib/clear-portfolio-client-state";
import {
  flushCurrentPortfolioSnapshotNow,
  markLastPushedPortfolioFingerprint,
  noteUnsavedLocalPortfolioMutation,
  pushPortfolioSnapshotSlice,
  rememberAppliedCloudSnapshot,
  retryPendingPortfolioSnapshot,
  unsavedPortfolioSlice,
} from "@/lib/portfolio-snapshot-client";
import { localSettingsAreDirty, usePortfolioStore } from "@/store/portfolioStore";

export type CloudSnapshotHydrationProps = {
  holdings: unknown;
  cash_balance: unknown;
  total_portfolio_value: unknown;
  updated_at?: string | null;
} | null;

function sliceIsEmpty(slice: {
  cashBalance: number;
  fixedIncomeByAccount: Record<string, number>;
  stocks: unknown[];
  lotsBySymbol: Record<string, unknown>;
}) {
  return (
    Math.abs(slice.cashBalance) < 0.005 &&
    Object.keys(slice.fixedIncomeByAccount).length === 0 &&
    slice.stocks.length === 0 &&
    Object.keys(slice.lotsBySymbol).length === 0
  );
}

function hasMeaningfulSlice(slice: {
  cashBalance: number;
  fixedIncomeByAccount: Record<string, number>;
  stocks: unknown[];
  lotsBySymbol: Record<string, unknown>;
  onboardingComplete?: boolean;
}) {
  return (
    Math.abs(slice.cashBalance) >= 0.005 ||
    Object.values(slice.fixedIncomeByAccount).some((value) => Number(value) > 0.005) ||
    slice.stocks.length > 0 ||
    Object.keys(slice.lotsBySymbol).length > 0 ||
    slice.onboardingComplete === true
  );
}

/**
 * One-time hydrate from Supabase snapshot into the persisted Zustand store, and debounced push-back for iOS.
 */
export function PortfolioCloudBridge({
  authUserId,
  dataUserId,
  cloudSnapshot,
}: {
  authUserId: string;
  dataUserId: string;
  cloudSnapshot: CloudSnapshotHydrationProps;
}) {
  const [syncReady, setSyncReady] = useState(false);
  const [storeHydrated, setStoreHydrated] = useState(() => usePortfolioStore.persist.hasHydrated());

  useEffect(() => {
    if (usePortfolioStore.persist.hasHydrated()) {
      setStoreHydrated(true);
      return;
    }
    const unsub = usePortfolioStore.persist.onFinishHydration(() => {
      setStoreHydrated(true);
    });
    return () => {
      unsub();
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!storeHydrated) return;
    // Bump suffix when client-side identity or restore logic changes so clients re-apply once.
    const key = `stocks-pm-cloud-hydrated:v4:${dataUserId}`;
    try {
      // The book lives in localStorage, so its owner does too: a new tab must notice a changed account.
      const prevActive = localStorage.getItem(ACTIVE_DATA_USER_KEY) ?? sessionStorage.getItem(ACTIVE_DATA_USER_KEY);
      const prevAuthUserId = localStorage.getItem(ACTIVE_AUTH_USER_KEY) ?? sessionStorage.getItem(ACTIVE_AUTH_USER_KEY);
      const authUserChanged = !!prevAuthUserId && prevAuthUserId !== authUserId;
      const dataUserChanged = !!prevActive && prevActive !== dataUserId;

      if (dataUserChanged) {
        if (authUserChanged) {
          saveCurrentPortfolioDraftForUser(prevActive);
          emptyPortfolioStore();
        }
        clearPortfolioSessionStorageFlags();
      }
      sessionStorage.setItem(ACTIVE_DATA_USER_KEY, dataUserId);
      sessionStorage.setItem(ACTIVE_AUTH_USER_KEY, authUserId);
      localStorage.setItem(ACTIVE_DATA_USER_KEY, dataUserId);
      localStorage.setItem(ACTIVE_AUTH_USER_KEY, authUserId);

      const state = usePortfolioStore.getState();
      const hasLocalState =
        state.cashBalance > 0 ||
        state.stocks.length > 0 ||
        state.onboardingComplete ||
        Object.keys(state.lotsBySymbol).length > 0;

      const draftForDataUser = readPortfolioDraftForUser(dataUserId);
      const draftForAuthUser = authUserId !== dataUserId ? readPortfolioDraftForUser(authUserId) : null;
      const preferredDraft = draftForDataUser ?? draftForAuthUser;
      
      if (cloudSnapshot) {
        const parsedCloud = parseCloudSnapshotForStore({
          holdings: cloudSnapshot.holdings,
          cash_balance: cloudSnapshot.cash_balance,
        });

        // Preserve local watchlist-only stocks (quantity === 0, no open lots) when merging
        // cloud snapshot, since cloud snapshot might not include metadata for all watchlist items.
        const localState = usePortfolioStore.getState();
        const cloudSymbolSet = new Set(parsedCloud.stocks.map((s) => s.symbol));
        const preservedWatchlistStocks = localState.stocks.filter((s) => {
          if (cloudSymbolSet.has(s.symbol)) return false; // Cloud has this symbol
          if (s.quantity > 0) return false; // Only preserve watchlist (qty === 0)
          const lots = localState.lotsBySymbol[s.symbol];
          return !lots || lots.open.length === 0; // Only if no open lots
        });

        // Merge watchlist back in with cloud payload, and keep local score inputs and score.
        const mergedStocks = mergeLocalScoreCache(
          [...parsedCloud.stocks, ...preservedWatchlistStocks],
          localState.stocks
        );
        const mergedLots = {
          ...parsedCloud.lotsBySymbol,
          ...Object.fromEntries(
            preservedWatchlistStocks.map((s) => [s.symbol, localState.lotsBySymbol[s.symbol] ?? { open: [], sold: [] }])
          ),
        };

        const cloudSlice = {
          cashBalance: parsedCloud.cashBalance,
          fixedIncomeByAccount: parsedCloud.fixedIncomeByAccount,
          stocks: mergedStocks,
          lotsBySymbol: mergedLots,
        };
        const cloudLooksEmpty = !hasMeaningfulSlice(cloudSlice);

        // Only this account's own unsaved edit may win over the cloud. It is pushed again once sync is ready.
        const unsaved = unsavedPortfolioSlice(dataUserId, cloudSnapshot.updated_at);
        if (unsaved) {
          usePortfolioStore.getState().replaceFromCloudSync({ ...unsaved, onboardingComplete: true });
          rememberAppliedCloudSnapshot(dataUserId, cloudSnapshot.updated_at);
          sessionStorage.setItem(key, "1");
          setSyncReady(true);
          return;
        }

        if (cloudLooksEmpty && preferredDraft && hasMeaningfulSlice(preferredDraft)) {
          // Safety: if cloud payload is empty but we have a meaningful local draft for
          // this signed-in identity, restore the draft instead of wiping the portfolio.
          usePortfolioStore.getState().replaceFromCloudSync(preferredDraft);
          sessionStorage.setItem(key, "1");
          setSyncReady(true);
          return;
        }

        usePortfolioStore.getState().replaceFromCloudSync({
          cashBalance: cloudSlice.cashBalance,
          fixedIncomeByAccount: cloudSlice.fixedIncomeByAccount,
          stocks: mergedStocks,
          lotsBySymbol: mergedLots,
          onboardingComplete:
            parsedCloud.cashBalance > 0 ||
            Object.values(parsedCloud.fixedIncomeByAccount).some((value) => Number(value) > 0.005) ||
            mergedStocks.length > 0,
        });
        const applied = usePortfolioStore.getState();
        markLastPushedPortfolioFingerprint(
          dataUserId,
          portfolioSyncFingerprint({
            cashBalance: applied.cashBalance,
            fixedIncomeByAccount: applied.fixedIncomeByAccount,
            stocks: applied.stocks,
            lotsBySymbol: applied.lotsBySymbol,
          })
        );
        rememberAppliedCloudSnapshot(dataUserId, cloudSnapshot.updated_at);
        sessionStorage.setItem(key, "1");
        setSyncReady(true);
        return;
      }
      
      // Only apply draft if no cloud snapshot
      if (!hasLocalState) {
        const draft = preferredDraft;
        if (draft) {
          usePortfolioStore.getState().replaceFromCloudSync(draft);
          sessionStorage.setItem(key, "1");
        }
      }
    } finally {
      setSyncReady(true);
    }
  }, [authUserId, dataUserId, cloudSnapshot, storeHydrated]);

  useEffect(() => {
    if (!syncReady || !dataUserId) return;

    retryPendingPortfolioSnapshot(dataUserId);

    const flushNow = () => {
      void flushCurrentPortfolioSnapshotNow(false);
    };

    const handleOnline = () => {
      retryPendingPortfolioSnapshot(dataUserId);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        flushNow();
      } else {
        retryPendingPortfolioSnapshot(dataUserId);
      }
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("pagehide", flushNow);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    let deferredDuringOptimize = false;
    const unsub = usePortfolioStore.subscribe((state, prev) => {
      const prevSlice = {
        cashBalance: prev.cashBalance,
        fixedIncomeByAccount: prev.fixedIncomeByAccount,
        stocks: prev.stocks,
        lotsBySymbol: prev.lotsBySymbol,
      };
      const nextSlice = {
        cashBalance: state.cashBalance,
        fixedIncomeByAccount: state.fixedIncomeByAccount,
        stocks: state.stocks,
        lotsBySymbol: state.lotsBySymbol,
      };
      const structuralChanged =
        portfolioHoldingsIdentityFingerprint(prevSlice) !== portfolioHoldingsIdentityFingerprint(nextSlice) ||
        prevSlice.cashBalance !== nextSlice.cashBalance ||
        portfolioOptimizationFingerprint(prevSlice) !== portfolioOptimizationFingerprint(nextSlice);
      if (structuralChanged) {
        noteUnsavedLocalPortfolioMutation(dataUserId, state.lastLocalMutationAt);
      }
      if (state.optimizing) {
        if (structuralChanged) deferredDuringOptimize = true;
        return;
      }
      if (deferredDuringOptimize && prev.optimizing) {
        deferredDuringOptimize = false;
        void pushPortfolioSnapshotSlice(dataUserId, nextSlice, {
          force: true,
          localMutationAt: state.lastLocalMutationAt ?? undefined,
        });
        return;
      }
      if (!structuralChanged) return;
      const intentionalClear = !sliceIsEmpty(prevSlice) && sliceIsEmpty(nextSlice);
      void pushPortfolioSnapshotSlice(dataUserId, nextSlice, {
        force: true,
        allowEmptyHoldings: intentionalClear,
        localMutationAt: state.lastLocalMutationAt ?? undefined,
      });
    });

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("pagehide", flushNow);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      unsub();
    };
  }, [syncReady, dataUserId]);

  // Load cloud settings on every app mount so recommendation filter settings
  // (RSI gating, AI sentiment, etc.) stay in sync across iOS and web.
  // IMPORTANT: Use usePortfolioStore.setState() directly (not setSettings()) so that
  // only the primitive settings fields are written. setSettings() runs derivePortfolioState
  // which updates the stocks array, changing the fingerprint and triggering a Supabase push
  // — creating a circular Supabase-read → Supabase-write loop. Direct setState() sets
  // settings in the persisted store without touching stocks, so no push fires.
  useEffect(() => {
    if (!syncReady || !dataUserId) return;
    const supabase = createClient();
    loadGlobalSettingsForUser(supabase, dataUserId).then((settings) => {
      if (!settings || localSettingsAreDirty()) return;
      const patch = patchFromCloudGlobalSettings(
        {
          etfProfitTarget: usePortfolioStore.getState().etfProfitTarget,
          stockProfitTarget: usePortfolioStore.getState().stockProfitTarget,
          riskAppetite: usePortfolioStore.getState().riskAppetite,
          enableRiskFilter: usePortfolioStore.getState().enableRiskFilter,
          useAISentimentForRecommendations: usePortfolioStore.getState().useAISentimentForRecommendations,
          useRSIGatingForRecommendations: usePortfolioStore.getState().useRSIGatingForRecommendations,
          rsiPeriodForRecommendations: usePortfolioStore.getState().rsiPeriodForRecommendations,
          rsiOversoldThresholdForRecommendations: usePortfolioStore.getState().rsiOversoldThresholdForRecommendations,
          rsiOverboughtThresholdForRecommendations: usePortfolioStore.getState().rsiOverboughtThresholdForRecommendations,
          rsiHysteresisPointsForRecommendations: usePortfolioStore.getState().rsiHysteresisPointsForRecommendations,
          rsiMinRisingDaysForRecommendations: usePortfolioStore.getState().rsiMinRisingDaysForRecommendations,
          sellOnlyLongTermQualified: usePortfolioStore.getState().sellOnlyLongTermQualified,
          useMarketRegimeCashTilt: usePortfolioStore.getState().useMarketRegimeCashTilt,
          marketOutlookCashTargetRiskOn: usePortfolioStore.getState().marketOutlookCashTargetRiskOn,
          marketOutlookCashTargetNeutral: usePortfolioStore.getState().marketOutlookCashTargetNeutral,
          marketOutlookCashTargetElevated: usePortfolioStore.getState().marketOutlookCashTargetElevated,
          marketOutlookCashTargetRiskOff: usePortfolioStore.getState().marketOutlookCashTargetRiskOff,
          marketOutlookCashTargetSevere: usePortfolioStore.getState().marketOutlookCashTargetSevere,
          traderModeEnabled: usePortfolioStore.getState().traderModeEnabled,
          limitWatchlistSize: usePortfolioStore.getState().limitWatchlistSize,
          diversifyShortlistBySector: usePortfolioStore.getState().diversifyShortlistBySector,
          guideEtfShareByRisk: usePortfolioStore.getState().guideEtfShareByRisk,
          etfShareMinPctLow: usePortfolioStore.getState().etfShareMinPctLow,
          etfShareMaxPctLow: usePortfolioStore.getState().etfShareMaxPctLow,
          etfShareMinPctMedium: usePortfolioStore.getState().etfShareMinPctMedium,
          etfShareMaxPctMedium: usePortfolioStore.getState().etfShareMaxPctMedium,
          etfShareMinPctHigh: usePortfolioStore.getState().etfShareMinPctHigh,
          etfShareMaxPctHigh: usePortfolioStore.getState().etfShareMaxPctHigh,
          etfSharePercentUserSet: usePortfolioStore.getState().etfSharePercentUserSet,
          timezone: usePortfolioStore.getState().timezone,
          region: usePortfolioStore.getState().region,
        },
        settings
      );
      if (Object.keys(patch).length === 0 && localStorage.getItem("investorModeDefaultAppliedV1") === "1") return;
      const applyInvestorDefault = localStorage.getItem("investorModeDefaultAppliedV1") !== "1";
      if (applyInvestorDefault) {
        patch.traderModeEnabled = false;
        patch.useAISentimentForRecommendations = false;
        patch.useRSIGatingForRecommendations = false;
      }
      if (Object.keys(patch).length > 0) {
        usePortfolioStore.setState(patch);
        usePortfolioStore.getState().recalcMetrics();
      }
      if (applyInvestorDefault) {
        localStorage.setItem("investorModeDefaultAppliedV1", "1");
        const saved = usePortfolioStore.getState();
        void saveGlobalSettingsForUser(supabase, dataUserId, globalSettingsFromStore(saved));
      }
    });
  }, [syncReady, dataUserId]);

  return null;
}
