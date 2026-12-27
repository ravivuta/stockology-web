import type { Metadata } from "next";
import { PublicPage } from "@/components/public/PublicPage";

export const metadata: Metadata = {
  title: "Privacy — Stocks PM by AppAiTech",
  description: "Privacy policy for Stocks PM and AppAiTech web properties.",
};

export default function PrivacyPage() {
  return (
    <PublicPage path="/privacy" title="Privacy policy">
      <div className="space-y-6">
        <p>
          AppAiTech keeps data collection narrow. Stocks PM may store portfolio settings, holdings, snapshots, and account-linked preferences so the web app and iOS app stay in sync.
        </p>
        <p>
          Authentication is handled through Google via Supabase. Billing and subscription events may be processed through Stripe. We do not connect directly to brokerage accounts.
        </p>
        <p>
          Portfolio snapshots and external cash-flow records are stored server-side for history and comparison features. Sensitive snapshot and cash-flow payload fields are encrypted at rest.
        </p>
        <p>
          Browser-local settings such as appearance mode, onboarding completion, and cached market state may also be stored on your device to improve performance and preserve your workspace.
        </p>
      </div>
    </PublicPage>
  );
}
