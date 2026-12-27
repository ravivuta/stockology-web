import { Suspense } from "react";
import { AuthForm } from "@/components/auth/AuthForm";
import { AuthLoginPageSkeleton } from "@/components/route-loading/skeletons";

export default function LoginPage() {
  return (
    <Suspense fallback={<AuthLoginPageSkeleton />}>
      <AuthForm
        title="Sign in"
        noun="sign-in"
        consentError="Accept the Terms & Conditions before signing in."
        failed="Google sign-in failed"
        note="We never link your brokerage. Sign-in is only to sync your Stocks PM profile and encrypted portfolio data."
        swap={{ text: "New here?", href: "/signup", label: "Create an account" }}
      >
        <p>Use the same Google account as the Stocks PM iPhone app.</p>
      </AuthForm>
    </Suspense>
  );
}
