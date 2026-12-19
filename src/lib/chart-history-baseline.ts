import type { NetWorthPoint } from "@/lib/portfolio-net-worth-series";

/** Device-local cutoff written by Settings → Reset Chart Baseline. Same role as iOS UserDefaults. */
const BASELINE_KEY_PREFIX = "chartHistoryBaselineResetAt:";

function baselineStorageKey(dataUserId: string): string {
  return `${BASELINE_KEY_PREFIX}${dataUserId}`;
}

function etYmdFromMs(ms: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(ms));
}

export function readChartHistoryBaselineResetAt(dataUserId: string | null | undefined): number | null {
  if (!dataUserId || typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(baselineStorageKey(dataUserId));
    const value = raw == null ? NaN : Number(raw);
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

export function writeChartHistoryBaselineResetAt(dataUserId: string, resetAtMs = Date.now()): void {
  if (!dataUserId || typeof window === "undefined") return;
  try {
    localStorage.setItem(baselineStorageKey(dataUserId), String(resetAtMs));
  } catch {
    /* ignore quota / private mode */
  }
}

/** Hide reconstructed and snapshot days before the reset's ET calendar day. */
export function filterNetWorthPointsAfterBaseline(
  points: NetWorthPoint[],
  resetAtMs: number | null
): NetWorthPoint[] {
  if (resetAtMs == null || !Number.isFinite(resetAtMs) || resetAtMs <= 0) return points;
  const baselineYmd = etYmdFromMs(resetAtMs);
  return points.filter((point) => etYmdFromMs(point.t) >= baselineYmd);
}
