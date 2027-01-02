"use client";

import { useEffect, useRef } from "react";
import { createClient, hasSupabaseConfig } from "@/lib/supabase/client";
import { isIosAlignedAutoRefreshWindowOpen } from "@/lib/market-hours";
import { hasFreshRecommendationHistory } from "@/lib/recommendation-history-cache";
import { runLivePriceRefresh, runRefreshPipeline } from "@/lib/refresh";
import { flushCurrentPortfolioSnapshotNow } from "@/lib/portfolio-snapshot-client";
import { fetchHistoricalPricePoints } from "@/lib/supabase-stock-history";
import { scoreNeedsFundamentals } from "@/lib/local-score-cache";
import { nextSupplementalRetryAt, supplementalDue } from "@/lib/ticker-day-pull";
import { subscribeHistoricalPriceUpdates } from "@/lib/historical-price-cache";
import { isTabHidden, whenTabVisible } from "@/lib/tab-visibility";
import { usePortfolioStore, type StockHolding } from "@/store/portfolioStore";

const INITIAL_REFRESH_DELAY_MS = 800;
const AUTO_REFRESH_INTERVAL_MS = 60 * 60 * 1000;
const AUTO_REFRESH_CHECK_MS = 60 * 1000;
const FOCUS_REFRESH_MIN_STALE_MS = 3 * 60 * 1000;
const OPTIMIZE_DELAY_MS = 3 * 1000;
/** Delays for the bounded retries after an incomplete or failed hydration. */
const HYDRATION_RETRY_DELAYS_MS = [20 * 1000, 90 * 1000];
/** Holdings + watchlist prefetch: ~1 trading year, enough for SMA(200). */
const HISTORY_DAYS = 260;
const HISTORY_FETCH_BATCH = 6;

type RefreshReason = "full" | "visible" | "interval" | "retry";
type RefreshMode = "full" | "prices";

// Module-level so remounting the app shell does not repeat the opening load or reset retries.
const hydration = {
  inFlight: false,
  opened: false,
  fullPending: false,
  lastAttemptAt: 0,
  retriesUsed: 0,
  retryDueAt: 0,
  retryMode: "full" as RefreshMode,
  knownSymbols: new Set<string>(),
  optimizeAttempted: new Set<string>(),
  mode: "full" as RefreshMode,
  optimizing: false,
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

function lacksPrice(stock: StockHolding): boolean {
  const price = stock.lastPrice ?? Number.NaN;
  return !Number.isFinite(price) || price <= 0;
}

function hasMissingData(mode: RefreshMode): boolean {
  return usePortfolioStore.getState().stocks.some((stock) =>
    isRefreshableSymbol(stock.symbol) && (lacksPrice(stock) || (mode === "full" && (supplementalDue(stock.symbol, stock.supplementalDataFetchedOn) || scoreNeedsFundamentals(stock))))
  );
}

/** Time since the newest successful refresh or local attempt. */
function refreshAgeMs(): number {
  const stored = Date.parse(usePortfolioStore.getState().lastRefreshAt ?? "");
  const latest = Math.max(Number.isFinite(stored) ? stored : 0, hydration.lastAttemptAt);
  return latest > 0 ? Math.max(0, Date.now() - latest) : Number.POSITIVE_INFINITY;
}

function pendingOptimizationKey(stocks: StockHolding[]): string {
  return stocks.filter((stock) => stock.pendingOptimization).map((stock) => normalizeSymbol(stock.symbol)).sort().join(",");
}

export function useHydrateTickerFundamentals(options?: { enabled?: boolean }) {
  const enabled = options?.enabled ?? true;
  const symbolsKey = usePortfolioStore((s) => refreshableSymbolKey(s.stocks));
  const pendingKey = usePortfolioStore((s) => pendingOptimizationKey(s.stocks));
  const resetStamp = usePortfolioStore((s) => (s.lastRefreshAt ? "" : s.lastLocalMutationAt ?? ""));
  const hasSymbols = symbolsKey.length > 0;

  const historyInFlightRef = useRef(false);
  const requestFullRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!enabled || !hasSupabaseConfig() || !hasSymbols) return;

    let disposed = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    function armRetryTimer() {
      clearTimeout(retryTimer);
      if (disposed || hydration.retryDueAt <= 0) return;
      retryTimer = setTimeout(() => {
        void refresh("retry");
      }, Math.max(0, hydration.retryDueAt - Date.now()));
    }

    async function hydrateHistory() {
      if (disposed || historyInFlightRef.current || isTabHidden()) return;
      const missingSymbols = currentSymbols().filter((symbol) => !hasFreshRecommendationHistory(symbol, HISTORY_DAYS));
      if (missingSymbols.length === 0) return;

      historyInFlightRef.current = true;
      try {
        const supabase = createClient();
        let appliedAny = false;
        for (let index = 0; index < missingSymbols.length; index += HISTORY_FETCH_BATCH) {
          if (disposed || isTabHidden()) break;
          const batch = missingSymbols.slice(index, index + HISTORY_FETCH_BATCH);
          const results = await Promise.all(
            batch.map((symbol) => fetchHistoricalPricePoints(supabase, symbol, HISTORY_DAYS))
          );
          if (results.some((result) => !result.error && result.points.length > 0)) appliedAny = true;
        }
        if (appliedAny) {
          usePortfolioStore.getState().recalcMetrics();
        }
      } finally {
        historyInFlightRef.current = false;
      }
    }

    async function refresh(reason: RefreshReason) {
      if (reason === "full") hydration.fullPending = true;
      if (disposed || hydration.inFlight || isTabHidden()) return;
      const symbols = currentSymbols();
      if (symbols.length === 0) return;

      if (!hydration.opened) {
        hydration.opened = true;
        if (refreshAgeMs() >= AUTO_REFRESH_INTERVAL_MS || hasMissingData("full")) {
          hydration.fullPending = true;
        } else if (!hydration.fullPending) {
          symbols.forEach((symbol) => hydration.knownSymbols.add(symbol));
          void hydrateHistory();
          return;
        }
      }

      let mode: RefreshMode;
      if (hydration.fullPending) {
        reason = "full";
        mode = "full";
      } else if (reason === "retry") {
        if (hydration.retryDueAt <= 0) return;
        mode = hydration.retryMode;
      } else if (reason === "interval") {
        if (refreshAgeMs() < AUTO_REFRESH_INTERVAL_MS || !isIosAlignedAutoRefreshWindowOpen()) return;
        mode = "prices";
      } else {
        if (refreshAgeMs() < FOCUS_REFRESH_MIN_STALE_MS) return;
        mode = "prices";
      }

      hydration.opened = true;
      hydration.fullPending = false;
      hydration.retriesUsed = reason === "retry" ? hydration.retriesUsed + 1 : 0;
      hydration.retryDueAt = 0;
      clearTimeout(retryTimer);

      if (reason === "full") void hydrateHistory();

      hydration.inFlight = true;
      hydration.mode = mode;
      hydration.lastAttemptAt = Date.now();
      symbols.forEach((symbol) => hydration.knownSymbols.add(symbol));
      let ok = false;
      try {
        if (mode === "full") {
          const store = usePortfolioStore.getState();
          const hasPending = store.stocks.some((stock) => isRefreshableSymbol(stock.symbol) && stock.pendingOptimization);
          const result = await runRefreshPipeline(symbols, {
            optimizePending: hasPending,
            // Include snapshot so cross-device optimization changes (e.g. SMA 200 set on iOS) are picked up.
            includeSnapshot: true,
            supplementalSymbols: store.stocks
              .filter((stock) => isRefreshableSymbol(stock.symbol) && (supplementalDue(stock.symbol, stock.supplementalDataFetchedOn) || scoreNeedsFundamentals(stock)))
              .map((stock) => normalizeSymbol(stock.symbol)),
          });
          ok = result.ok;
        } else {
          ok = (await runLivePriceRefresh(symbols)).ok;
        }
      } catch (error) {
        console.warn("[hydration refresh]", error);
      } finally {
        hydration.inFlight = false;
        hydration.lastAttemptAt = Date.now();
        const arrived = currentSymbols().filter((symbol) => !hydration.knownSymbols.has(symbol));
        if (mode === "full") {
          // Symbols that arrived during this load are covered by a bounded retry, never an immediate rerun.
          arrived.forEach((symbol) => hydration.knownSymbols.add(symbol));
          const delay = HYDRATION_RETRY_DELAYS_MS[hydration.retriesUsed];
          if (delay !== undefined && (!ok || arrived.length > 0 || hasMissingData("full"))) {
            hydration.retryMode = "full";
            hydration.retryDueAt = Date.now() + delay;
          } else if (arrived.length > 0) {
            hydration.fullPending = true;
          } else {
            const retryAt = nextSupplementalRetryAt(currentSymbols());
            if (retryAt != null) {
              hydration.retryMode = "full";
              hydration.retryDueAt = retryAt;
            }
          }
        } else if (arrived.length > 0) {
          // A holding added while prices were loading still gets its full load.
          hydration.fullPending = true;
        } else if (!ok && HYDRATION_RETRY_DELAYS_MS[hydration.retriesUsed] !== undefined) {
          hydration.retryMode = "prices";
          hydration.retryDueAt = Date.now() + HYDRATION_RETRY_DELAYS_MS[hydration.retriesUsed]!;
        } else {
          const retryAt = nextSupplementalRetryAt(currentSymbols());
          if (retryAt != null) {
            hydration.retryMode = "full";
            hydration.retryDueAt = retryAt;
          }
        }
        if (!disposed) {
          if (hydration.fullPending) void refresh("full");
          else armRetryTimer();
        }
      }
    }

    requestFullRef.current = () => {
      // Symbols that arrive during a full load are picked up by its bounded retry.
      if (hydration.inFlight && hydration.mode === "full") return;
      void refresh("full");
    };

    const timer = window.setTimeout(() => {
      if (!hydration.opened) void refresh("visible");
      else if (hydration.fullPending) void refresh("full");
      else armRetryTimer();
    }, INITIAL_REFRESH_DELAY_MS);

    const interval = window.setInterval(() => {
      if (isTabHidden()) return;
      if (hydration.retryDueAt > 0 && Date.now() >= hydration.retryDueAt) void refresh("retry");
      else void refresh("interval");
    }, AUTO_REFRESH_CHECK_MS);

    const onVisibilityChange = () => {
      if (isTabHidden()) return;
      if (!hydration.opened) void refresh("visible");
      else if (hydration.fullPending) void refresh("full");
      else if (hydration.retryDueAt > 0 && refreshAgeMs() < FOCUS_REFRESH_MIN_STALE_MS) armRetryTimer();
      else void refresh("visible");
    };

    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      disposed = true;
      requestFullRef.current = null;
      clearTimeout(timer);
      clearTimeout(retryTimer);
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [enabled, hasSymbols]);

  useEffect(() => {
    if (!enabled || !hasSupabaseConfig() || !symbolsKey) return;

    const symbols = symbolsKey.split(",");
    const timer = window.setTimeout(() => {
      if (!hydration.opened) return;
      if (symbols.some((symbol) => !hydration.knownSymbols.has(symbol))) requestFullRef.current?.();
    }, INITIAL_REFRESH_DELAY_MS);

    let historyUpdateTimer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribeHistory = symbols.map((symbol) => subscribeHistoricalPriceUpdates(symbol, () => {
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
    if (!resetStamp || !hydration.opened) return;
    hydration.fullPending = true;
    requestFullRef.current?.();
  }, [resetStamp]);

  // Optimization requested by a trade, import, or Settings runs once when a stock is newly marked pending.
  useEffect(() => {
    if (!enabled || !hasSupabaseConfig()) return;
    const pending = new Set(pendingKey ? pendingKey.split(",") : []);
    for (const symbol of hydration.optimizeAttempted) {
      if (!pending.has(symbol)) hydration.optimizeAttempted.delete(symbol);
    }
    if (![...pending].some((symbol) => !hydration.optimizeAttempted.has(symbol))) return;

    let cancelVisible = () => {};
    let timer: ReturnType<typeof setTimeout>;
    const run = () => {
      if (hydration.inFlight || hydration.optimizing || usePortfolioStore.getState().optimizing || !hydration.opened) {
        timer = setTimeout(() => { cancelVisible = whenTabVisible(run); }, OPTIMIZE_DELAY_MS);
        return;
      }
      const store = usePortfolioStore.getState();
      const current = store.stocks.filter((stock) => stock.pendingOptimization).map((stock) => normalizeSymbol(stock.symbol));
      if (!current.some((symbol) => !hydration.optimizeAttempted.has(symbol))) return;
      current.forEach((symbol) => hydration.optimizeAttempted.add(symbol));
      hydration.optimizing = true;
      void store.optimizePendingStocks()
        .then(async (count) => {
          if (count > 0) await flushCurrentPortfolioSnapshotNow(true);
        })
        .finally(() => {
          hydration.optimizing = false;
        });
    };
    timer = setTimeout(() => { cancelVisible = whenTabVisible(run); }, OPTIMIZE_DELAY_MS);
    return () => {
      clearTimeout(timer);
      cancelVisible();
    };
  }, [enabled, pendingKey]);
}
