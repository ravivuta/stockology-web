import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  getCachedHistoricalPricePoints,
  historicalPriceCacheGeneration,
  lastCompletedUSSessionDate,
  markHistoricalSplitPending,
  parseTickerTimestamp,
  setCachedHistoricalPricePoints,
} from "../src/lib/historical-price-cache";
import {
  fetchHistoricalPricePoints,
  reimportDetectedSplitHistory,
  reimportHistoryIfSplitSuspected,
} from "../src/lib/supabase-stock-history";
import { supplementalFetchEtDay } from "../src/lib/ticker-direct-hydration";

async function main() {
  assert.equal(parseTickerTimestamp("2026-12-24T23:01:14.777948")?.toISOString(), "2026-12-24T23:01:14.777Z");
  assert.equal(parseTickerTimestamp("2026-12-24 23:01:14.777948")?.toISOString(), "2026-12-24T23:01:14.777Z");
  assert.equal(parseTickerTimestamp("2026-12-25T01:01:14.777948+02:00")?.toISOString(), "2026-12-24T23:01:14.777Z");
  assert.equal(parseTickerTimestamp("not-a-date"), null);
  assert.equal(supplementalFetchEtDay(new Date("2026-12-25T04:59:59Z")), "2026-12-24");
  assert.equal(supplementalFetchEtDay(new Date("2026-12-25T05:00:00Z")), "2026-12-25");
  const completedSession = lastCompletedUSSessionDate();
  const previousDay = new Date(Date.parse(`${completedSession}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  setCachedHistoricalPricePoints("EMPTYCHECK", [{ date: previousDay, close: 100 }], { windowDays: 1 });
  let emptyChecks = 0;
  const emptyClient = {
    from() {
      const query = {
        select() { return this; }, eq() { return this; }, order() { return this; },
        limit() { return this; }, gt() { return this; }, gte() { return this; },
        then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
          emptyChecks += 1;
          return Promise.resolve({ data: [], error: null }).then(resolve, reject);
        },
      };
      return query;
    },
  } as unknown as SupabaseClient;
  await fetchHistoricalPricePoints(emptyClient, "EMPTYCHECK", 1);
  await fetchHistoricalPricePoints(emptyClient, "EMPTYCHECK", 1);
  assert.equal(emptyChecks, 1);
  const actualNow = Date.now;
  try {
    Date.now = () => actualNow() + 61 * 60 * 1000;
    await fetchHistoricalPricePoints(emptyClient, "EMPTYCHECK", 1);
    assert.equal(emptyChecks, 2);
  } finally {
    Date.now = actualNow;
  }
  let missingReads = 0;
  const missingClient = {
    from() {
      const query = {
        select() { return this; }, eq() { return this; }, order() { return this; },
        limit() { return this; }, gt() { return this; }, gte() { return this; },
        then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
          missingReads += 1;
          return Promise.resolve({ data: [], error: null }).then(resolve, reject);
        },
      };
      return query;
    },
    rpc() { return Promise.resolve({ data: [], error: null }); },
  } as unknown as SupabaseClient;
  await fetchHistoricalPricePoints(missingClient, "NOCACHE", 15);
  await fetchHistoricalPricePoints(missingClient, "NOCACHE", 15);
  assert.equal(missingReads, 1);
  await fetchHistoricalPricePoints(missingClient, "NOCACHE", 260);
  assert.equal(missingReads, 2);
  setCachedHistoricalPricePoints("PARTIAL", [{ date: previousDay, close: 100 }], { windowDays: 1 });
  const partialFirst = await fetchHistoricalPricePoints(missingClient, "PARTIAL", 15);
  const partialSecond = await fetchHistoricalPricePoints(missingClient, "PARTIAL", 15);
  assert.equal(partialFirst.points.length, 1);
  assert.equal(partialSecond.points.length, 1);
  assert.equal(missingReads, 3);
  let failedReads = 0;
  const failingClient = {
    from() {
      const query = {
        select() { return this; }, eq() { return this; }, order() { return this; },
        limit() { return this; }, gt() { return this; }, gte() { return this; },
        then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
          failedReads += 1;
          return Promise.resolve({ data: null, error: { message: "offline" } }).then(resolve, reject);
        },
      };
      return query;
    },
    rpc() { return Promise.resolve({ data: null, error: { message: "offline" } }); },
  } as unknown as SupabaseClient;
  await fetchHistoricalPricePoints(failingClient, "NETWORKERROR", 15);
  await fetchHistoricalPricePoints(failingClient, "NETWORKERROR", 15);
  assert.equal(failedReads, 2);
  const now = new Date();
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(now);
  const base = Date.parse(`${today}T12:00:00Z`);
  const old = Array.from({ length: 620 }, (_, index) => ({
    date: new Date(base - (620 - index) * 86_400_000).toISOString().slice(0, 10),
    close: 100,
  }));
  let calls = 0;
  function mockClient(mode: "ready" | "pending" | "missing" | "older" | "failure"): SupabaseClient {
    return {
      from() {
        let start = 0;
        let end = 9999;
        let dates: string[] | null = null;
        const query = {
          select() { return this; },
          eq() { return this; },
          gte() { return this; },
          order() { return this; },
          in(_field: string, values: string[]) { dates = values; return this; },
          range(first: number, last: number) { start = first; end = last; return this; },
          then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
            calls += 1;
            if (mode === "failure" && start === 500) {
              return Promise.resolve({ data: null, error: { message: "offline" } }).then(resolve, reject);
            }
            let rows = [...old].reverse().map((point, index) => ({
              date: point.date,
              close: 100,
              adjusted_close: mode === "pending" || (mode === "older" && index < 20)
                ? 100 : mode === "missing" && index === 5 ? null : 50,
            }));
            if (dates) rows = rows.filter((row) => dates?.includes(row.date));
            return Promise.resolve({ data: rows.slice(start, end + 1), error: null }).then(resolve, reject);
          },
        };
        return query;
      },
    } as unknown as SupabaseClient;
  }

  setCachedHistoricalPricePoints("LIVESPLIT", old, { windowDays: 620 });
  const oldGeneration = historicalPriceCacheGeneration("LIVESPLIT");
  assert.equal(await reimportHistoryIfSplitSuspected(mockClient("ready"), "LIVESPLIT", 50, now.toISOString()), true);
  assert.equal(calls, 3);
  assert.equal(getCachedHistoricalPricePoints("LIVESPLIT", 0)?.points.length, 620);
  assert.ok(getCachedHistoricalPricePoints("LIVESPLIT", 0)?.points.every((point) => point.close === 50));
  assert.equal(setCachedHistoricalPricePoints("LIVESPLIT", old, { expectedGeneration: oldGeneration }), false);

  for (const mode of ["pending", "missing", "failure"] as const) {
    const symbol = mode.toUpperCase();
    setCachedHistoricalPricePoints(symbol, old, { windowDays: 620 });
    assert.equal(await reimportDetectedSplitHistory(mockClient(mode), symbol), false);
    assert.deepEqual(getCachedHistoricalPricePoints(symbol, 0)?.points, old);
    assert.ok(getCachedHistoricalPricePoints(symbol, 0)?.pendingSplitSince);
  }

  setCachedHistoricalPricePoints("RETRY", old, { windowDays: 620 });
  markHistoricalSplitPending("RETRY");
  assert.equal(await reimportHistoryIfSplitSuspected(mockClient("ready"), "RETRY", Number.NaN, null), true);
  assert.equal(getCachedHistoricalPricePoints("RETRY", 0)?.pendingSplitSince, undefined);

  setCachedHistoricalPricePoints("OLDER", old, { windowDays: 620 });
  assert.equal(await reimportDetectedSplitHistory(mockClient("older"), "OLDER"), true);
  assert.equal(getCachedHistoricalPricePoints("OLDER", 0)?.points.filter((point) => point.close === 50).length, 600);

  setCachedHistoricalPricePoints("NORMAL", old, { windowDays: 620 });
  calls = 0;
  assert.equal(await reimportHistoryIfSplitSuspected(mockClient("ready"), "NORMAL", 95, now.toISOString()), false);
  assert.equal(calls, 0);

  const stale = [{ date: "2020-01-02", close: 100 }, { date: "2020-01-03", close: 100 }];
  setCachedHistoricalPricePoints("RACE", stale, { windowDays: 2 });
  let release: (value: unknown) => void = () => {};
  const pending = new Promise((resolve) => { release = resolve; });
  const delayedClient = {
    from() {
      const query = {
        select() { return this; }, eq() { return this; }, order() { return this; },
        limit() { return this; }, gt() { return this; }, gte() { return this; },
        then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
          return pending.then(resolve, reject);
        },
      };
      return query;
    },
  } as unknown as SupabaseClient;
  const request = fetchHistoricalPricePoints(delayedClient, "RACE", 2);
  setCachedHistoricalPricePoints("RACE", stale.map((point) => ({ ...point, close: 50 })), { replace: true, windowDays: 2 });
  release({ data: [{ date: "2020-01-06", close: 100, adjusted_close: 100 }], error: null });
  assert.deepEqual((await request).points.map((point) => point.close), [50, 50]);

  const stored = new Map<string, string>();
  let quotaFull = false;
  const storage = {
    get length() { return stored.size; },
    key(index: number) { return [...stored.keys()][index] ?? null; },
    getItem(key: string) { return stored.get(key) ?? null; },
    removeItem(key: string) { stored.delete(key); },
    setItem(key: string, value: string) {
      if (quotaFull) throw new DOMException("full", "QuotaExceededError");
      stored.set(key, value);
    },
  };
  Object.defineProperty(globalThis, "window", { value: { localStorage: storage }, configurable: true });
  Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });
  const original = [{ date: "2020-01-02", close: 100 }];
  assert.equal(setCachedHistoricalPricePoints("DISKFULL", original, { windowDays: 1 }), true);
  const diskGeneration = historicalPriceCacheGeneration("DISKFULL");
  quotaFull = true;
  assert.equal(setCachedHistoricalPricePoints("DISKFULL", [{ date: "2020-01-02", close: 50 }], { replace: true }), false);
  assert.deepEqual(getCachedHistoricalPricePoints("DISKFULL", 0)?.points, original);
  assert.equal(historicalPriceCacheGeneration("DISKFULL"), diskGeneration);
  assert.match(stored.get("stocks-pm-historical-price-cache:v8:DISKFULL") ?? "", /100/);
  Reflect.deleteProperty(globalThis, "window");
  Reflect.deleteProperty(globalThis, "localStorage");

  console.log("PASS: split probes, pagination, retries, failure preservation, stale responses, and quota handling");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});