"use client";

import type { ReactNode } from "react";
import { Button, Stat } from "@/components/ui/kit";
import { Sk } from "@/components/route-loading/page-skeletons/_common";
import { Notice } from "@/components/settings/parts";
import type { SubRow } from "@/hooks/useSubscriptionGate";
import { withAppBasePath } from "@/lib/base-path";
import { isPaidSubscriptionTier } from "@/lib/subscription-state";
import { APP_MANAGED_TRIAL_LABEL } from "@/lib/trial-config";

/** What `?billing=` means after a trip to Stripe. */
const BILLING_MESSAGES: Record<string, { tone: "plain" | "good" | "error"; text: string }> = {
  admin_access: { tone: "good", text: "This account is billing-exempt, so Stripe billing management is not used." },
  success: { tone: "good", text: "Checkout completed. If access does not update within a few seconds, refresh this page." },
  cancelled: { tone: "plain", text: "Checkout was cancelled before the paid subscription started." },
  missing_customer: { tone: "error", text: "No Stripe customer record was found for this account yet. Start the paid subscription first." },
  missing_subscription: {
    tone: "error",
    text: "Stripe billing was reached, but no subscription record could be found for this account yet. Try Refresh billing status once more.",
  },
  portal_unavailable: {
    tone: "plain",
    text: "No website subscription was found for this account. Subscribe here to use Stocks PM on the web. An App Store subscription covers the iOS app only.",
  },
  portal_not_configured: {
    tone: "error",
    text: "Stripe Billing Portal is not configured yet. Enable the customer portal and create a default configuration in Stripe Dashboard, then try again.",
  },
  portal_env_missing: { tone: "error", text: "Stripe secret key is missing on the server, so the billing portal cannot be opened." },
  portal_error: { tone: "error", text: "Billing portal could not be opened due to a Stripe server error. Check the deployment logs and try again." },
  refresh_error: { tone: "error", text: "Billing status could not be refreshed from Stripe. Check the detail below and deployment logs." },
  billing_env_missing: { tone: "error", text: "Stripe secret key is missing on the server, so checkout cannot be started." },
  billing_price_missing: { tone: "error", text: "STRIPE_PRICE_ID is missing on the server, so checkout cannot be started." },
  billing_price_invalid: {
    tone: "error",
    text: "The configured Stripe price id is invalid for this environment. Check that the price exists and matches the same Stripe mode as the secret key.",
  },
  billing_checkout_error: {
    tone: "error",
    text: "Stripe Checkout could not be created. Check the Stripe product, recurring price, and customer configuration.",
  },
  error: { tone: "error", text: "Billing could not be started. Check the Stripe environment variables and try again." },
};

const dateTime = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const isAhead = (iso: string | null | undefined): iso is string => !!iso && Date.parse(iso) > Date.now();

function describePlan(row: SubRow | undefined, allowed: boolean): { headline: ReactNode; note: string } {
  if (row?.billing_exempt === true) {
    return { headline: "Billing-exempt", note: "Access stays active and Stripe billing is bypassed." };
  }
  const paid = isPaidSubscriptionTier(row?.subscription_tier);
  const tier = <span className="capitalize">{row?.subscription_tier}</span>;
  if (!allowed) {
    return {
      headline: paid ? (
        <>{tier} plan ended</>
      ) : row?.trial_expires_at && !isAhead(row.trial_expires_at) ? (
        "Your free trial has ended"
      ) : (
        "No active plan"
      ),
      note: "Only Settings is open until you subscribe here. An App Store subscription covers the iOS app only.",
    };
  }
  if (paid) {
    return {
      headline: <>{tier} plan</>,
      note: "Your website subscription is active.",
    };
  }
  const days = isAhead(row?.trial_expires_at) ? Math.ceil((Date.parse(row.trial_expires_at) - Date.now()) / 864e5) : null;
  return {
    headline: days == null ? "Free trial" : `${days} ${days === 1 ? "day" : "days"} left in your trial`,
    note: "Subscribe when you want to keep access.",
  };
}

export function PlanSection({
  row,
  loading,
  allowed,
  billingState,
  billingDetail,
}: {
  row: SubRow | undefined;
  loading: boolean;
  allowed: boolean;
  billingState: string | null;
  billingDetail: string | null;
}) {
  if (loading) {
    return (
      <div role="status" aria-label="Checking your plan" className="border-t border-border pt-6">
        <Sk className="h-11 w-64 max-w-full rounded-lg" />
        <Sk className="mt-3 h-5 w-80 max-w-full rounded-md" />
        <Sk className="mt-6 h-11 w-52 rounded-full" />
      </div>
    );
  }

  const exempt = row?.billing_exempt === true;
  const paid = isPaidSubscriptionTier(row?.subscription_tier);
  const message = billingState ? BILLING_MESSAGES[billingState] : undefined;
  const { headline, note } = describePlan(row, allowed);

  return (
    <div className="page-in border-t border-border pt-5">
      <p className="text-[2rem] leading-tight tracking-[-0.03em] sm:text-[2.75rem]">{headline}</p>
      <p className="mt-2 max-w-[60ch] text-[15px] text-subtle">{note}</p>
      {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
      {billingDetail ? <p className="mt-2 max-w-[68ch] break-words font-mono text-xs text-subtle">{billingDetail}</p> : null}

      {exempt ? null : (
        <div className="mt-5 flex flex-wrap gap-2">
          {paid ? (
            <>
              <Button onClick={() => window.location.assign(withAppBasePath("/billing/portal"))}>Manage or cancel plan</Button>
              <Button look="quiet" onClick={() => window.location.assign(withAppBasePath("/billing/refresh?next=/settings"))}>
                Refresh billing status
              </Button>
            </>
          ) : (
            <Button look={allowed ? "outline" : "primary"} onClick={() => window.location.assign(withAppBasePath("/billing/start?next=/settings"))}>
              Subscribe now
            </Button>
          )}
        </div>
      )}

      {row ? (
        <dl className="mt-7 flex flex-wrap gap-x-12 gap-y-4">
          {row.subscription_tier ? (
            <Stat label="Tier">
              <span className="capitalize">{row.subscription_tier}</span>
            </Stat>
          ) : null}
          {row.is_active != null ? <Stat label="Active">{row.is_active ? "Yes" : "No"}</Stat> : null}
          {exempt ? <Stat label="Billing exempt">Yes</Stat> : null}
          {row.trial_expires_at ? <Stat label={isAhead(row.trial_expires_at) ? "Trial until" : "Trial ended"}>{dateTime(row.trial_expires_at)}</Stat> : null}
          {row.subscription_expires_at ? (
            <Stat label={isAhead(row.subscription_expires_at) ? "Subscription until" : "Subscription ended"}>{dateTime(row.subscription_expires_at)}</Stat>
          ) : null}
        </dl>
      ) : null}
      {allowed && !exempt && !paid ? (
        <p className="mt-4 text-sm text-subtle">
          New accounts get a {APP_MANAGED_TRIAL_LABEL} trial with no card. You pay only if you start a subscription.
        </p>
      ) : null}
    </div>
  );
}
