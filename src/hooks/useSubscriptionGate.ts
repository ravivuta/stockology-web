"use client";
import { useEffect, useState } from "react";
import type { SubscriptionRow } from "@/lib/subscription-state";

export type SubRow = SubscriptionRow;

/**
 * @param serverRow Omit to fetch on the client. Pass `null` or a row when the RSC layout already loaded subscription (avoids duplicate requests).
 */
export function useSubscriptionGate(userId: string | undefined, serverRow?: SubRow) {
  const fromServer = serverRow !== undefined;
  const [row, setRow] = useState<SubRow | undefined>(() => (fromServer ? serverRow : undefined));
  const [expirationCheckAt, setExpirationCheckAt] = useState(0);
  const [loading, setLoading] = useState(() => Boolean(userId) && !fromServer);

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
    // Renders again when a paid plan runs out, so premium features lock on time.
    const nextExpiration = Date.parse(row?.subscription_expires_at ?? "");
    if (!(nextExpiration > now)) return;

    const delayMs = Math.min(nextExpiration - now + 1, 2_147_000_000);
    const timer = window.setTimeout(() => setExpirationCheckAt(Date.now()), delayMs);
    return () => window.clearTimeout(timer);
  }, [row?.subscription_expires_at, expirationCheckAt]);

  return { row, loading };
}
