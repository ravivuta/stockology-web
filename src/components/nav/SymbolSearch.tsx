"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { isCashSymbol } from "@/lib/cash-accounts";
import { formatCurrency } from "@/lib/numberFormat";
import { cn } from "@/lib/utils";
import { usePortfolioStore } from "@/store/portfolioStore";

/** Finds a stock by symbol or name. Enter opens any valid symbol, saved or not. Press / to focus. */
export function SymbolSearch({ autoFocus, onDone, className }: { autoFocus?: boolean; onDone?: () => void; className?: string }) {
  const router = useRouter();
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const stocks = usePortfolioStore((s) => s.stocks);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const typed = query.trim().toUpperCase();

  const matches = useMemo(() => {
    if (!typed) return [];
    const found = stocks
      .filter((s) => !isCashSymbol(s.symbol) && (s.symbol.includes(typed) || (s.name ?? "").toUpperCase().includes(typed)))
      .sort((a, b) => Number(b.symbol.startsWith(typed)) - Number(a.symbol.startsWith(typed)) || a.symbol.localeCompare(b.symbol))
      .slice(0, 7)
      .map((s) => ({ symbol: s.symbol, name: s.name ?? "", price: s.lastPrice }));
    if (/^[A-Z][A-Z0-9.-]{0,9}$/.test(typed) && !found.some((s) => s.symbol === typed)) {
      found.push({ symbol: typed, name: "Look up this symbol", price: undefined });
    }
    return found;
  }, [stocks, typed]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.key !== "/" || e.metaKey || e.ctrlKey || el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
      if (!input.current?.offsetParent) return;
      e.preventDefault();
      input.current.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const go = (symbol: string) => {
    setQuery("");
    setOpen(false);
    input.current?.blur();
    onDone?.();
    router.push(`/stock/${encodeURIComponent(symbol)}`);
  };
  const shown = open && matches.length > 0;

  return (
    <div className={cn("relative", className)}>
      <Search aria-hidden="true" className="pointer-events-none absolute left-4 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-subtle" strokeWidth={1.75} />
      <input
        ref={input}
        role="combobox"
        aria-label="Search a symbol"
        aria-expanded={shown}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={shown ? `${listId}-${at}` : undefined}
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        autoFocus={autoFocus}
        placeholder="Search a symbol"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setAt(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            setQuery("");
            input.current?.blur();
            onDone?.();
          } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (matches.length) setAt((at + (e.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length);
          } else if (e.key === "Enter" && matches[at]) {
            e.preventDefault();
            go(matches[at].symbol);
          }
        }}
        className="h-11 w-full rounded-full border border-transparent bg-surface pl-11 pr-4 text-[15px] text-foreground placeholder:text-subtle hover:border-border-strong focus:border-primary focus:outline-none"
      />
      {shown ? (
        <ul id={listId} role="listbox" className="page-in absolute inset-x-0 top-[calc(100%+8px)] z-50 overflow-hidden rounded-2xl border border-border-strong bg-elevated p-1.5 shadow-pop">
          {matches.map((m, i) => (
            <li
              key={m.symbol}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === at}
              onPointerMove={() => setAt(i)}
              onMouseDown={(e) => {
                e.preventDefault();
                go(m.symbol);
              }}
              className={cn("flex min-h-11 cursor-pointer items-center gap-3 rounded-[10px] px-3 text-[15px]", i === at && "bg-muted")}
            >
              <span className="w-16 shrink-0 font-semibold">{m.symbol}</span>
              <span className="min-w-0 flex-1 truncate text-subtle">{m.name}</span>
              {m.price ? <span className="text-sm">{formatCurrency(m.price)}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
