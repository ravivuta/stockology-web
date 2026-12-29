/** Matches ACTIVE_DATA_USER_KEY; kept local so the portfolio store can import this file. */
const ACTIVE_DATA_USER_KEY = "stocks-pm-active-data-user-id";
const PENDING_KEY = "stocks-pm-pending-capital-flows:v1";
const CSV_CASH_KEYS = "stocks-pm-csv-cash-rows:v1";
const CSV_CASH_KEY_LIMIT = 1000;

export const CAPITAL_FLOWS_SAVED_EVENT = "stocks-pm-capital-flows-saved";

export type CapitalFlow = {
  id: string;
  amount: number;
  flowType: "deposit" | "withdrawal" | "correction";
  source: string;
  note: string | null;
  balanceBefore: number | null;
  balanceAfter: number | null;
  occurredAt: string;
};

export type CapitalFlowInput = {
  amount: number;
  source: string;
  flowType?: CapitalFlow["flowType"];
  note?: string | null;
  balanceBefore?: number | null;
  balanceAfter?: number | null;
};

function activeUser(): string {
  if (typeof window === "undefined") return "";
  try {
    return sessionStorage.getItem(ACTIVE_DATA_USER_KEY) ?? "";
  } catch {
    return "";
  }
}

function readJson<T extends object>(key: string): Record<string, T> {
  if (typeof window === "undefined") return {};
  try {
    const parsed = JSON.parse(localStorage.getItem(key) ?? "{}") as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, T>) : {};
  } catch {
    return {};
  }
}

function writeJson(key: string, value: Record<string, unknown>): void {
  if (typeof window === "undefined") return;
  try {
    if (Object.keys(value).length === 0) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // The in-memory copy below still covers this tab.
  }
}

let memory: Record<string, CapitalFlow[]> | null = null;

function queue(): Record<string, CapitalFlow[]> {
  memory ??= readJson<CapitalFlow[]>(PENDING_KEY);
  return memory;
}

export function makeCapitalFlow(input: CapitalFlowInput): CapitalFlow | null {
  const amount = Math.round(Number(input.amount) * 100) / 100;
  if (!Number.isFinite(amount) || Math.abs(amount) < 0.01) return null;
  return {
    id: `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    amount,
    flowType: input.flowType ?? (amount > 0 ? "deposit" : "withdrawal"),
    source: `web_${input.source}_v2`,
    note: input.note ?? null,
    balanceBefore: input.balanceBefore ?? null,
    balanceAfter: input.balanceAfter ?? null,
    occurredAt: new Date().toISOString(),
  };
}

/** Holds a flow until the snapshot that contains its edit has been saved. */
export function queueCapitalFlow(input: CapitalFlowInput): CapitalFlow | null {
  const user = activeUser();
  const flow = makeCapitalFlow(input);
  if (!user || !flow) return null;
  const all = queue();
  all[user] = [...(all[user] ?? []), flow];
  writeJson(PENDING_KEY, all);
  return flow;
}

export function pendingCapitalFlows(user: string): CapitalFlow[] {
  return [...(queue()[user] ?? [])];
}

export function dropPendingCapitalFlow(user: string, id: string): void {
  const all = queue();
  const next = (all[user] ?? []).filter((flow) => flow.id !== id);
  if (next.length > 0) all[user] = next;
  else delete all[user];
  writeJson(PENDING_KEY, all);
}

export function clearPendingCapitalFlows(user: string = activeUser()): void {
  const all = queue();
  if (!all[user]) return;
  delete all[user];
  writeJson(PENDING_KEY, all);
}

/** Cancels a flow recorded by an edit that was undone. */
export function reverseCapitalFlow(flow: CapitalFlow): void {
  const user = activeUser();
  if ((queue()[user] ?? []).some((pending) => pending.id === flow.id)) {
    dropPendingCapitalFlow(user, flow.id);
    return;
  }
  const reversed: CapitalFlow = {
    ...flow,
    id: `${flow.id}_undo`,
    amount: -flow.amount,
    flowType: "correction",
    balanceBefore: flow.balanceAfter,
    balanceAfter: flow.balanceBefore,
  };
  if (!user) return;
  const all = queue();
  all[user] = [...(all[user] ?? []), reversed];
  writeJson(PENDING_KEY, all);
}

let lastTradeFlow: CapitalFlow | null = null;

export function queueTradeCapitalFlow(input: CapitalFlowInput): void {
  lastTradeFlow = queueCapitalFlow(input);
}

export function takeTradeCapitalFlow(): CapitalFlow | null {
  const flow = lastTradeFlow;
  lastTradeFlow = null;
  return flow;
}

export function appliedCsvCashRows(): Set<string> {
  return new Set(readJson<string[]>(CSV_CASH_KEYS)[activeUser() || "local"] ?? []);
}

export function rememberCsvCashRows(keys: string[]): void {
  if (keys.length === 0) return;
  const all = readJson<string[]>(CSV_CASH_KEYS);
  const user = activeUser() || "local";
  all[user] = [...new Set([...(all[user] ?? []), ...keys])].slice(-CSV_CASH_KEY_LIMIT);
  writeJson(CSV_CASH_KEYS, all);
}

export function forgetCsvCashRows(): void {
  const all = readJson<string[]>(CSV_CASH_KEYS);
  delete all[activeUser() || "local"];
  writeJson(CSV_CASH_KEYS, all);
}
