"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { TransitionLink } from "@/components/TransitionLink";
import { GoogleOAuthButton } from "@/components/auth/GoogleOAuthButton";
import { TermsConsent, useTermsAccepted } from "@/components/auth/TermsConsent";
import { useShellRouteTransition } from "@/components/LandingViewTransition";
import { Collapse } from "@/components/ui/kit";
import { googleOAuthSignInOptions } from "@/lib/auth/googleOAuth";
import { safeQueryMessage } from "@/lib/safe-query-message";
import { createClient, hasSupabaseConfig } from "@/lib/supabase/client";

/** Sign-in and signup are the same Google flow with different words. */
export function AuthForm({
  title,
  children,
  noun,
  consentError,
  failed,
  nextPath,
  note,
  swap,
}: {
  title: string;
  children: ReactNode;
  noun: "sign-in" | "sign-up";
  consentError: string;
  failed: string;
  nextPath?: string;
  note: ReactNode;
  swap: { text: string; href: string; label: string };
}) {
  const { replaceWithTransition } = useShellRouteTransition();
  const searchParams = useSearchParams();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [acceptedTerms, setAcceptedTerms] = useTermsAccepted();
  const consent = useRef<HTMLInputElement>(null);
  const cloudAuthReady = hasSupabaseConfig();

  useEffect(() => {
    const q = safeQueryMessage(searchParams.get("error"));
    if (q) setError(q);
  }, [searchParams]);

  useEffect(() => {
    if (!cloudAuthReady) return;
    let cancelled = false;
    void createClient()
      .auth.getSession()
      .then(({ data }) => {
        if (cancelled) return;
        if (data.session) replaceWithTransition("/dashboard");
      });
    return () => {
      cancelled = true;
    };
  }, [cloudAuthReady, replaceWithTransition]);

  async function onGoogle() {
    setError(null);
    if (!cloudAuthReady) {
      setError(`Google ${noun} is disabled until a valid Supabase URL and anon key are set in .env.local.`);
      return;
    }
    if (!acceptedTerms) {
      setError(consentError);
      consent.current?.focus();
      return;
    }
    setLoading(true);
    try {
      const supabase = createClient();
      const { data, error: err } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: googleOAuthSignInOptions(window.location.origin, nextPath),
      });
      if (err) throw err;
      if (data?.url) {
        window.location.assign(data.url);
        return;
      }
      throw new Error(`Couldn’t start ${noun}. Try again or contact support.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : failed);
      setLoading(false);
    }
  }

  return (
    <div className="page-in">
      <h1 className="text-[2.5rem] leading-[1.1] tracking-[-0.03em] sm:text-[2.75rem]">{title}</h1>
      <div className="mt-4 space-y-2 text-[17px] leading-relaxed text-subtle">{children}</div>

      {!cloudAuthReady ? (
        <p className="mt-6 border-l border-gold pl-4 text-sm text-subtle">
          Google {noun} isn’t configured for this local app. Set a valid Supabase URL and anon key in{" "}
          <code className="font-mono text-foreground">.env.local</code>.
        </p>
      ) : null}

      <div className="mt-8">
        <TermsConsent
          inputRef={consent}
          accepted={acceptedTerms}
          onChange={(next) => {
            setAcceptedTerms(next);
            if (next) setError((shown) => (shown === consentError ? null : shown));
          }}
        />
      </div>

      <div role="alert">
        <Collapse open={error !== null}>
          <p className="pt-4 text-[15px] text-error">{error}</p>
        </Collapse>
      </div>

      <div className="mt-6">
        <GoogleOAuthButton
          loading={loading}
          disabled={!cloudAuthReady}
          onClick={onGoogle}
          label={cloudAuthReady ? "Continue with Google" : `Google ${noun} unavailable`}
        />
      </div>

      <p className="mt-5 text-sm text-subtle">{note}</p>

      <div className="mt-8 flex flex-wrap items-center justify-between gap-x-6 border-t border-border pt-3 text-[15px]">
        <p className="text-subtle">
          {swap.text}{" "}
          <TransitionLink href={swap.href} prefetch={false} className="inline-flex min-h-11 items-center font-medium text-primary underline-offset-4 hover:underline">
            {swap.label}
          </TransitionLink>
        </p>
        <TransitionLink href="/" prefetch={false} className="inline-flex min-h-11 items-center text-subtle underline-offset-4 hover:text-foreground hover:underline">
          Back to home
        </TransitionLink>
      </div>
    </div>
  );
}
