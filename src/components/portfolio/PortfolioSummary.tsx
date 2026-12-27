"use client";

import { motion, useReducedMotion } from "framer-motion";
import { Figure } from "@/components/ui/kit";
import { ETF_HATCH } from "@/components/dashboard/MixBar";
import { formatWholeCurrency, formatWholePercent } from "@/lib/numberFormat";
import { cn } from "@/lib/utils";

export const ALL_ACCOUNTS = "__all__";

/** Every account with its balance. Picking one narrows the whole page to it. */
export function AccountTabs({
  accounts,
  value,
  onChange,
}: {
  accounts: { id: string; name: string; value: number }[];
  value: string;
  onChange: (id: string) => void;
}) {
  const reduce = useReducedMotion();
  return (
    <div className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0">
      <div role="group" aria-label="Account" className="flex min-w-max gap-8 border-b border-border sm:gap-10">
        {accounts.map((account) => {
          const active = account.id === value;
          return (
            <button
              key={account.id}
              type="button"
              aria-pressed={active}
              onClick={(e) => {
                onChange(account.id);
                e.currentTarget.scrollIntoView({ block: "nearest", inline: "center", behavior: reduce ? "auto" : "smooth" });
              }}
              className="no-press group relative shrink-0 pb-4 text-left focus-visible:outline-offset-4"
            >
              <span className="block max-w-[14rem] truncate text-sm text-subtle">{account.name}</span>
              <span
                className={cn(
                  "mt-0.5 block text-[1.375rem] leading-7 tracking-[-0.015em] transition-colors",
                  active ? "text-foreground" : "text-subtle group-hover:text-foreground"
                )}
              >
                {formatWholeCurrency(account.value)}
              </span>
              {active ? (
                <motion.span
                  layoutId="portfolio-account"
                  className="absolute inset-x-0 -bottom-px h-0.5 bg-primary"
                  transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 480, damping: 42 }}
                />
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export type SplitPart = { label: string; value: number; color: string; hatch?: boolean };

/** One bar cut into stocks, ETFs, cash and bonds. */
export function AssetSplit({ parts }: { parts: SplitPart[] }) {
  const shown = parts.filter((part) => part.value > 0);
  const total = shown.reduce((sum, part) => sum + part.value, 0);
  if (total <= 0) return null;
  return (
    <div className="mt-7">
      <div className="grow-x flex h-2.5 gap-[3px]" aria-hidden="true">
        {shown.map((part) => (
          <span
            key={part.label}
            className="min-w-[3px] rounded-[3px] transition-[flex-grow] duration-500 ease-out"
            style={{ flex: `${part.value / total} 1 0`, background: part.color, backgroundImage: part.hatch ? ETF_HATCH : undefined }}
          />
        ))}
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-4 sm:flex sm:flex-wrap sm:gap-x-12">
        {shown.map((part) => (
          <div key={part.label}>
            <dt className="flex items-center gap-2 text-sm text-subtle">
              <span className="h-2 w-2 rounded-[2px]" style={{ background: part.color, backgroundImage: part.hatch ? ETF_HATCH : undefined }} aria-hidden="true" />
              {part.label}
            </dt>
            <dd className="mt-0.5 text-base">
              <Figure value={part.value} format={formatWholeCurrency} />{" "}
              <span className="text-subtle">{formatWholePercent((part.value / total) * 100)}</span>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
