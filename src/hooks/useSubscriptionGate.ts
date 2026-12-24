"use client";
import { useEffect, useState } from "react";
import { subscriptionAllowsAccess, type SubscriptionRow } from "@/lib/subscription-state";

export type SubRow = SubscriptionRow;

/**
 * @param serverRow Omit to fetch on the client. Pass `null` or a row when the RSC layout already loaded subscription (avoids duplicate requests).
 */
export function useSubscriptionGate(userId: string | undefined, serverRow?: SubRow) {
  const fromServer = serverRow !== undefined;
  const [row, setRow] = useState<SubRow | undefined>(() => (fromServer ? serverRow : undefined));
  const [expirationCheckAt, setExpirationCheckAt] = useState(0);
  const [loading, setLoading] = useState(() => {
    if (!userId) return false;
    if (!fromServer) return true;
    return !subscriptionAllowsAccess(serverRow ?? null);
  });

  useEffect(() => {
    if (!userId) {
      setRow(null);
      setLoading(false);
      return;
    }
    if (fromServer) {
      setRow(serverRow);
      setLoading(false);
      return;
    }
    let cancelled = false;
    (async () => {
      if (!cancelled) {
        setLoading(true);
      }
      try {
        const response = await fetch("/api/subscription/status", { cache: "no-store" });
        if (!response.ok) {
          throw new Error(`Subscription status request failed: ${response.status}`);
        }
        const payload = (await response.json()) as { row?: SubscriptionRow | null };
        if (!cancelled) setRow(payload.row ?? null);
      } catch {
        if (!cancelled) setRow(null);
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, fromServer, serverRow]);

  useEffect(() => {
    if (fromServer) {
      setRow(serverRow);
    }
  }, [fromServer, serverRow]);

  useEffect(() => {
    const now = Date.now();
    const futureExpirations = [row?.subscription_expires_at, row?.trial_expires_at]
      .flatMap((value) => {
        if (!value) return [];
        const expiration = Date.parse(value);
        return Number.isFinite(expiration) && expiration > now ? [expiration] : [];
      });
    if (futureExpirations.length === 0) return;

    const nextExpiration = Math.min(...futureExpirations);
    const delayMs = Math.min(nextExpiration - now + 1, 2_147_000_000);
    const timer = window.setTimeout(() => setExpirationCheckAt(Date.now()), delayMs);
    return () => window.clearTimeout(timer);
  }, [row?.subscription_expires_at, row?.trial_expires_at, expirationCheckAt]);

  const allowed = (() => {
    if (row === undefined) return true;
    return subscriptionAllowsAccess(row);
  })();

  return { row, loading, allowed };
}
