"use client";

import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { useTickerClass } from "@/hooks/useShortlist";
import { SymbolTradeCombobox } from "@/components/portfolio/SymbolTradeCombobox";
import { dayLabel, money, shares, signedMoney } from "@/components/stock/format";
import { closeTrade, type TradeRequest } from "@/components/trade/openTrade";
import { holdingsKey, previewBuy, previewSell, sellableAccounts } from "@/components/trade/tradePreview";
import { Button, Collapse, Field, Figure } from "@/components/ui/kit";
import { useSubscriptionGate } from "@/hooks/useSubscriptionGate";
import { deduplicatedProfiles, loadSavedProfiles, upsertProfile } from "@/lib/account-profiles";
import { accountKey, activeHoldingAccountNames, isCashSymbol } from "@/lib/cash-accounts";
import { isValidTicker } from "@/lib/csvPortfolio";
import { isFixedIncomeSymbol } from "@/lib/fixed-income-accounts";
import { reverseCapitalFlow, takeTradeCapitalFlow, type CapitalFlow } from "@/lib/pending-capital-flows";
import { localCalendarDay, shortlistCapacityDiagnostics } from "@/lib/ios-recommendation";
import { formatNumberMax2 } from "@/lib/numberFormat";
import { flushCurrentPortfolioSnapshotNow } from "@/lib/portfolio-snapshot-client";
import { FREE_TRACKED_STOCK_LIMIT, trackedStockLimit, trackedStockLimitMessage } from "@/lib/subscription-limits";
import { createClient } from "@/lib/supabase/client";
import { fetchTickerHydrationFromTables, type TickerHydrationPriceRow } from "@/lib/ticker-direct-hydration";
import { cn } from "@/lib/utils";
import { usePortfolioStore } from "@/store/portfolioStore";

type Side = "BUY" | "SELL";
type AccountType = "unknown" | "retirement" | "taxable";
export type SavedTrade = { text: string; undo: () => boolean };

const NEW_ACCOUNT = "__new__";
const SHARE_FRACTION_TOLERANCE = 0.000001;
const parse = (text: string) => Number.parseFloat(text.replace(/[,$\s]/g, ""));
const plainShares = (n: number) => String(Number(n.toFixed(8)));
const typeOf = (retirement: boolean | null | undefined): AccountType =>
  retirement == null ? "unknown" : retirement ? "retirement" : "taxable";

export function TradeForm({ request, onSaved }: { request: TradeRequest; onSaved: (saved: SavedTrade) => void }) {
  const [symbol, setSymbol] = useState(request.symbol?.trim().toUpperCase() ?? "");
  const [query, setQuery] = useState("");
  const allStocks = usePortfolioStore((s) => s.stocks);
  const stocks = useMemo(() => allStocks.filter((s) => !isCashSymbol(s.symbol) && !isFixedIncomeSymbol(s.symbol)), [allStocks]);
  const searchId = useId();

  if (symbol) {
    return <TradeDetails key={symbol} request={{ ...request, symbol }} onSaved={onSaved} onChangeSymbol={request.symbol ? undefined : () => setSymbol("")} />;
  }
  const bad = query.trim() && !/^[A-Z0-9 .&'-]+$/i.test(query);
  return (
    <div className="px-6 py-5">
      <label htmlFor={searchId} className="mb-1.5 block text-sm text-subtle">
        Which stock?
      </label>
      <SymbolTradeCombobox id={searchId} value={query} onChange={setQuery} onPick={setSymbol} portfolioStocks={stocks} />
      {bad ? (
        <p role="alert" className="mt-2 text-sm text-error">
          Symbols use letters, numbers, dots and dashes.
        </p>
      ) : null}
    </div>
  );
}

function TradeDetails({
  request,
  onSaved,
  onChangeSymbol,
}: {
  request: TradeRequest & { symbol: string };
  onSaved: (saved: SavedTrade) => void;
  onChangeSymbol?: () => void;
}) {
  const { symbol, lotId } = request;
  const allStocks = usePortfolioStore((s) => s.stocks);
  const lotsBySymbol = usePortfolioStore((s) => s.lotsBySymbol);
  const cashBalance = usePortfolioStore((s) => s.cashBalance);
  const fixedIncomeByAccount = usePortfolioStore((s) => s.fixedIncomeByAccount);
  const book = { stocks: allStocks, lotsBySymbol, cashBalance };
  const stock = allStocks.find((s) => s.symbol === symbol);
  const { row: found, limitError } = useNewStock(symbol, !stock);
  const tickerClass = useTickerClass();
  const last = stock?.lastPrice ?? found?.last_price ?? 0;

  const open = lotsBySymbol[symbol]?.open;
  const lot = lotId ? open?.find((l) => l.id === lotId) : undefined;
  const sellable = useMemo(() => {
    const all = sellableAccounts(lot ? [lot] : (open ?? []));
    return all.filter((a) => a.quantity > SHARE_FRACTION_TOLERANCE);
  }, [lot, open]);
  const largest = [...sellable].sort((a, b) => b.quantity - a.quantity)[0];

  const profiles = useMemo(() => {
    const saved = loadSavedProfiles();
    // A profile without a saved type takes it from the lots already in that account.
    const typeFromLots = (name: string) => {
      for (const bundle of Object.values(lotsBySymbol)) {
        for (const l of bundle.open) {
          if (l.isRetirementAccount != null && accountKey(l.account) === accountKey(name)) return l.isRetirementAccount;
        }
      }
      return null;
    };
    return deduplicatedProfiles(saved, activeHoldingAccountNames(lotsBySymbol, fixedIncomeByAccount)).map((p) => ({
      name: p.name,
      type: typeOf(p.isRetirementAccount ?? typeFromLots(p.name)),
    }));
  }, [lotsBySymbol, fixedIncomeByAccount]);

  const [side, setSide] = useState<Side>(lotId ? "SELL" : (request.side ?? "BUY"));
  const [qty, setQty] = useState(() => {
    const asked = request.quantity;
    if (!asked || !(asked > 0)) return "";
    // A suggested sale can span accounts. Start with what the largest account can cover.
    return plainShares(request.side === "SELL" && largest ? Math.min(asked, largest.quantity) : asked);
  });
  const [typedPrice, setPrice] = useState<string | null>(request.price && request.price > 0 ? request.price.toFixed(2) : null);
  const price = typedPrice ?? (last > 0 ? last.toFixed(2) : "");
  const [date, setDate] = useState(() => localCalendarDay());
  const [sellFrom, setSellFrom] = useState(largest?.name ?? "");
  const [buyIn, setBuyIn] = useState<string>(() => {
    if (profiles.length === 0) return NEW_ACCOUNT;
    const home = largest && profiles.find((p) => accountKey(p.name) === accountKey(largest.name));
    return home?.name ?? (profiles.length === 1 ? profiles[0].name : "");
  });
  const [newName, setNewName] = useState("");
  const [pickedType, setPickedType] = useState<AccountType>("unknown");
  const [error, setError] = useState<string | null>(null);

  const buying = side === "BUY";
  const enteredQty = parse(qty);
  const enteredPrice = parse(price);
  const ready = enteredQty > 0 && Number.isFinite(enteredQty) && enteredPrice > 0 && Number.isFinite(enteredPrice) && Boolean(date);
  const profile = profiles.find((p) => p.name === buyIn);
  const savedType = profile?.type ?? "unknown";
  const accountType = savedType === "unknown" ? pickedType : savedType;
  const sellAccount = sellable.find((a) => a.name === sellFrom);
  const tooMany = !buying && sellAccount && enteredQty - sellAccount.quantity > SHARE_FRACTION_TOLERANCE;
  const tooManyText = sellAccount
    ? lot
      ? `This lot has ${shares(sellAccount.quantity)}.`
      : `You have ${shares(sellAccount.quantity)} in ${sellAccount.name}.`
    : "";
  const name = stock?.name ?? found?.company_name;
  const etfWarning = useEtfWarning(symbol, buying && !stock && found?.is_etf === true);

  // The window stays clickable while it closes. A second press must not record the trade again.
  const recorded = useRef(false);
  function save(e: FormEvent) {
    e.preventDefault();
    if (recorded.current) return;
    setError(null);
    if (!ready) return setError("Enter a valid quantity, price, and date.");
    const store = usePortfolioStore.getState();
    const before = store;
    let account: string;
    takeTradeCapitalFlow();

    if (buying) {
      if (!stock && !isValidTicker(symbol)) return setError("Enter a valid symbol.");
      if (!stock && limitError) return setError(limitError);
      if (!buyIn) return setError("Choose an account.");
      if (buyIn === NEW_ACCOUNT && !newName.trim()) return setError("Enter a name for the account.");
      if (accountType === "unknown") return setError("Choose Retirement or Taxable for this account.");
      const retirement = accountType === "retirement";
      account = upsertProfile(
        buyIn === NEW_ACCOUNT ? newName.trim() : buyIn,
        retirement,
        profiles.map((p) => p.name)
      );
      if (!stock) {
        store.addStock({
          symbol,
          quantity: 0,
          averageCost: 0,
          lastPrice: last > 0 ? last : enteredPrice,
          pendingOptimization: true,
          name: name ?? undefined,
          isETF: found?.is_etf ?? undefined,
        });
      }
      store.recordTrade(symbol, "BUY", enteredQty, enteredPrice, date, { account: account || undefined, isRetirementAccount: retirement });
    } else {
      if (!sellAccount) return setError(sellable.length === 0 ? `You have no ${symbol} shares to sell.` : "Choose the account to sell from.");
      if (!sellAccount.name.trim()) return setError("Choose the account to sell from.");
      if (tooMany) return setError(tooManyText);
      account = sellAccount.name;
      if (lot) {
        store.recordSellFromLot(symbol, lot.id, enteredQty, enteredPrice, date);
      } else {
        store.recordTrade(symbol, "SELL", enteredQty, enteredPrice, date, { account });
      }
    }

    const after = usePortfolioStore.getState();
    if (after.lotsBySymbol === before.lotsBySymbol) return setError("The trade could not be saved. Check the numbers and try again.");
    recorded.current = true;
    const flow = takeTradeCapitalFlow();
    void flushCurrentPortfolioSnapshotNow(true);
    onSaved({
      text: `${buying ? "Bought" : "Sold"} ${shares(enteredQty)} of ${symbol} at ${money(enteredPrice)}`,
      undo: () => undoTo(before, after, symbol, flow),
    });
    closeTrade();
  }

  const typeNeeded = buyIn !== "" && savedType === "unknown";
  return (
    <form onSubmit={save} noValidate className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-2 pt-4">
        <div className="mb-4 flex min-h-9 items-center gap-3">
          <p className="min-w-0 flex-1 truncate text-[15px]">
            {name ? <>{name} </> : null}
            <span className={tickerClass(symbol)}>{symbol}</span>
          </p>
          {last > 0 ? <p className="text-[15px] text-subtle">Now {money(last)}</p> : null}
          {onChangeSymbol ? (
            <Button look="quiet" small onClick={onChangeSymbol} className="-mr-2">
              Change
            </Button>
          ) : null}
        </div>

        {lot ? (
          <p className="mb-5 border-y border-border py-3 text-[15px]">
            Selling from the lot bought {dayLabel(lot.purchaseDate)} at {money(lot.costBasis)}
          </p>
        ) : (
          <SideSwitch
            side={side}
            onChange={(next) => {
              setSide(next);
              setError(null);
            }}
          />
        )}

        <div className="grid grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-3">
          <Field
            label="Shares"
            inputMode="decimal"
            autoComplete="off"
            autoFocus={!request.quantity}
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            error={tooMany ? tooManyText : undefined}
            action={
              !buying && sellAccount ? (
                <TextButton onClick={() => setQty(plainShares(sellAccount.quantity))}>Sell all {formatNumberMax2(sellAccount.quantity)}</TextButton>
              ) : null
            }
          />
          <Field
            label="Price"
            inputMode="decimal"
            autoComplete="off"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            action={
              last > 0 && price !== last.toFixed(2) ? <TextButton onClick={() => setPrice(last.toFixed(2))}>Current</TextButton> : null
            }
          />
          <Field label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className="col-span-2 sm:col-span-1" />
        </div>

        <div className="mt-4">
          {buying ? (
            <>
              {profiles.length > 0 ? (
                <Choices
                  legend="Account"
                  value={buyIn}
                  onChange={(next) => {
                    setBuyIn(next);
                    setPickedType("unknown");
                    setError(null);
                  }}
                  options={[
                    ...profiles.map((p) => ({
                      value: p.name,
                      label: p.name,
                      note: p.type === "unknown" ? "Type not set" : p.type === "retirement" ? "Retirement" : "Taxable",
                    })),
                    { value: NEW_ACCOUNT, label: "New account", note: "Add one" },
                  ]}
                />
              ) : null}
              <Collapse open={buyIn === NEW_ACCOUNT}>
                <Field
                  label="Account name"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Brokerage or IRA"
                  autoComplete="off"
                  className={cn("px-px pb-1", profiles.length > 0 && "pt-4")}
                />
              </Collapse>
              <Collapse open={typeNeeded}>
                <div className="px-px pb-1 pt-4">
                  <Choices
                    legend="Account type"
                    value={pickedType}
                    onChange={(next) => {
                      setPickedType(next as AccountType);
                      setError(null);
                    }}
                    options={[
                      { value: "taxable", label: "Taxable", note: "Brokerage" },
                      { value: "retirement", label: "Retirement", note: "IRA or 401(k)" },
                    ]}
                  />
                </div>
              </Collapse>
            </>
          ) : sellable.length === 0 ? (
            <p className="border-y border-border py-4 text-[15px] text-subtle">You have no {symbol} shares to sell.</p>
          ) : (
            <>
              <Choices
                legend="Account"
                value={sellFrom}
                onChange={(next) => {
                  setSellFrom(next);
                  setError(null);
                }}
                options={sellable.map((a) => ({ value: a.name, label: a.name, note: shares(a.quantity) }))}
              />
              {lot ? null : <p className="mt-2 text-sm text-subtle">The oldest shares in the account are sold first.</p>}
              {!lot && request.side === "SELL" && request.quantity && largest && request.quantity - largest.quantity > SHARE_FRACTION_TOLERANCE ? (
                <p className="mt-1 text-sm text-gold">
                  The suggestion is {shares(request.quantity)}, spread over your accounts. Record one sale per account.
                </p>
              ) : null}
            </>
          )}
        </div>

        {buying ? (
          <BuyEffects
            effect={ready ? previewBuy(book, { symbol, qty: enteredQty, price: enteredPrice, date, account: buyIn === NEW_ACCOUNT ? newName : buyIn }) : null}
            account={buyIn === NEW_ACCOUNT ? newName.trim() : buyIn}
            note={etfWarning}
          />
        ) : sellAccount ? (
          <SellEffects
            effect={
              ready && !tooMany ? previewSell(book, { symbol, qty: enteredQty, price: enteredPrice, date, account: sellAccount.name, lotId: lot?.id }) : null
            }
          />
        ) : null}
      </div>

      <div className="shrink-0 border-t border-border px-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-4">
        {error ? (
          <p role="alert" className="mb-3 text-sm text-error">
            {error}
          </p>
        ) : null}
        <div className="flex gap-2">
          <Button onClick={closeTrade}>Cancel</Button>
          <Button type="submit" look="primary" className="flex-1" disabled={!qty.trim() || !price.trim() || (!buying && sellable.length === 0)}>
            {buying ? "Save purchase" : "Save sale"}
          </Button>
        </div>
        <p className="mt-3 text-center text-xs text-subtle">This only records it. Place the order with your broker.</p>
      </div>
    </form>
  );
}

/* ── Parts ───────────────────────────────────────────────────────────── */

function SideSwitch({ side, onChange }: { side: Side; onChange: (side: Side) => void }) {
  const reduce = useReducedMotion();
  const id = useId();
  return (
    <div role="group" aria-label="Buy or sell" className="mb-5 grid grid-cols-2 rounded-full bg-background p-1">
      {(["BUY", "SELL"] as const).map((s) => (
        <button
          key={s}
          type="button"
          aria-pressed={s === side}
          onClick={() => onChange(s)}
          className={cn(
            "relative min-h-11 rounded-full text-[15px] font-medium",
            s !== side ? "text-subtle hover:text-foreground" : s === "BUY" ? "text-lime-ink" : "text-background"
          )}
        >
          {s === side ? (
            <motion.span
              layoutId={id}
              className={cn("absolute inset-0 rounded-full transition-colors duration-200", s === "BUY" ? "bg-lime" : "bg-[color:var(--rec-sell)]")}
              transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 480, damping: 38 }}
            />
          ) : null}
          <span className="relative">{s === "BUY" ? "Buy" : "Sell"}</span>
        </button>
      ))}
    </div>
  );
}

function TextButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="-my-2 whitespace-nowrap rounded py-2 text-sm font-medium text-primary hover:underline">
      {children}
    </button>
  );
}

function Choices({
  legend,
  options,
  value,
  onChange,
}: {
  legend: string;
  options: { value: string; label: string; note: string }[];
  value: string;
  onChange: (value: string) => void;
}) {
  const group = useId();
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm text-subtle">{legend}</legend>
      <div className={cn("grid grid-cols-2 gap-2", options.length !== 2 && options.length !== 4 && "sm:grid-cols-3")}>
        {options.map((o) => (
          <label
            key={o.value}
            className="cursor-pointer rounded-[10px] border border-border-strong px-3.5 py-2 text-[15px] leading-snug transition-colors hover:border-subtle has-[:checked]:border-primary has-[:checked]:bg-primary/10 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary"
          >
            <input type="radio" name={group} className="sr-only" checked={o.value === value} onChange={() => onChange(o.value)} />
            <span className="block truncate font-medium" title={o.label}>
              {o.label}
            </span>
            <span className="block truncate text-xs text-subtle">{o.note}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Effects({ rows, children }: { rows: [label: string, value: ReactNode][]; children?: ReactNode }) {
  return (
    <div className="mt-5">
      <dl className="border-t border-border">
        {rows.map(([label, value]) => (
          <div key={label} className="flex min-h-10 items-center justify-between gap-4 border-b border-border-subtle py-1.5 text-[15px]">
            <dt className="text-subtle">{label}</dt>
            <dd className="text-right">{value}</dd>
          </div>
        ))}
      </dl>
      <div aria-live="polite" className="space-y-2 pb-2 pt-3 text-sm text-gold empty:hidden">
        {children}
      </div>
    </div>
  );
}

const DASH = <span className="text-subtle">–</span>;

function BuyEffects({ effect: e, account, note }: { effect: ReturnType<typeof previewBuy> | null; account: string; note: string | null }) {
  const short = e ? e.total - e.cashBefore : 0;
  return (
    <Effects
      rows={[
        ["Total", e ? <Figure value={e.total} format={money} /> : DASH],
        ["Shares after", e ? <Figure value={e.sharesAfter} format={formatNumberMax2} /> : DASH],
        [
          "Average price after",
          e ? (
            <>
              {e.averageBefore != null ? <span className="text-subtle">{money(e.averageBefore)} to </span> : null}
              {money(e.averageAfter)}
            </>
          ) : (
            DASH
          ),
        ],
        ["Cash left", e ? <Figure value={e.cashAfter} format={money} /> : DASH],
        ...(e?.room != null && e.room >= 0 ? [["Room left under your limit", <Figure key="r" value={e.room} format={money} />] as [string, ReactNode]] : []),
      ]}
    >
      {e?.washUntil ? (
        <p>
          You sold this stock at a loss in the last 30 days. Buying it back before {dayLabel(e.washUntil.toISOString())} may count as a wash sale.
        </p>
      ) : null}
      {e && short > 0.005 ? (
        <p>
          This costs {money(short)} more than the {money(e.cashBefore)} in cash you have recorded. Your cash will go to 0, and the rest is counted as money you added.
        </p>
      ) : e && account && e.total - e.cashInAccount > 0.005 ? (
        <p>
          {account} has {money(e.cashInAccount)} in cash. The other {money(e.total - e.cashInAccount)} comes out of your other accounts.
        </p>
      ) : null}
      {e?.room != null && e.room < 0 ? (
        <p>
          This puts you {money(-e.room)} over your {money(e.limit)} limit for this stock.
        </p>
      ) : null}
      {note ? <p>{note}</p> : null}
    </Effects>
  );
}

function SellEffects({ effect: e }: { effect: ReturnType<typeof previewSell> | null }) {
  const tax = !e
    ? DASH
    : !e.taxable
      ? "Retirement account"
      : e.sold - e.longTerm < 1e-6
        ? `Long-term, held since ${dayLabel(e.oldest ?? undefined, "month")}`
        : e.longTerm < 1e-6
          ? `Short-term, held since ${dayLabel(e.oldest ?? undefined, "month")}`
          : `${formatNumberMax2(e.longTerm)} long-term, ${formatNumberMax2(e.sold - e.longTerm)} short-term`;
  return (
    <Effects
      rows={[
        ["You get", e ? <Figure value={e.total} format={money} /> : DASH],
        ["Shares left", e ? <Figure value={e.sharesAfter} format={formatNumberMax2} /> : DASH],
        [
          e && e.gain < 0 ? "Loss on these shares" : "Gain on these shares",
          e ? <Figure value={e.gain} format={signedMoney} className={Math.abs(e.gain) < 0.005 ? "text-subtle" : e.gain > 0 ? "text-primary" : "text-loss"} /> : DASH,
        ],
        ["Tax", tax],
        ["Cash after", e ? <Figure value={e.cashAfter} format={money} /> : DASH],
      ]}
    >
      {e?.wash ? (
        <p>
          You bought {shares(e.wash.quantity)} on {dayLabel(e.wash.date, "day")}. Selling at a loss within 30 days of that may count as a wash sale.
        </p>
      ) : null}
    </Effects>
  );
}

/* ── Stocks the person does not follow yet ───────────────────────────── */

/** Price, name and fund type for a symbol outside the portfolio, plus the plan's limit on tracked stocks. */
function useNewStock(symbol: string, isNew: boolean) {
  const [row, setRow] = useState<TickerHydrationPriceRow | null>(null);
  const [account, setAccount] = useState<{ id: string; email: string | null } | null>(null);
  const tracked = usePortfolioStore((s) => s.stocks.filter((x) => !isCashSymbol(x.symbol) && !isFixedIncomeSymbol(x.symbol)).length);
  const nearLimit = isNew && tracked >= FREE_TRACKED_STOCK_LIMIT;
  const { row: plan } = useSubscriptionGate(nearLimit ? account?.id : undefined);

  useEffect(() => {
    if (!isNew) return;
    let stale = false;
    const supabase = createClient();
    void fetchTickerHydrationFromTables(supabase, [symbol])
      .then(({ prices }) => !stale && setRow(prices[symbol] ?? null))
      .catch((e) => console.warn("[trade symbol lookup]", e));
    void supabase.auth.getUser().then(({ data }) => {
      if (!stale && data.user) setAccount({ id: data.user.id, email: data.user.email ?? null });
    });
    return () => {
      stale = true;
    };
  }, [symbol, isNew]);

  const overLimit = nearLimit && tracked >= trackedStockLimit(plan ?? null, account?.email);
  return { row, limitError: overLimit ? trackedStockLimitMessage(tracked, plan ?? null, account?.email) : null };
}

/** Funds take up shortlist room. Says so when a new one would leave too little for stocks. */
function useEtfWarning(symbol: string, active: boolean): string | null {
  const s = usePortfolioStore((st) => (active ? st : null));
  if (!s?.limitWatchlistSize) return null;
  const projected = shortlistCapacityDiagnostics(s.stocks, s, { additionalETFCount: 1 });
  if (projected.targetStockSlots !== 0 && !["warning", "critical"].includes(projected.alertLevel) && !projected.isAboveETFMaximumRange) return null;
  return `${symbol} is an ETF. Adding it leaves ${projected.targetStockSlots} of ${projected.idealWatchlistSize} shortlist places for stocks.`;
}

/* ── Store corrections ───────────────────────────────────────────────── */

type Snapshot = ReturnType<typeof usePortfolioStore.getState>;

/**
 * Puts lots, cash and position back exactly as they were. The store's own `undoLastTrade` does not return
 * sold shares to their lots, and refunds cash to the default account. Refuses once anything else changed.
 */
function undoTo(before: Snapshot, after: Snapshot, symbol: string, flow: CapitalFlow | null): boolean {
  const now = usePortfolioStore.getState();
  if (holdingsKey(now) !== holdingsKey(after)) return false;
  const was = before.stocks.find((s) => s.symbol === symbol);
  if (flow) reverseCapitalFlow(flow);
  usePortfolioStore.setState({
    lotsBySymbol: before.lotsBySymbol,
    cashBalance: before.cashBalance,
    tradeJournal: before.tradeJournal,
    lastLocalMutationAt: new Date().toISOString(),
    stocks: was
      ? now.stocks.map((s) =>
          s.symbol === symbol ? { ...s, quantity: was.quantity, averageCost: was.averageCost, pendingOptimization: was.pendingOptimization } : s
        )
      : now.stocks.filter((s) => s.symbol !== symbol),
  });
  now.recalcMetrics({ shouldRecalculateLimits: false });
  void flushCurrentPortfolioSnapshotNow(true, { allowEmptyHoldings: before.stocks.length === 0 });
  return true;
}
