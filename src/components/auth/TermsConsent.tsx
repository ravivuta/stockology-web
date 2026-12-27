"use client";

import { useEffect, useState, type Ref } from "react";
import { Check } from "lucide-react";

const STORAGE_KEY = "stocksPmTermsAccepted";

export function readTermsAccepted(): boolean {
  if (typeof window === "undefined") return false;
  return window.localStorage.getItem(STORAGE_KEY) === "1";
}

export function TermsConsent({
  accepted,
  onChange,
  inputRef,
}: {
  accepted: boolean;
  onChange: (accepted: boolean) => void;
  inputRef?: Ref<HTMLInputElement>;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3 text-sm text-subtle">
      <input
        ref={inputRef}
        type="checkbox"
        checked={accepted}
        onChange={(event) => {
          const next = event.target.checked;
          window.localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
          onChange(next);
        }}
        className="peer mt-px h-5 w-5 shrink-0 cursor-pointer appearance-none rounded-[5px] border border-subtle checked:border-lime checked:bg-lime"
      />
      <Check aria-hidden="true" strokeWidth={3} className="pointer-events-none -ml-8 mr-1 mt-[3px] h-4 w-4 shrink-0 translate-x-[2px] text-lime-ink opacity-0 peer-checked:opacity-100" />
      <span>
        I understand Stocks PM is not financial advice and that I can lose money. I accept the{" "}
        <a href="/terms" target="_blank" rel="noreferrer" className="font-medium text-foreground underline decoration-border-strong underline-offset-4 hover:decoration-foreground">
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
