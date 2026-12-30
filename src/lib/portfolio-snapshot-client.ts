"use client";

import { ACTIVE_DATA_USER_KEY } from "@/lib/clear-portfolio-client-state";
import { resolveStocksPmDataUserId } from "@/lib/resolve-stocks-pm-data-user-id";
import { createClient, hasSupabaseConfig } from "@/lib/supabase/client";
import {
  portfolioSyncFingerprint,
  upsertPortfolioSnapshotForCloudUser,
  patchPortfolioSnapshotCashForCloudUser,
  patchPortfolioSnapshotHoldingsForCloudUser,
  globalSettingsFromStore,
  type PortfolioSlice,
} from "@/lib/portfolio-cloud-sync";
import { usePortfolioStore } from "@/store/portfolioStore";
import { writeQueuedCapitalFlow } from "@/lib/external-cash-flows";
import {
  CAPITAL_FLOWS_SAVED_EVENT,
  clearPendingCapitalFlows,
  dropPendingCapitalFlow,
  pendingCapitalFlows,
} from "@/lib/pending-capital-flows";

async function resolveActiveDataUserId(): Promise<string | null> {
  if (typeof window === "undefined" || !hasSupabaseConfig()) return null;

  try {
    const fromSession = sessionStorage.getItem(ACTIVE_DATA_USER_KEY);
    if (fromSession) return fromSession;
  } catch {
    // Fall through to auth when sessionStorage is unavailable.
  }

  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const uid = user?.id;
  if (!uid) return null;
  return resolveStocksPmDataUserId(supabase, uid);
}

const lastPushedFingerprintByUser = new Map<string, string>();
const pendingLocalMutationAtByUser = new Map<string, string>();
const DURABLE_PENDING_KEY = "stocks-pm-pending-portfolio-snapshots:v1";
const SAVED_LOCAL_MUTATION_KEY = "stocks-pm-saved-local-mutation:v1";
const APPLIED_CLOUD_SNAPSHOT_KEY = "stocks-pm-applied-cloud-snapshot:v1";
const durableRetryTimersByUser = new Map<string, number>();
let accountDeletionBlocksSnapshotPush = false;

type SnapshotPushOptions = {
  force?: boolean;
  allowEmptyHoldings?: boolean;
  /** Client `lastLocalMutationAt` captured with this slice. */
  localMutationAt?: string;
  supabase?: ReturnType<typeof createClient>;
  /** Ids of capital flows whose edits are in this slice. */
  flowIds?: string[];
};

async function flushCapitalFlows(dataUserId: string, options?: SnapshotPushOptions): Promise<void> {
  const ids = new Set(options?.flowIds ?? []);
  const flows = pendingCapitalFlows(dataUserId).filter((flow) => ids.has(flow.id));
  if (flows.length === 0 || accountDeletionBlocksSnapshotPush) return;
  const supabase = options?.supabase ?? createClient();
  let wrote = false;
  for (const flow of flows) {
    if (!(await writeQueuedCapitalFlow(supabase, dataUserId, flow))) break;
    dropPendingCapitalFlow(dataUserId, flow.id);
    wrote = true;
  }
  if (wrote && typeof window !== "undefined") window.dispatchEvent(new Event(CAPITAL_FLOWS_SAVED_EVENT));
}

type SnapshotPushResult = { error: Error | null; skipped: boolean; fingerprint: string };

type QueuedSnapshotPush = {
  slice: PortfolioSlice;
  options?: SnapshotPushOptions;
  resolvers: Array<(result: SnapshotPushResult) => void>;
};

type SnapshotPushQueueState = {
  running: boolean;
  pending: QueuedSnapshotPush | null;
};

const snapshotPushQueueByUser = new Map<string, SnapshotPushQueueState>();

/** Stop snapshot writes while an account delete removes the cloud user. */
export function setAccountDeletionBlocksSnapshotPush(blocked: boolean) {
  accountDeletionBlocksSnapshotPush = blocked;
  if (!blocked) return;
  clearPendingCapitalFlows();
  snapshotPushQueueByUser.clear();
  pendingLocalMutationAtByUser.clear();
  for (const timer of durableRetryTimersByUser.values()) {
    window.clearTimeout(timer);
  }
  durableRetryTimersByUser.clear();
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(DURABLE_PENDING_KEY);
    window.localStorage.removeItem(SAVED_LOCAL_MUTATION_KEY);
  } catch {
    /* ignore quota / private mode */
  }
}

function portfolioSliceFromStore(state: ReturnType<typeof usePortfolioStore.getState>): PortfolioSlice {
  return {
    cashBalance: state.cashBalance,
    fixedIncomeByAccount: state.fixedIncomeByAccount,
    stocks: state.stocks,
    lotsBySymbol: state.lotsBySymbol,
    globalSettings: globalSettingsFromStore(state),
  };
}

function validateSnapshotSlice(
  slice: PortfolioSlice,
  options?: { allowEmptyHoldings?: boolean }
): { error: Error | null; skipped: boolean } {
  const hasMeaningfulCash = Number.isFinite(slice.cashBalance) && Math.abs(slice.cashBalance) >= 0.005;
  if (slice.stocks.length === 0 && !options?.allowEmptyHoldings && !hasMeaningfulCash) {
    return { error: null, skipped: true };
  }

  return { error: null, skipped: false };
}

type DurablePendingSnapshot = {
  slice: PortfolioSlice;
  allowEmptyHoldings: boolean;
  localMutationAt?: string;
  fingerprint: string;
  updatedAt: string;
  retryCount: number;
  notified?: boolean;
};

function readDurablePendingSnapshots(): Record<string, DurablePendingSnapshot> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(DURABLE_PENDING_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, DurablePendingSnapshot>)
      : {};
  } catch {
    return {};
  }
}

function writeDurablePendingSnapshots(pending: Record<string, DurablePendingSnapshot>): void {
  if (typeof window === "undefined") return;
  try {
    const keys = Object.keys(pending);
    if (keys.length === 0) {
      window.localStorage.removeItem(DURABLE_PENDING_KEY);
      return;
    }
    window.localStorage.setItem(DURABLE_PENDING_KEY, JSON.stringify(pending));
  } catch {
    // Ignore storage failures; the in-memory queue still handles active-tab saves.
  }
}

function rememberDurablePendingSnapshot(
  dataUserId: string,
  slice: PortfolioSlice,
  options: SnapshotPushOptions | undefined,
  fingerprint: string,
  retryCount: number,
  notified = false
): void {
  const pending = readDurablePendingSnapshots();
  pending[dataUserId] = {
    slice,
    allowEmptyHoldings: !!options?.allowEmptyHoldings,
    localMutationAt: options?.localMutationAt,
    fingerprint,
    updatedAt: new Date().toISOString(),
    retryCount,
    notified,
  };
  writeDurablePendingSnapshots(pending);
}

/**
 * The edit this account still has to save, or null. A failed save always counts. One that was only
 * interrupted counts unless the cloud copy is newer, which means it landed or another device moved on.
 */
export function unsavedPortfolioSlice(dataUserId: string, cloudUpdatedAt: string | null | undefined): PortfolioSlice | null {
  const pending = readDurablePendingSnapshots()[dataUserId];
  if (!pending) return null;
  if (pending.retryCount === 0 && Date.parse(cloudUpdatedAt ?? "") > Date.parse(pending.updatedAt)) {
    clearDurablePendingSnapshot(dataUserId);
    return null;
  }
  return pending.slice;
}

/** Saves run one at a time, so whatever just saved is newer than any copy still waiting. */
function clearDurablePendingSnapshot(dataUserId: string): void {
  const pending = readDurablePendingSnapshots();
  if (!pending[dataUserId]) return;
  delete pending[dataUserId];
  writeDurablePendingSnapshots(pending);
}

function scheduleDurableRetry(dataUserId: string, delayMs = 5000): void {
  if (typeof window === "undefined") return;
  if (durableRetryTimersByUser.has(dataUserId)) return;

  const timer = window.setTimeout(() => {
    durableRetryTimersByUser.delete(dataUserId);
    retryPendingPortfolioSnapshot(dataUserId);
  }, delayMs);

  durableRetryTimersByUser.set(dataUserId, timer);
}

export function retryPendingPortfolioSnapshot(dataUserId: string): void {
  // A newer save is already on its way. Retrying the old copy after it would undo it.
  if (snapshotPushQueueByUser.has(dataUserId)) return;
  const pending = readDurablePendingSnapshots()[dataUserId];
  if (!pending) return;
  void pushPortfolioSnapshotSlice(dataUserId, pending.slice, {
    force: true,
    allowEmptyHoldings: pending.allowEmptyHoldings,
    localMutationAt: pending.localMutationAt,
  });
}

function notifySnapshotSaveFailure(dataUserId: string, message: string): void {
  if (typeof window === "undefined") return;

  console.error("[pushPortfolioSnapshotSlice] Snapshot save failed after retries.", {
    dataUserId,
    message,
  });

  window.alert(
    "Portfolio save failed after 2 retries. Your latest changes are still queued in this browser and will retry when you reopen the app, but they are not saved to Supabase yet.\n\n" +
      message
  );
}

export function getLastPushedPortfolioFingerprint(dataUserId: string): string {
  return lastPushedFingerprintByUser.get(dataUserId) ?? "";
}

export function markLastPushedPortfolioFingerprint(dataUserId: string, fingerprint: string): void {
  lastPushedFingerprintByUser.set(dataUserId, fingerprint);
}

function readSavedLocalMutations(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(SAVED_LOCAL_MUTATION_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const saved: Record<string, string> = {};
    for (const [userId, value] of Object.entries(parsed)) {
      if (typeof value === "string" && value) saved[userId] = value;
    }
    return saved;
  } catch {
    return {};
  }
}

function writeSavedLocalMutations(saved: Record<string, string>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SAVED_LOCAL_MUTATION_KEY, JSON.stringify(saved));
  } catch {
    // The portfolio store already handles quota pressure. Missing this marker
    // only falls back to the snapshot timestamp check.
  }
}

/** Record a local edit before its snapshot write finishes so refresh cannot replace it. */
export function noteUnsavedLocalPortfolioMutation(dataUserId: string, localMutationAt: string | null | undefined): void {
  if (!dataUserId || !localMutationAt) return;
  const next = Date.parse(localMutationAt);
  if (!Number.isFinite(next)) return;
  const previous = Date.parse(pendingLocalMutationAtByUser.get(dataUserId) ?? "");
  if (Number.isFinite(previous) && previous > next) return;
  pendingLocalMutationAtByUser.set(dataUserId, localMutationAt);
}

function markSnapshotSavedLocalMutation(dataUserId: string, localMutationAt: string | undefined): void {
  if (!dataUserId || !localMutationAt) return;
  const next = Date.parse(localMutationAt);
  if (!Number.isFinite(next)) return;
  const saved = readSavedLocalMutations();
  const previous = Date.parse(saved[dataUserId] ?? "");
  if (!Number.isFinite(previous) || next >= previous) {
    saved[dataUserId] = localMutationAt;
    writeSavedLocalMutations(saved);
  }
  const pending = Date.parse(pendingLocalMutationAtByUser.get(dataUserId) ?? "");
  if (!Number.isFinite(pending) || pending <= next) {
    pendingLocalMutationAtByUser.delete(dataUserId);
  }
}

function readAppliedCloudSnapshots(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(APPLIED_CLOUD_SNAPSHOT_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const saved: Record<string, string> = {};
    for (const [userId, value] of Object.entries(parsed)) {
      if (typeof value === "string" && value) saved[userId] = value;
    }
    return saved;
  } catch {
    return {};
  }
}

/** Remember the cloud snapshot this browser last applied or saved. */
export function rememberAppliedCloudSnapshot(dataUserId: string, updatedAt: string | null | undefined): void {
  if (!dataUserId || !updatedAt || typeof window === "undefined") return;
  if (!Number.isFinite(Date.parse(updatedAt))) return;
  const saved = readAppliedCloudSnapshots();
  saved[dataUserId] = updatedAt;
  try {
    window.localStorage.setItem(APPLIED_CLOUD_SNAPSHOT_KEY, JSON.stringify(saved));
  } catch {
    // A missing marker only makes the next save re-check the cloud timestamp.
  }
}

function snapshotUpdatedAt(data: unknown): string | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== "object") return null;
  const updated = (row as { updated_at?: unknown }).updated_at;
  return typeof updated === "string" && updated ? updated : null;
}

async function fetchLatestCloudSnapshotUpdatedAt(
  dataUserId: string,
  supabase: ReturnType<typeof createClient>
): Promise<string | null> {
  const { data, error } = await supabase.rpc("get_latest_portfolio_snapshot", { p_user_id: dataUserId });
  if (error) {
    console.warn("[snapshot] Could not read the latest cloud timestamp.", error.message);
    return null;
  }
  return snapshotUpdatedAt(data);
}

/**
 * True when the cloud book moved forward after this browser last applied it,
 * and this browser does not have a newer unsaved edit.
 */
export async function cloudSnapshotIsNewerThanLocalBook(
  dataUserId: string,
  localMutationAt?: string | null,
  supabase = createClient()
): Promise<boolean> {
  if (!dataUserId) return false;
  const cloudUpdatedAt = await fetchLatestCloudSnapshotUpdatedAt(dataUserId, supabase);
  const cloudMs = Date.parse(cloudUpdatedAt ?? "");
  if (!Number.isFinite(cloudMs)) return false;

  const unsaved = localPortfolioMutationIsUnsaved(dataUserId);
  const mutationMs = Date.parse(localMutationAt ?? pendingLocalMutationAtByUser.get(dataUserId) ?? "");
  if (unsaved && Number.isFinite(mutationMs) && cloudMs < mutationMs) {
    return false;
  }

  const appliedMs = Date.parse(readAppliedCloudSnapshots()[dataUserId] ?? "");
  if (Number.isFinite(appliedMs) && cloudMs <= appliedMs) {
    return false;
  }
  return true;
}

async function rememberLatestCloudSnapshotUpdatedAt(
  dataUserId: string,
  supabase: ReturnType<typeof createClient>
): Promise<void> {
  const updatedAt = await fetchLatestCloudSnapshotUpdatedAt(dataUserId, supabase);
  rememberAppliedCloudSnapshot(dataUserId, updatedAt);
}

/** True when this browser has a portfolio edit that has not been confirmed in the snapshot. */
export function localPortfolioMutationIsUnsaved(dataUserId: string): boolean {
  if (!dataUserId) return false;
  if (readDurablePendingSnapshots()[dataUserId]) return true;
  const savedMs = Date.parse(readSavedLocalMutations()[dataUserId] ?? "");
  const pendingMs = Date.parse(pendingLocalMutationAtByUser.get(dataUserId) ?? "");
  return Number.isFinite(pendingMs) && (!Number.isFinite(savedMs) || pendingMs > savedMs);
}

async function savePortfolioSnapshotViaServer(
  dataUserId: string,
  slice: PortfolioSlice,
  options?: SnapshotPushOptions
): Promise<{ error: Error | null; skipped?: boolean }> {
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
  try {
    const response = await fetch(`${basePath}/api/portfolio/snapshot`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        dataUserId,
        slice,
        allowEmptyHoldings: !!options?.allowEmptyHoldings,
      }),
      credentials: "same-origin",
    });
    const payload = (await response.json().catch(() => null)) as { error?: string; skipped?: boolean } | null;
    if (!response.ok) {
      return { error: new Error(payload?.error || `Snapshot save failed with HTTP ${response.status}.`) };
    }
    return { error: null, skipped: payload?.skipped === true };
  } catch (error) {
    return { error: error instanceof Error ? error : new Error("Snapshot save failed.") };
  }
}

async function executePortfolioSnapshotSlice(
  dataUserId: string,
  slice: PortfolioSlice,
  options?: SnapshotPushOptions
): Promise<SnapshotPushResult> {
  const validation = validateSnapshotSlice(slice, {
    allowEmptyHoldings: options?.allowEmptyHoldings,
  });
  if (validation.skipped) {
    if (validation.error) {
      console.warn("[pushPortfolioSnapshotSlice]", validation.error.message);
    }
    return { error: validation.error, skipped: true, fingerprint: "" };
  }

  const fingerprint = portfolioSyncFingerprint(slice);
  if (!options?.force && getLastPushedPortfolioFingerprint(dataUserId) === fingerprint) {
    markSnapshotSavedLocalMutation(dataUserId, options?.localMutationAt);
    await flushCapitalFlows(dataUserId, options);
    return { error: null, skipped: true, fingerprint };
  }

  const supabase = options?.supabase ?? createClient();
  if (await cloudSnapshotIsNewerThanLocalBook(dataUserId, options?.localMutationAt, supabase)) {
    console.warn("[pushPortfolioSnapshotSlice] Skipping save; cloud snapshot is newer than this browser's book.");
    clearDurablePendingSnapshot(dataUserId);
    return { error: null, skipped: true, fingerprint };
  }

  // Kept until the save lands, so closing the page midway does not lose the edit.
  const earlier = readDurablePendingSnapshots()[dataUserId];
  const failedBefore = earlier?.fingerprint === fingerprint ? earlier : undefined;
  rememberDurablePendingSnapshot(dataUserId, slice, options, fingerprint, failedBefore?.retryCount ?? 0, failedBefore?.notified);

  let saved = await upsertPortfolioSnapshotForCloudUser(supabase, dataUserId, slice, {
    allowEmptyHoldings: options?.allowEmptyHoldings,
  });
  let error = saved.error;

  if (saved.skipped) {
    clearDurablePendingSnapshot(dataUserId);
    return { error: null, skipped: true, fingerprint };
  }

  if (error) {
    console.warn("[pushPortfolioSnapshotSlice] Direct Supabase save failed; retrying through server.", error.message);
    const fallback = await savePortfolioSnapshotViaServer(dataUserId, slice, options);
    error = fallback.error;
    saved = { error: fallback.error, skipped: fallback.skipped };
    if (fallback.skipped) {
      clearDurablePendingSnapshot(dataUserId);
      return { error: null, skipped: true, fingerprint };
    }
  }

  if (!error) {
    markLastPushedPortfolioFingerprint(dataUserId, fingerprint);
    markSnapshotSavedLocalMutation(dataUserId, options?.localMutationAt);
    clearDurablePendingSnapshot(dataUserId);
    await rememberLatestCloudSnapshotUpdatedAt(dataUserId, supabase);
    await flushCapitalFlows(dataUserId, options);
  } else {
    const pending = readDurablePendingSnapshots()[dataUserId];
    const previousRetryCount = pending?.fingerprint === fingerprint ? pending.retryCount ?? 0 : 0;
    const alreadyNotified = pending?.fingerprint === fingerprint ? pending.notified === true : false;

    if (previousRetryCount >= 2) {
      rememberDurablePendingSnapshot(dataUserId, slice, options, fingerprint, previousRetryCount, true);
      if (!alreadyNotified) {
        notifySnapshotSaveFailure(dataUserId, error.message);
      }
    } else {
      rememberDurablePendingSnapshot(dataUserId, slice, options, fingerprint, previousRetryCount + 1);
      scheduleDurableRetry(dataUserId);
    }
  }
  return { error, skipped: false, fingerprint };
}

function newerLocalMutationAt(existing: string | undefined, incoming: string | undefined): string | undefined {
  const existingMs = Date.parse(existing ?? "");
  const incomingMs = Date.parse(incoming ?? "");
  if (!Number.isFinite(existingMs)) return incoming;
  if (!Number.isFinite(incomingMs)) return existing;
  return incomingMs >= existingMs ? incoming : existing;
}

function mergeSnapshotPushOptions(
  existing: SnapshotPushOptions | undefined,
  incoming: SnapshotPushOptions | undefined
): SnapshotPushOptions | undefined {
  if (!existing && !incoming) return undefined;
  return {
    force: !!existing?.force || !!incoming?.force,
    allowEmptyHoldings: !!existing?.allowEmptyHoldings || !!incoming?.allowEmptyHoldings,
    localMutationAt: newerLocalMutationAt(existing?.localMutationAt, incoming?.localMutationAt),
    supabase: incoming?.supabase ?? existing?.supabase,
    flowIds: [...new Set([...(existing?.flowIds ?? []), ...(incoming?.flowIds ?? [])])],
  };
}

async function drainSnapshotPushQueue(dataUserId: string, queue: SnapshotPushQueueState): Promise<void> {
  try {
    while (queue.pending) {
      const next = queue.pending;
      queue.pending = null;
      const result = await executePortfolioSnapshotSlice(dataUserId, next.slice, next.options);
      next.resolvers.forEach((resolve) => resolve(result));
    }
  } finally {
    queue.running = false;
    if (!queue.pending) {
      snapshotPushQueueByUser.delete(dataUserId);
    }
  }
}

export async function pushPortfolioSnapshotSlice(
  dataUserId: string,
  slice: PortfolioSlice,
  pushOptions?: SnapshotPushOptions
): Promise<SnapshotPushResult> {
  if (accountDeletionBlocksSnapshotPush) {
    return { error: null, skipped: true, fingerprint: "" };
  }
  const options: SnapshotPushOptions = {
    ...pushOptions,
    flowIds: pendingCapitalFlows(dataUserId).map((flow) => flow.id),
  };
  return await new Promise<SnapshotPushResult>((resolve) => {
    let queue = snapshotPushQueueByUser.get(dataUserId);
    if (!queue) {
      queue = { running: false, pending: null };
      snapshotPushQueueByUser.set(dataUserId, queue);
    }

    if (queue.pending) {
      queue.pending = {
        slice,
        options: mergeSnapshotPushOptions(queue.pending.options, options),
        resolvers: [...queue.pending.resolvers, resolve],
      };
    } else {
      queue.pending = {
        slice,
        options,
        resolvers: [resolve],
      };
    }

    if (!queue.running) {
      queue.running = true;
      void drainSnapshotPushQueue(dataUserId, queue);
    }
  });
}

export async function flushCurrentPortfolioSnapshotNow(
  force = false,
  options?: { allowEmptyHoldings?: boolean }
): Promise<{ error: Error | null; skipped: boolean }> {
  if (typeof window === "undefined" || !hasSupabaseConfig()) {
    return { error: new Error("Cloud save is not configured."), skipped: true };
  }

  const dataUserId = await resolveActiveDataUserId();
  if (!dataUserId) return { error: new Error("Not signed in."), skipped: true };

  const state = usePortfolioStore.getState();
  const slice = portfolioSliceFromStore(state);
  const fingerprint = portfolioSyncFingerprint(slice);
  // Hiding the page is not itself an edit. Saving an unchanged book can overwrite a newer cloud snapshot.
  if (
    !force &&
    !localPortfolioMutationIsUnsaved(dataUserId) &&
    getLastPushedPortfolioFingerprint(dataUserId) === fingerprint
  ) {
    return { error: null, skipped: true };
  }

  const result = await pushPortfolioSnapshotSlice(dataUserId, slice, {
    force,
    allowEmptyHoldings: options?.allowEmptyHoldings,
    localMutationAt: state.lastLocalMutationAt ?? undefined,
  });
  return { error: result.error, skipped: result.skipped };
}

export async function patchCurrentPortfolioSnapshotCash(
  markPendingOptimization: boolean
): Promise<{ error: Error | null; patched: boolean }> {
  if (typeof window === "undefined" || !hasSupabaseConfig()) {
    return { error: null, patched: false };
  }

  let dataUserId = "";
  try {
    dataUserId = sessionStorage.getItem(ACTIVE_DATA_USER_KEY) ?? "";
  } catch {
    dataUserId = "";
  }
  if (!dataUserId) return { error: null, patched: false };

  const state = usePortfolioStore.getState();
  const supabase = createClient();
  if (await cloudSnapshotIsNewerThanLocalBook(dataUserId, state.lastLocalMutationAt, supabase)) {
    return { error: null, patched: false };
  }
  const result = await patchPortfolioSnapshotCashForCloudUser(
    supabase,
    dataUserId,
    state.cashBalance,
    markPendingOptimization
  );
  if (!result.error && result.patched) {
    markLastPushedPortfolioFingerprint(
      dataUserId,
      portfolioSyncFingerprint(portfolioSliceFromStore(state))
    );
  }
  return result;
}

export async function patchCurrentPortfolioSnapshotHoldings(
  removedSymbols: string[] = []
): Promise<{ error: Error | null; patched: boolean }> {
  if (typeof window === "undefined" || !hasSupabaseConfig()) {
    return { error: null, patched: false };
  }

  let dataUserId = "";
  try {
    dataUserId = sessionStorage.getItem(ACTIVE_DATA_USER_KEY) ?? "";
  } catch {
    dataUserId = "";
  }
  if (!dataUserId) return { error: null, patched: false };

  const state = usePortfolioStore.getState();
  const slice = portfolioSliceFromStore(state);
  const supabase = createClient();
  if (await cloudSnapshotIsNewerThanLocalBook(dataUserId, state.lastLocalMutationAt, supabase)) {
    return { error: null, patched: false };
  }
  const flowIds = pendingCapitalFlows(dataUserId).map((flow) => flow.id);
  const result = await patchPortfolioSnapshotHoldingsForCloudUser(supabase, dataUserId, slice, removedSymbols);
  if (!result.error && result.patched) {
    markLastPushedPortfolioFingerprint(dataUserId, portfolioSyncFingerprint(slice));
    await flushCapitalFlows(dataUserId, { supabase, flowIds });
  }
  return result;
}

/**
 * Deletes all portfolio snapshot history for the active user.
 * Called on portfolio reset so the home chart starts fresh.
 * Resolves the data user id from session or auth; a missing session key is not a silent no-op.
 */
export async function deleteAllPortfolioSnapshots(): Promise<{ error: Error | null; dataUserId: string | null }> {
  if (typeof window === "undefined" || !hasSupabaseConfig()) {
    return { error: new Error("Cloud save is not configured."), dataUserId: null };
  }

  const dataUserId = await resolveActiveDataUserId();
  if (!dataUserId) {
    return { error: new Error("Not signed in."), dataUserId: null };
  }

  const supabase = createClient();
  const { error } = await supabase.rpc("delete_portfolio_snapshots", {
    p_user_id: dataUserId,
  });

  if (error) {
    console.error("[deleteAllPortfolioSnapshots] RPC error:", error.message);
    return { error: new Error(error.message), dataUserId };
  }
  console.log("[deleteAllPortfolioSnapshots] ✅ Deleted all portfolio snapshot history");
  return { error: null, dataUserId };
}

/**
 * Deletes portfolio snapshots older than today's ET date and keeps today's snapshot.
 * Chart-history reset uses this. Full account reset still deletes every snapshot.
 */
export async function deleteOlderPortfolioSnapshots(): Promise<{ error: Error | null; dataUserId: string | null }> {
  if (typeof window === "undefined" || !hasSupabaseConfig()) {
    return { error: new Error("Cloud save is not configured."), dataUserId: null };
  }

  const dataUserId = await resolveActiveDataUserId();
  if (!dataUserId) {
    return { error: new Error("Not signed in."), dataUserId: null };
  }

  const supabase = createClient();
  const { error } = await supabase.rpc("delete_older_portfolio_snapshots", {
    p_user_id: dataUserId,
  });

  if (error) {
    console.error("[deleteOlderPortfolioSnapshots] RPC error:", error.message);
    return { error: new Error(error.message), dataUserId };
  }
  console.log("[deleteOlderPortfolioSnapshots] ✅ Deleted older portfolio snapshots; today's snapshot kept");
  return { error: null, dataUserId };
}
