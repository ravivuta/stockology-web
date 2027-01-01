"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { StockHolding } from "@/store/portfolioStore";
import { Chevron, Collapse, SectionTitle } from "@/components/ui/kit";
import { useMoney } from "@/components/dashboard/amounts";
import { useShortlist } from "@/hooks/useShortlist";
import { moveOf, startMove, type Move } from "@/components/dashboard/moves";
import { compareRecommendationOrder } from "@/lib/recommendation-list-sort";

const MAX_VISIBLE = 4;

function MoveRow({ stock, move, ticker, i }: { stock: StockHolding; move: Move; ticker: string; i: number }) {
  const { shown, money } = useMoney();
  const cost = (move.quantity ?? 0) * (stock.lastPrice ?? 0);
  return (
    <li className="rise flex gap-1 border-b border-border-subtle last:border-0" style={{ "--i": i } as React.CSSProperties}>
      <Link
        href={`/stock/${encodeURIComponent(stock.symbol)}`}
        title={stock.recommendation?.comments}
        className="group min-w-0 flex-1 rounded-lg py-3.5"
      >
        <span className="flex min-w-0 items-baseline gap-1.5 text-[15px]">
          <span className={`font-semibold ${move.ink}`}>{move.verb}</span>
          <span className={`leading-tight ${ticker}`}>{stock.symbol}</span>
          <span className="truncate decoration-border-strong underline-offset-4 group-hover:underline">{stock.name}</span>
        </span>
        <span className="mt-0.5 line-clamp-3 text-sm text-subtle">{move.reason}</span>
      </Link>
      <button
        type="button"
        onClick={() => startMove(stock, move)}
        title="Record this trade"
        aria-label={`Record this trade: ${move.verb} ${move.size} ${stock.symbol}`}
        className="-mr-3 min-w-[7rem] shrink-0 self-start rounded-lg px-3 py-3.5 text-right hover:bg-muted"
      >
        <span className="block whitespace-nowrap text-[15px] font-medium underline decoration-border-strong underline-offset-4">
          {move.size ? `${move.size} ${move.size === "1" ? "share" : "shares"}` : "Record trade"}
        </span>
        {shown && cost > 0 ? <span className="mt-0.5 block whitespace-nowrap text-sm text-subtle">about {money(cost)}</span> : null}
      </button>
    </li>
  );
}

export function NextMoves({ stocks, refreshing }: { stocks: StockHolding[]; refreshing: boolean }) {
  const [open, setOpen] = useState(false);
  const { tickerClass } = useShortlist();
  const { items, destination } = useMemo(() => {
    const all = stocks
      .flatMap((stock) => {
        const move = moveOf(stock);
        return move ? [{ stock, move }] : [];
      })
      .sort((a, b) => compareRecommendationOrder(a.stock, b.stock));
    return { items: all, destination: all.length > 0 && all.every((r) => r.stock.quantity > 0) ? "/portfolio" : "/watchlist" };
  }, [stocks]);
  const rest = items.slice(MAX_VISIBLE);

  return (
    <section>
      <SectionTitle
        note={items.length || null}
        action={
          items.length > 0 ? (
            <Link href={destination} className="inline-flex min-h-11 items-center text-sm text-subtle hover:text-foreground">
              See all
            </Link>
          ) : null
        }
      >
        Next moves
      </SectionTitle>
      {items.length === 0 ? (
        <p className="py-3 text-[15px] text-subtle" role="status">
          {refreshing ? "Refreshing recommendations…" : "Nothing to do. Every stock says wait."}
        </p>
      ) : (
        <ul className="-mt-2">
          {items.slice(0, MAX_VISIBLE).map(({ stock, move }, i) => (
            <MoveRow key={stock.symbol} stock={stock} move={move} ticker={tickerClass(stock)} i={i} />
          ))}
        </ul>
      )}
      {rest.length > 0 ? (
        <>
          <Collapse open={open}>
            <ul className="border-t border-border-subtle">
              {rest.map(({ stock, move }, i) => (
                <MoveRow key={stock.symbol} stock={stock} move={move} ticker={tickerClass(stock)} i={i} />
              ))}
            </ul>
          </Collapse>
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            className="inline-flex min-h-11 items-center gap-1.5 text-sm text-subtle hover:text-foreground"
          >
            {open ? "Show fewer" : `Show ${rest.length} more`}
            <Chevron open={open} />
          </button>
        </>
      ) : null}
    </section>
  );
}
