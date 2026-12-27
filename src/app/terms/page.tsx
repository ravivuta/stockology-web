import type { Metadata } from "next";
import { PublicPage } from "@/components/public/PublicPage";

export const metadata: Metadata = {
  title: "Terms — Stocks PM by AppAiTech",
  description: "Terms of use for Stocks PM and AppAiTech web properties.",
};

export default function TermsPage() {
  return (
    <PublicPage path="/terms" title="Terms of use">
      <div className="space-y-6">
        <p>
          Stocks PM is provided for educational, analytical, and simulated portfolio management purposes only. Nothing on this site or in the app is investment, tax, legal, or brokerage advice. You can lose money. Consult a qualified financial advisor before making investment decisions.
        </p>
        <p>
          You are responsible for the accuracy of any holdings, cash balances, watchlists, manual cash adjustments, or imported CSV data that you provide.
        </p>
        <p>
          Market data, analyst targets, news, and recommendation outputs are provided on a best-effort basis. Availability, timeliness, and completeness are not guaranteed.
        </p>
        <p>
          AppAiTech may change, suspend, or remove features at any time. Use of the product is at your own risk.
        </p>
      </div>
    </PublicPage>
  );
}
