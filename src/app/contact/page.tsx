import type { Metadata } from "next";
import { PublicPage } from "@/components/public/PublicPage";

export const metadata: Metadata = {
  title: "Contact — Stocks PM by AppAiTech",
  description: "Get in touch with the AppAiTech team.",
};

const EMAIL = "appaitechmanager@gmail.com";

export default function ContactPage() {
  return (
    <PublicPage path="/contact" title="Contact us">
      <p>Have a question, feedback, or need support? We’d love to hear from you.</p>
      <a
        href={`mailto:${EMAIL}`}
        className="mt-3 inline-flex min-h-11 items-center text-[clamp(1.375rem,5.6vw,2rem)] leading-tight tracking-[-0.02em] text-primary underline decoration-primary/30 decoration-1 underline-offset-8 hover:decoration-primary"
      >
        {EMAIL}
      </a>

      <dl className="mt-14 divide-y divide-border border-y border-border [&>div]:grid [&>div]:gap-x-8 [&>div]:gap-y-1 [&>div]:py-6 sm:[&>div]:grid-cols-[11rem_1fr] [&_dd]:text-subtle [&_dt]:font-semibold">
        <div>
          <dt>General enquiries</dt>
          <dd>For product questions and general feedback, email us at the address above.</dd>
        </div>
        <div>
          <dt>Technical support</dt>
          <dd>
            Experiencing an issue with the app? Include your username or account email and a short description and we’ll
            get back to you within 1 to 2 business days.
          </dd>
        </div>
        <div>
          <dt>Subscription &amp; billing</dt>
          <dd>
            The website subscription is billed separately through Stripe and managed in Settings. An App Store
            subscription covers the iOS app only. For Apple billing, visit your{" "}
            <a
              href="https://support.apple.com/en-us/118223"
              target="_blank"
              rel="noopener noreferrer"
              className="text-foreground underline decoration-border-strong underline-offset-4 hover:decoration-foreground"
            >
              Apple subscription settings
            </a>
            .
          </dd>
        </div>
      </dl>
    </PublicPage>
  );
}
