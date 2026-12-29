"use client";

import { useEffect } from "react";
import { createClient, hasSupabaseConfig } from "@/lib/supabase/client";
import { syncStocksPmAuthUser, touchStocksPmLastAppOpen } from "@/lib/stocks-pm-account";

const RETRY_DELAYS_MS = [15_000, 60_000];

async function touchDashboardLastAppOpen(): Promise<boolean> {
  if (!hasSupabaseConfig()) return false;
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return false;
  const dataUserId = await syncStocksPmAuthUser(supabase, user.id);
  return touchStocksPmLastAppOpen(supabase, dataUserId, "web", user.id);
}

/** Touches last app open while Dashboard is mounted, including when the tab becomes visible again. */
export function DashboardLastAppOpen() {
  useEffect(() => {
    let cancelled = false;
    let retryTimer: number | undefined;
    let inFlight = false;
    let retriesUsed = 0;

    const clearRetry = () => {
      if (retryTimer !== undefined) {
        window.clearTimeout(retryTimer);
        retryTimer = undefined;
      }
    };

    const scheduleRetry = () => {
      if (cancelled || retryTimer !== undefined || document.visibilityState !== "visible") return;
      const delay = RETRY_DELAYS_MS[retriesUsed];
      if (delay === undefined) return;
      retryTimer = window.setTimeout(() => {
        retryTimer = undefined;
        retriesUsed += 1;
        void runTouch();
      }, delay);
    };

    const runTouch = async () => {
      if (cancelled || inFlight) return;
      if (document.visibilityState !== "visible") return;
      inFlight = true;
      try {
        const updated = await touchDashboardLastAppOpen();
        if (cancelled) return;
        if (updated) {
          retriesUsed = 0;
          clearRetry();
          return;
        }
        scheduleRetry();
      } catch (error) {
        console.warn("[DashboardLastAppOpen] Failed to update last_app_open:", error);
        if (!cancelled) scheduleRetry();
      } finally {
        inFlight = false;
      }
    };

    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void runTouch();
      } else {
        clearRetry();
      }
    };

    void runTouch();
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      cancelled = true;
      clearRetry();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  return null;
}
