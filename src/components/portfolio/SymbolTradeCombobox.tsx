"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTickerClass } from "@/hooks/useShortlist";
import { createClient, hasSupabaseConfig } from "@/lib/supabase/client";
import { searchTickers, type TickerSearchRow } from "@/lib/search-tickers";
import { formatNumberMax2 } from "@/lib/numberFormat";
import { cn } from "@/lib/utils";
import type { StockHolding } from "@/store/portfolioStore";

type Suggestion = TickerSearchRow & { note?: string };

/** Pick a stock: your own first, then a market search, then the typed symbol as it is. */
export function SymbolTradeCombobox({
  value,
  onChange,
  onPick,
  portfolioStocks,
  id,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  onPick: (symbol: string) => void;
  portfolioStocks: StockHolding[];
  id?: string;
  className?: string;
}) {
  const ownId = useId();
  const listId = `${id ?? ownId}-listbox`;
  const [loading, setLoading] = useState(false);
  const [remote, setRemote] = useState<TickerSearchRow[]>([]);
  const tickerClass = useTickerClass();
  const [at, setAt] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const query = value.trim().toUpperCase();

  const own = useMemo(() => {
    const row = (s: StockHolding): Suggestion => ({
      symbol: s.symbol.toUpperCase(),
      company_name: s.name ?? null,
      note: s.quantity > 0 ? `${formatNumberMax2(s.quantity)} held` : "Watchlist",
    });
    if (!query) {
      return portfolioStocks
        .filter((s) => s.quantity > 0)
        .sort((a, b) => b.quantity * (b.lastPrice ?? 0) - a.quantity * (a.lastPrice ?? 0))
        .map(row);
    }
    const seen = new Set<string>();
    return portfolioStocks
      .filter((s) => s.symbol.toUpperCase().includes(query) || (s.name ?? "").toUpperCase().includes(query))
      .map(row)
      .filter((s) => !seen.has(s.symbol) && seen.add(s.symbol))
      .sort((a, b) => Number(b.symbol.startsWith(query)) - Number(a.symbol.startsWith(query)) || a.symbol.localeCompare(b.symbol));
  }, [portfolioStocks, query]);

  useEffect(() => {
    setRemote([]);
    if (!query || !hasSupabaseConfig()) {
      setLoading(false);
      return;
    }
    let stale = false;
    setLoading(true);
    const timer = setTimeout(async () => {
      const rows = await searchTickers(createClient(), query, 18).catch(() => []);
      if (stale) return;
      setRemote(rows);
      setLoading(false);
    }, 1000);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [query]);

  const mine = new Set(own.map((s) => s.symbol));
  const rows: Suggestion[] = [...own, ...remote.filter((r) => !mine.has(r.symbol))];
  if (query && !loading && rows.length === 0) rows.push({ symbol: query, company_name: "Use this symbol" });
  const current = Math.min(at, Math.max(0, rows.length - 1));

  useEffect(() => {
    list.current?.querySelector("[aria-selected='true']")?.scrollIntoView({ block: "nearest" });
  }, [current]);

  return (
    <div className={className}>
      <input
        id={id}
        role="combobox"
        aria-expanded={rows.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={rows.length ? `${listId}-${current}` : undefined}
        value={value}
        autoFocus
        onChange={(e) => {
          onChange(e.target.value.toUpperCase());
          setAt(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (rows.length) setAt((current + (e.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length);
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (rows[current]) onPick(rows[current].symbol);
          }
        }}
        placeholder="Symbol or company name"
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        className="field-input w-full"
      />
      <ul id={listId} ref={list} role="listbox" aria-label="Stocks" className="-mx-3 mt-3 h-[min(46dvh,360px)] overflow-y-auto">
        {rows.map((row, i) => (
          <li
            key={row.symbol}
            id={`${listId}-${i}`}
            role="option"
            aria-selected={i === current}
            onPointerMove={() => setAt(i)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(row.symbol)}
            className={cn("flex min-h-12 cursor-pointer items-center gap-3 rounded-[10px] px-3 text-[15px]", i === current && "bg-muted")}
          >
            <span className="w-16 shrink-0">
              <span className={tickerClass(row.symbol)}>{row.symbol}</span>
            </span>
            <span className="min-w-0 flex-1 truncate text-subtle">{row.company_name}</span>
            {row.note ? <span className="shrink-0 text-sm text-subtle">{row.note}</span> : null}
          </li>
        ))}
        {loading ? <li className="px-3 py-3 text-sm text-subtle">Searching the market…</li> : null}
      </ul>
    </div>
  );
}
