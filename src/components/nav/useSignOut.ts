"use client";

import { useRouter } from "next/navigation";
import { useShellRouteTransition } from "@/components/LandingViewTransition";
import { flushCurrentPortfolioSnapshotNow } from "@/lib/portfolio-snapshot-client";
import { createClient } from "@/lib/supabase/client";

export function useSignOut() {
  const router = useRouter();
  const { replaceWithTransition } = useShellRouteTransition();
  return async () => {
    // Save the latest edits to the cloud first: signing out clears this browser's copy.
    try {
      await flushCurrentPortfolioSnapshotNow(true);
    } catch {
      // Best effort; signing out still goes ahead.
    }
    await createClient().auth.signOut();
    router.refresh();
    replaceWithTransition("/");
  };
}
