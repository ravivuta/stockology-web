"use client";

import { useEffect, useState } from "react";

const STORAGE_KEY = "stocksPmTermsAccepted";

export function readTermsAccepted(): boolean {
  if (typeof window === "undefined") return false;
  return window.localStorage.getItem(STORAGE_KEY) === "1";
}

export function TermsConsent({
  accepted,
  onChange,
}: {
  accepted: boolean;
  onChange: (accepted: boolean) => void;
}) {
  return (
    <label className="mt-6 flex items-start gap-3 text-left text-xs leading-relaxed text-zinc-300">
      <input
        type="checkbox"
        checked={accepted}
        onChange={(event) => {
          const next = event.target.checked;
          window.localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
          onChange(next);
        }}
        className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-500"
      />
      <span>
        I understand Stocks PM is not financial advice and that I can lose money. I accept the{" "}
        <a href="/terms" target="_blank" rel="noreferrer" className="font-semibold text-emerald-400 underline">
          Terms & Conditions
        </a>{" "}
        and will consult a qualified financial advisor before making investment decisions.
      </span>
    </label>
  );
}

export function useTermsAccepted() {
  const [accepted, setAccepted] = useState(false);
  useEffect(() => {
    setAccepted(readTermsAccepted());
  }, []);
  return [accepted, setAccepted] as const;
}
