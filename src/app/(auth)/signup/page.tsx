import { Suspense } from "react";
import { AuthForm } from "@/components/auth/AuthForm";
import { AuthSignupPageSkeleton } from "@/components/route-loading/skeletons";

export default function SignupPage() {
  return (
    <Suspense fallback={<AuthSignupPageSkeleton />}>
      <AuthForm
        title="Create your account"
        noun="sign-up"
        consentError="Accept the Terms & Conditions before creating an account."
        failed="Sign up failed"
        nextPath="/dashboard"
        note="Already use Stocks PM on your phone? Pick the same Google account and your portfolio can line up automatically."
        swap={{ text: "Have an account?", href: "/login", label: "Sign in" }}
      >
        <p>
          Free to use, no credit card. Subscribe from Settings if you want the premium features.
        </p>
      </AuthForm>
    </Suspense>
  );
}
