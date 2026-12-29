"use client";

import { useEffect, useRef } from "react";
import { createClient, hasSupabaseConfig } from "@/lib/supabase/client";
import { isIosAlignedAutoRefreshWindowOpen } from "@/lib/market-hours";
import { hasFreshRecommendationHistory } from "@/lib/recommendation-history-cache";
import { runRefreshPipeline } from "@/lib/refresh";
import { fetchHistoricalPricePoints } from "@/lib/supabase-stock-history";
import { supplementalFetchEtDay } from "@/lib/ticker-direct-hydration";
import { subscribeHistoricalPriceUpdates } from "@/lib/historical-price-cache";
import { usePortfolioStore, type StockHolding } from "@/store/portfolioStore";

const INITIAL_REFRESH_DELAY_MS = 800;
const AUTO_REFRESH_INTERVAL_MS = 60 * 60 * 1000;
const AUTO_REFRESH_CHECK_MS = 60 * 1000;
const FOCUS_REFRESH_MIN_STALE_MS = 3 * 60 * 1000;
const AUTO_OPTIMIZE_COOLDOWN_MS = 30 * 60 * 1000;
/** Delays for the bounded retries after an incomplete or failed hydration. */
const HYDRATION_RETRY_DELAYS_MS = [20 * 1000, 90 * 1000];
/** Holdings + watchlist prefetch: ~1 trading year, enough for SMA(200). */
const HISTORY_DAYS = 260;
const HISTORY_FETCH_BATCH = 6;

type RefreshReason = "init" | "visible" | "interval" | "retry";

// Module-level so remounting the app shell does not hand out a fresh retry budget.
const hydration = {
  inFlight: false,
  initialized: false,
  lastAttemptAt: 0,
  lastAttemptFailed: false,
  retriesUsed: 0,
  retryDueAt: 0,
  attemptedSymbols: new Set<string>(),
  lastHistoryAt: 0,
};

function isRefreshableSymbol(symbol: string): boolean {
  return /^[A-Z0-9.^-]{1,10}$/.test(symbol.trim().toUpperCase());
}

function normalizeSymbol(symbol: string): string {
  return symbol.trim().toUpperCase();
}

function refreshableSymbolKey(stocks: StockHolding[]): string {
  return [...new Set(stocks.map((stock) => normalizeSymbol(stock.symbol)).filter(isRefreshableSymbol))]
    .sort()
    .join(",");
}

function currentSymbols(): string[] {
  return [...new Set(usePortfolioStore.getState().stocks.map((stock) => normalizeSymbol(stock.symbol)).filter(isRefreshableSymbol))].sort();
}

function incompleteSymbols(): string[] {
  const todayEt = supplementalFetchEtDay();
  const symbols = new Set<string>();
  for (const stock of usePortfolioStore.getState().stocks) {
    const symbol = normalizeSymbol(stock.symbol);
    if (!isRefreshableSymbol(symbol)) continue;
    const price = stock.lastPrice ?? Number.NaN;
    if (!Number.isFinite(price) || price <= 0 || stock.supplementalDataFetchedOn !== todayEt) symbols.add(symbol);
  }
  return [...symbols];
}

function hasUnattemptedIncompleteSymbol(): boolean {
  return incompleteSymbols().some((symbol) => !hydration.attemptedSymbols.has(symbol));
}

/** Time since the newest successful refresh or local attempt. */
function refreshAgeMs(): number {
  const stored = Date.parse(usePortfolioStore.getState().lastRefreshAt ?? "");
  const latest = Math.max(Number.isFinite(stored) ? stored : 0, hydration.lastAttemptAt);
  return latest > 0 ? Math.max(0, Date.now() - latest) : Number.POSITIVE_INFINITY;
}

function isHidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

export function useHydrateTickerFundamentals(options?: { enabled?: boolean }) {
  const enabled = options?.enabled ?? true;
  const symbolsKey = usePortfolioStore((s) => refreshableSymbolKey(s.stocks));
  const resetStamp = usePortfolioStore((s) => (s.lastRefreshAt ? "" : s.lastLocalMutationAt ?? ""));
  const hasSymbols = symbolsKey.length > 0;

  const historyInFlightRef = useRef(false);
  const lastAutoOptimizeAtRef = useRef(0);
  const controlsRef = useRef<{ hydrateNewSymbols: () => void; afterReset: () => void } | null>(null);

  useEffect(() => {
    if (!enabled || !hasSupabaseConfig() || !hasSymbols) return;

    let disposed = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    function shouldRun(reason: RefreshReason): boolean {
      const ageMs = refreshAgeMs();
      switch (reason) {
        case "init":
          return ageMs >= AUTO_REFRESH_INTERVAL_MS || hasUnattemptedIncompleteSymbol();
        case "visible":
          return ageMs >= FOCUS_REFRESH_MIN_STALE_MS || hasUnattemptedIncompleteSymbol();
        case "interval":
          return ageMs >= AUTO_REFRESH_INTERVAL_MS && isIosAlignedAutoRefreshWindowOpen();
        case "retry":
          return hydration.retryDueAt > 0;
      }
    }

    function shouldOptimize(reason: RefreshReason): boolean {
      const hasPending = usePortfolioStore.getState().stocks.some((stock) => isRefreshableSymbol(stock.symbol) && stock.pendingOptimization);
      if (!hasPending) return false;
      if (reason === "init" || reason === "visible") return true;
      return Date.now() - lastAutoOptimizeAtRef.current >= AUTO_OPTIMIZE_COOLDOWN_MS;
    }

    function armRetryTimer() {
      clearTimeout(retryTimer);
      if (disposed || hydration.retryDueAt <= 0) return;
      retryTimer = setTimeout(() => {
        void refresh("retry");
      }, Math.max(0, hydration.retryDueAt - Date.now()));
    }

    function scheduleRetryIfNeeded() {
      const needsRetry = hydration.lastAttemptFailed || incompleteSymbols().length > 0;
      const delay = HYDRATION_RETRY_DELAYS_MS[hydration.retriesUsed];
      if (!needsRetry || delay === undefined) {
        hydration.retryDueAt = 0;
        return;
      }
      hydration.retryDueAt = Date.now() + delay;
      armRetryTimer();
    }

    async function refresh(reason: RefreshReason, force = false) {
      if (disposed || hydration.inFlight || isHidden()) return;
      const symbols = currentSymbols();
      if (symbols.length === 0) return;
      if (!force && !shouldRun(reason)) return;

      if (reason === "retry") {
        hydration.retriesUsed += 1;
      } else if (force || hydration.lastAttemptAt === 0 || hasUnattemptedIncompleteSymbol()) {
        hydration.retriesUsed = 0;
      } else {
        // Routine refreshes do not restart the hydration retry sequence.
        hydration.retriesUsed = HYDRATION_RETRY_DELAYS_MS.length;
      }
      hydration.retryDueAt = 0;
      clearTimeout(retryTimer);

      hydration.inFlight = true;
      hydration.lastAttemptAt = Date.now();
      hydration.lastAttemptFailed = true;
      symbols.forEach((symbol) => hydration.attemptedSymbols.add(symbol));
      const optimizePending = shouldOptimize(reason);
      const todayEt = supplementalFetchEtDay();
      const supplementalSymbols = usePortfolioStore.getState().stocks
        .filter((stock) => isRefreshableSymbol(stock.symbol) && stock.supplementalDataFetchedOn !== todayEt)
        .map((stock) => normalizeSymbol(stock.symbol));
      try {
        const result = await runRefreshPipeline(symbols, {
          optimizePending,
          // Always include snapshot so cross-device optimization changes (e.g. SMA 200 set on iOS)
          // are picked up during periodic web refreshes without requiring a full reload.
          includeSnapshot: true,
          supplementalSymbols,
        });
        hydration.lastAttemptFailed = !result.ok;
        if (result.ok && optimizePending) {
          lastAutoOptimizeAtRef.current = Date.now();
        }
      } catch (error) {
        console.warn("[hydration refresh]", error);
      } finally {
        hydration.inFlight = false;
        hydration.lastAttemptAt = Date.now();
        // Symbols that arrived with the snapshot during this run count as attempted,
        // so churn in the symbol list cannot chain immediate refreshes.
        const arrivedSymbols = currentSymbols().filter((symbol) => !hydration.attemptedSymbols.has(symbol));
        arrivedSymbols.forEach((symbol) => hydration.attemptedSymbols.add(symbol));
        if (arrivedSymbols.length > 0 && hydration.retriesUsed >= HYDRATION_RETRY_DELAYS_MS.length && reason !== "retry") {
          hydration.retriesUsed = HYDRATION_RETRY_DELAYS_MS.length - 1;
        }
        scheduleRetryIfNeeded();
      }
    }

    async function hydrateHistory() {
      if (disposed || historyInFlightRef.current || isHidden()) return;
      hydration.lastHistoryAt = Date.now();

      const missingSymbols = currentSymbols().filter((symbol) => !hasFreshRecommendationHistory(symbol, HISTORY_DAYS));
      if (missingSymbols.length === 0) return;

      historyInFlightRef.current = true;
      try {
        const supabase = createClient();
        let appliedAny = false;
        for (let index = 0; index < missingSymbols.length; index += HISTORY_FETCH_BATCH) {
          if (disposed) break;
          const batch = missingSymbols.slice(index, index + HISTORY_FETCH_BATCH);
          const results = await Promise.all(
            batch.map(async (symbol) => {
              const { points, error } = await fetchHistoricalPricePoints(supabase, symbol, HISTORY_DAYS);
              return { symbol, points, error };
            })
          );
          for (const result of results) {
            if (result.error || result.points.length === 0) continue;
            appliedAny = true;
          }
        }
        if (appliedAny) {
          usePortfolioStore.getState().recalcMetrics();
        }
      } finally {
        historyInFlightRef.current = false;
      }
    }

    controlsRef.current = {
      hydrateNewSymbols: () => {
        if (!hydration.initialized || hydration.inFlight || isHidden()) return;
        const added = currentSymbols().filter((symbol) => !hydration.attemptedSymbols.has(symbol));
        if (added.length === 0) return;
        if (hasUnattemptedIncompleteSymbol()) void refresh("init");
        else added.forEach((symbol) => hydration.attemptedSymbols.add(symbol));
        void hydrateHistory();
      },
      afterReset: () => {
        if (hydration.initialized) void refresh("init", true);
      },
    };

    const timer = window.setTimeout(() => {
      hydration.initialized = true;
      void refresh("init");
      void hydrateHistory();
      if (!hydration.inFlight && !isHidden()) {
        currentSymbols().forEach((symbol) => hydration.attemptedSymbols.add(symbol));
        armRetryTimer();
      }
    }, INITIAL_REFRESH_DELAY_MS);

    const interval = window.setInterval(() => {
      if (isHidden()) return;
      if (hydration.retryDueAt > 0 && Date.now() >= hydration.retryDueAt) void refresh("retry");
      else void refresh("interval");
      if (Date.now() - hydration.lastHistoryAt >= AUTO_REFRESH_INTERVAL_MS) void hydrateHistory();
    }, AUTO_REFRESH_CHECK_MS);

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        if (hydration.retryDueAt > 0 && !shouldRun("visible")) armRetryTimer();
        else void refresh("visible");
        void hydrateHistory();
      }
    };

    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      disposed = true;
      controlsRef.current = null;
      clearTimeout(timer);
      clearTimeout(retryTimer);
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [enabled, hasSymbols]);

  useEffect(() => {
    if (!enabled || !hasSupabaseConfig() || !symbolsKey) return;

    const timer = window.setTimeout(() => controlsRef.current?.hydrateNewSymbols(), INITIAL_REFRESH_DELAY_MS);

    let historyUpdateTimer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribeHistory = symbolsKey.split(",").map((symbol) => subscribeHistoricalPriceUpdates(symbol, () => {
      clearTimeout(historyUpdateTimer);
      historyUpdateTimer = setTimeout(() => usePortfolioStore.getState().recalcMetrics(), 100);
    }));

    return () => {
      clearTimeout(timer);
      clearTimeout(historyUpdateTimer);
      unsubscribeHistory.forEach((unsubscribe) => unsubscribe());
    };
  }, [enabled, symbolsKey]);

  const previousResetStampRef = useRef(resetStamp);
  useEffect(() => {
    if (previousResetStampRef.current === resetStamp) return;
    previousResetStampRef.current = resetStamp;
    if (resetStamp) controlsRef.current?.afterReset();
  }, [resetStamp]);
}
