"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { useSignOut } from "@/components/nav/useSignOut";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { Button } from "@/components/ui/kit";
import { Notice, SettingRow } from "@/components/settings/parts";
import { wipePortfolioAfterAccountDeletion } from "@/lib/clear-portfolio-client-state";
import { setAccountDeletionBlocksSnapshotPush } from "@/lib/portfolio-snapshot-client";
import { createClient } from "@/lib/supabase/client";

const LEGAL = [
  { href: "/privacy", label: "Privacy" },
  { href: "/terms", label: "Terms" },
  { href: "/contact", label: "Contact" },
];

export function AccountSection({
  userId,
  email,
  allowed,
  planLoading,
  canDelete,
}: {
  userId: string | undefined;
  email: string | null;
  allowed: boolean;
  planLoading: boolean;
  canDelete: boolean;
}) {
  const router = useRouter();
  const signOut = useSignOut();
  const [signingOut, setSigningOut] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletedOpen, setDeletedOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const deletedSignOutStarted = useRef(false);

  async function deleteAccount() {
    if (!canDelete) {
      setDeleteError("Cancel your subscription before deleting this account.");
      setDeleteOpen(false);
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    setAccountDeletionBlocksSnapshotPush(true);
    try {
      const supabase = createClient();
      const { data } = await supabase.auth.getUser();
      const id = userId || data.user?.id || "";
      if (!id) throw new Error("Could not find this account.");
      const { error } = await supabase.rpc("delete_stocks_pm_account", {
        p_user_id: id,
        p_email: data.user?.email ?? "",
      });
      if (error) {
        if (error.message.includes("active_subscription")) {
          throw new Error("Cancel your subscription before deleting this account.");
        }
        throw new Error(error.message);
      }
      wipePortfolioAfterAccountDeletion();
      setDeletedOpen(true);
    } catch (err) {
      setAccountDeletionBlocksSnapshotPush(false);
      setDeleteError(err instanceof Error ? err.message : "Failed to delete account.");
    } finally {
      setDeleteOpen(false);
      setDeleting(false);
    }
  }

  async function finishDeletedAccountSignOut() {
    if (deletedSignOutStarted.current) return;
    deletedSignOutStarted.current = true;
    setDeletedOpen(false);
    await createClient().auth.signOut();
    setAccountDeletionBlocksSnapshotPush(false);
    router.replace("/");
  }

  return (
    <>
      <SettingRow
        title="Signed in as"
        note={<span className="break-all">{email ?? "Your account"}</span>}
        control={
          <Button
            small
            disabled={signingOut}
            onClick={() => {
              setSigningOut(true);
              void signOut().catch(() => setSigningOut(false));
            }}
          >
            {signingOut ? "Signing out…" : "Sign out"}
          </Button>
        }
      />
      {allowed ? (
        <SettingRow
          title="Help"
          note="How scores, targets and recommendations work."
          control={
            <Button small href="/help">
              Open Help
            </Button>
          }
        />
      ) : null}
      <SettingRow
        title="Delete account"
        note={
          canDelete || planLoading
            ? "Permanently deletes your account data. This cannot be undone."
            : "Cancel your subscription first, then you can delete this account."
        }
        control={
          <Button small look="danger" disabled={!canDelete || deleting} onClick={() => setDeleteOpen(true)}>
            {deleting ? "Deleting…" : "Delete account"}
          </Button>
        }
      >
        {deleteError ? <Notice tone="error">{deleteError}</Notice> : null}
      </SettingRow>
      <nav aria-label="Legal" className="flex gap-x-6 border-t border-border pt-3">
        {LEGAL.map(({ href, label }) => (
          <Link key={href} href={href} className="inline-flex min-h-11 items-center text-sm text-subtle hover:text-foreground">
            {label}
          </Link>
        ))}
      </nav>

      <ConfirmModal
        open={deleteOpen}
        onClose={() => {
          if (!deleting) setDeleteOpen(false);
        }}
        onConfirm={() => void deleteAccount()}
        title="Delete account?"
        description="This deletes your Stocks PM holdings, watchlist, cash, fixed income, and saved snapshots. This cannot be undone."
        confirmLabel="Delete account"
        variant="danger"
      />
      <ConfirmModal
        open={deletedOpen}
        onClose={() => void finishDeletedAccountSignOut()}
        onConfirm={() => void finishDeletedAccountSignOut()}
        title="Account data deleted"
        description="Holdings, watchlist, cash, fixed income, and saved snapshots are deleted. Signing in again with the same Apple or Google account starts an empty account. An App Store subscription, if you have one, stays with Apple until you cancel it in Settings, Apple ID, Subscriptions."
        confirmLabel="OK"
        cancelLabel="Close"
      />
    </>
  );
}
