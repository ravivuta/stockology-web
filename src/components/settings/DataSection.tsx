"use client";

import { useState } from "react";
import { ChevronRight, Loader2 } from "lucide-react";
import { AppModal } from "@/components/ui/AppModal";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { Button, EmptyState } from "@/components/ui/kit";
import { Notice, SettingRow } from "@/components/settings/parts";
import { writeChartHistoryBaselineResetAt } from "@/lib/chart-history-baseline";
import { parseCloudSnapshotForStore } from "@/lib/cloud-snapshot-hydration";
import { mergeLocalScoreCache } from "@/lib/local-score-cache";
import { deleteAllExternalCashFlows } from "@/lib/external-cash-flows";
import { forgetCsvCashRows } from "@/lib/pending-capital-flows";
import { formatCurrency } from "@/lib/numberFormat";
import { globalSettingsFromStore, saveGlobalSettingsForUser, storePatchFromGlobalSettings } from "@/lib/portfolio-cloud-sync";
import { deleteAllPortfolioSnapshots, deleteOlderPortfolioSnapshots, flushCurrentPortfolioSnapshotNow } from "@/lib/portfolio-snapshot-client";
import { syncStocksPmAuthUser } from "@/lib/stocks-pm-account";
import { createClient } from "@/lib/supabase/client";
import { usePortfolioStore } from "@/store/portfolioStore";

type Snapshot = {
  id: number;
  et_calendar_date: string | null;
  holdings: unknown;
  cash_balance: number;
  total_portfolio_value: number;
  total_cost_basis: number | null;
  total_unrealized_gain: number | null;
};

function formatSnapshotDate(etDate: string | null): string {
  if (!etDate) return "Unknown date";
  const d = new Date(etDate + "T12:00:00-05:00");
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  const fmt = (dt: Date) => dt.toISOString().slice(0, 10);
  if (etDate === fmt(today)) return "Today";
  if (etDate === fmt(yesterday)) return "Yesterday";
  return d.toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" });
}

function snapshotCounts(holdings: unknown): string {
  if (!Array.isArray(holdings)) return "";
  const held = (holdings as Array<{ quantity?: number }>).filter((h) => (h.quantity ?? 0) > 0).length;
  return `${held} positions, ${holdings.length - held} watched, `;
}

const CHART_RESET_POINTS = [
  "Older portfolio snapshots will be deleted. Today’s snapshot stays.",
  "Older snapshots cannot be restored from backup.",
  "Both performance charts on Dashboard will be cleared: vs S&P 500 and Value.",
];

export function DataSection({ userId }: { userId: string | undefined }) {
  const stockCount = usePortfolioStore((s) => s.stocks.length);
  const setSettings = usePortfolioStore((s) => s.setSettings);
  const resetAll = usePortfolioStore((s) => s.resetAll);
  const markAllPendingOptimization = usePortfolioStore((s) => s.markAllPendingOptimization);
  const replaceFromCloudSync = usePortfolioStore((s) => s.replaceFromCloudSync);

  const [restoreOpen, setRestoreOpen] = useState(false);
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [snapshotsLoading, setSnapshotsLoading] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<Snapshot | null>(null);
  const [restoring, setRestoring] = useState(false);

  const [chartOpen, setChartOpen] = useState(false);
  const [chartAcks, setChartAcks] = useState([false, false, false]);
  const [chartBusy, setChartBusy] = useState(false);
  const [chartDone, setChartDone] = useState(false);
  const [chartError, setChartError] = useState<string | null>(null);
  const chartReady = chartAcks.every(Boolean);

  const [optimizeOpen, setOptimizeOpen] = useState(false);
  const [optimizeCount, setOptimizeCount] = useState<number | null>(null);
  const [resetOpen, setResetOpen] = useState(false);

  async function openRestore() {
    setSnapshotsLoading(true);
    setRestoreTarget(null);
    setRestoreOpen(true);
    try {
      const supabase = createClient();
      const { data } = await supabase.auth.getUser();
      const uid = data.user?.id;
      if (!uid) return;
      const resolved = await syncStocksPmAuthUser(supabase, uid);
      if (!resolved) return;
      // The last 30 days hold the latest 7 saved days.
      const since = new Date();
      since.setDate(since.getDate() - 30);
      const { data: rows } = await supabase.rpc("get_portfolio_snapshots", {
        p_user_id: resolved,
        p_start_et_date: since.toISOString().slice(0, 10),
      });
      const all: Snapshot[] = Array.isArray(rows) ? rows : [];
      setSnapshots([...all].sort((a, b) => (b.et_calendar_date ?? "").localeCompare(a.et_calendar_date ?? "")).slice(0, 7));
    } finally {
      setSnapshotsLoading(false);
    }
  }

  async function restore() {
    if (!restoreTarget) return;
    setRestoring(true);
    try {
      const parsed = parseCloudSnapshotForStore({
        holdings: restoreTarget.holdings,
        cash_balance: restoreTarget.cash_balance,
      });
      const { globalSettings, ...holdingsState } = parsed;
      replaceFromCloudSync({
        ...holdingsState,
        stocks: mergeLocalScoreCache(holdingsState.stocks, usePortfolioStore.getState().stocks),
        onboardingComplete:
          parsed.cashBalance > 0 ||
          Object.values(parsed.fixedIncomeByAccount).some((value) => Number(value) > 0.005) ||
          parsed.stocks.length > 0,
      });
      if (globalSettings) {
        setSettings(storePatchFromGlobalSettings(globalSettings));
        if (userId) {
          await saveGlobalSettingsForUser(createClient(), userId, globalSettingsFromStore(usePortfolioStore.getState()));
        }
      }
      // Push restored state as today's snapshot so other devices sync
      await flushCurrentPortfolioSnapshotNow(true);
    } finally {
      setRestoring(false);
      setRestoreOpen(false);
    }
  }

  async function resetChartHistory() {
    if (!chartReady) return;
    setChartBusy(true);
    setChartDone(false);
    setChartError(null);
    try {
      // Delete older snapshots and keep today's snapshot. A cutoff then stops the
      // home chart from redrawing reconstructed days from before this reset.
      const deleted = await deleteOlderPortfolioSnapshots();
      if (deleted.error || !deleted.dataUserId) {
        setChartError(deleted.error?.message ?? "Older portfolio snapshots were not deleted.");
        return;
      }
      // Keep the cutoff even if a later step fails, so reconstructed days stay hidden.
      writeChartHistoryBaselineResetAt(deleted.dataUserId);
      const flushed = await flushCurrentPortfolioSnapshotNow(true, { allowEmptyHoldings: false });
      if (flushed.error) {
        setChartError(flushed.error.message);
        return;
      }
      const flowsDeleted = await deleteAllExternalCashFlows();
      if (flowsDeleted.error) {
        setChartError(flowsDeleted.error.message);
        return;
      }
      try {
        localStorage.removeItem("dash_chart_cloudPts");
        localStorage.removeItem("dash_chart_spySeries");
        localStorage.removeItem("dash_chart_extFlows");
      } catch {
        /* ignore */
      }
      setChartDone(true);
    } finally {
      setChartBusy(false);
      setChartOpen(false);
    }
  }

  async function resetAppData() {
    // Preserve CSV mapping presets/memory so reset only clears portfolio state.
    const preservedKeys = ["stocks-pm-csv-mapping-presets:v1", "stocks-pm-csv-mapping-memory:v1"];
    const preserved = preservedKeys.map((key) => [key, localStorage.getItem(key)] as const);

    forgetCsvCashRows();
    resetAll();

    // Clear dashboard chart localStorage caches so the home chart doesn't render
    // stale pre-reset data (which would cause SPY line to appear outside the new domain).
    try {
      localStorage.removeItem("dash_chart_cloudPts");
      localStorage.removeItem("dash_chart_extFlows");
    } catch {
      /* ignore */
    }
    // Delete snapshot history first so the chart starts fresh, then push the
    // new snapshot as the single starting point. Watchlist will be preserved
    // since resetAll() only clears holdings (quantity > 0), not watchlist (quantity === 0).
    await deleteAllPortfolioSnapshots();
    await flushCurrentPortfolioSnapshotNow(true, { allowEmptyHoldings: true });
    // Clear all cash flow records so subsequent cash edits after reimport don't
    // get counted as external deposits and skew the flow-adjusted SPY comparison chart.
    await deleteAllExternalCashFlows();

    try {
      for (const [key, value] of preserved) if (value != null) localStorage.setItem(key, value);
    } catch {
      // ignore storage failures
    }
    setResetOpen(false);
  }

  return (
    <>
      <SettingRow
        title="CSV files"
        note="Import, export or clear holdings on the Portfolio page."
        control={
          <Button small href="/portfolio?import=1">
            Open Portfolio
          </Button>
        }
      />
      <SettingRow
        title="Restore from backup"
        note="Go back to one of the last 7 saved days."
        control={
          <Button small onClick={() => void openRestore()}>
            Choose a day
          </Button>
        }
      />
      <SettingRow
        title="Re-optimize on next refresh"
        note="Finds new trading settings for every tracked stock. Cash and holdings stay as they are."
        details={<p>Marks every tracked stock for optimization. The next refresh works out its moving average length (SMA) and factor again.</p>}
        control={
          <Button small disabled={stockCount === 0} onClick={() => setOptimizeOpen(true)}>
            Re-optimize
          </Button>
        }
      >
        {optimizeCount != null ? (
          <Notice tone="good" onDismiss={() => setOptimizeCount(null)}>
            Marked for optimization. {optimizeCount} stocks will be optimized on the next refresh.
          </Notice>
        ) : null}
      </SettingRow>
      <SettingRow
        title="Reset chart history"
        note="Starts the performance charts from today. Holdings and watchlist stay."
        details={
          <p>
            Deletes older portfolio snapshots and keeps today’s. Older snapshots cannot be restored from backup afterwards, and both performance charts on
            Dashboard are cleared.
          </p>
        }
        control={
          <Button
            small
            disabled={chartBusy}
            onClick={() => {
              setChartAcks([false, false, false]);
              setChartOpen(true);
            }}
          >
            {chartBusy ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> : null}
            {chartBusy ? "Resetting…" : "Reset charts"}
          </Button>
        }
      >
        {chartDone ? (
          <Notice tone="good" onDismiss={() => setChartDone(false)}>
            Chart history reset. Older portfolio snapshots were deleted and today’s stayed. The chart now starts from today, and earlier days stay hidden.
          </Notice>
        ) : null}
        {chartError ? (
          <Notice tone="error" onDismiss={() => setChartError(null)}>
            Chart history was not reset: {chartError}
          </Notice>
        ) : null}
      </SettingRow>
      <SettingRow
        title="Reset app data"
        note="Permanently deletes holdings, cash, trades and history. Your watchlist and settings stay."
        control={
          <Button small look="danger" onClick={() => setResetOpen(true)}>
            Reset data
          </Button>
        }
      />

      <AppModal
        open={restoreOpen}
        onClose={() => {
          if (!restoring) setRestoreOpen(false);
        }}
        title={restoreTarget ? "Restore this day?" : "Restore from backup"}
        stagger={false}
      >
        {restoreTarget ? (
          <div className="px-6 py-5">
            <p className="text-[15px] text-subtle">
              This will replace your current portfolio with the {formatSnapshotDate(restoreTarget.et_calendar_date)} snapshot. Your current state will be
              overwritten.
            </p>
            <div className="mt-6 flex flex-wrap justify-end gap-2">
              <Button disabled={restoring} onClick={() => setRestoreTarget(null)}>
                Back
              </Button>
              <Button look="danger" disabled={restoring} onClick={() => void restore()}>
                {restoring ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> : null}
                {restoring ? "Restoring…" : "Restore"}
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div className="overflow-y-auto px-6 py-3">
              {snapshotsLoading ? (
                <p role="status" className="flex items-center gap-2 py-10 text-[15px] text-subtle">
                  <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
                  Loading saved days…
                </p>
              ) : snapshots.length === 0 ? (
                <EmptyState title="No saved days yet">Snapshots are saved automatically when your portfolio changes.</EmptyState>
              ) : (
                <ul className="divide-y divide-border">
                  {snapshots.map((s, i) => (
                    <li key={s.id ?? s.et_calendar_date ?? i} className="rise" style={{ "--i": i } as React.CSSProperties}>
                      <button
                        type="button"
                        onClick={() => setRestoreTarget(s)}
                        className="no-press -mx-3 flex min-h-16 w-[calc(100%+1.5rem)] items-center gap-4 rounded-[10px] px-3 py-3 text-left hover:bg-muted"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block text-[15px]">{formatSnapshotDate(s.et_calendar_date)}</span>
                          <span className="block text-sm text-subtle">
                            {snapshotCounts(s.holdings)}
                            {formatCurrency(s.cash_balance)} cash
                          </span>
                        </span>
                        <span className="text-[15px]">{formatCurrency(s.total_portfolio_value)}</span>
                        <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-subtle" strokeWidth={1.75} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <p className="border-t border-border px-6 py-4 text-sm text-subtle">
              Restoring replaces your current portfolio with the chosen day and saves it as today’s version.
            </p>
          </>
        )}
      </AppModal>

      <ConfirmModal
        open={chartOpen}
        onClose={() => setChartOpen(false)}
        onConfirm={() => void resetChartHistory()}
        title="Clear chart history?"
        description={
          <div className="space-y-1">
            <p className="pb-2">Confirm each point before deleting. Holdings, watchlist and trade history are not changed.</p>
            {CHART_RESET_POINTS.map((point, i) => (
              <label key={point} className="flex cursor-pointer items-start gap-3 py-2 text-foreground">
                <input
                  type="checkbox"
                  className="mt-0.5 h-5 w-5 shrink-0 accent-primary"
                  checked={chartAcks[i]}
                  onChange={(e) => setChartAcks(chartAcks.map((ack, j) => (j === i ? e.target.checked : ack)))}
                />
                <span>{point}</span>
              </label>
            ))}
          </div>
        }
        confirmLabel="Clear history"
        variant="danger"
        confirmDisabled={!chartReady}
      />
      <ConfirmModal
        open={optimizeOpen}
        onClose={() => setOptimizeOpen(false)}
        onConfirm={() => setOptimizeCount(markAllPendingOptimization())}
        title="Re-optimize on next refresh?"
        description="All tracked stocks will be marked so the next refresh runs auto-optimization. Cash, holdings, and current SMA/factor values are not changed."
        confirmLabel="Mark for optimization"
      />
      <ConfirmModal
        open={resetOpen}
        onClose={() => setResetOpen(false)}
        onConfirm={() => void resetAppData()}
        title="Reset all app data?"
        description="This permanently deletes your holdings, cash, trade history, portfolio metrics and saved snapshots. Watched stocks, settings and CSV column mappings stay. This cannot be undone."
        confirmLabel="Reset everything"
        variant="danger"
      />
    </>
  );
}
