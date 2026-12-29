"use client";

import { useState, type FormEvent } from "react";
import { dayLabel, money, shares, signedMoney } from "@/components/stock/format";
import { openTrade } from "@/components/trade/openTrade";
import { AppModal } from "@/components/ui/AppModal";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { Button, Change, Field, SectionTitle, Segmented } from "@/components/ui/kit";
import { formatNumberMax2 } from "@/lib/numberFormat";
import { flushCurrentPortfolioSnapshotNow } from "@/lib/portfolio-snapshot-client";
import { usePortfolioStore, type SoldLot, type TradeLot } from "@/store/portfolioStore";

const FIRST_ROWS = 6;
const GRID = "sm:grid sm:grid-cols-[minmax(0,1.1fr)_minmax(0,1.3fr)_5rem_7rem_8rem_8.5rem] sm:items-center sm:gap-4";
const parse = (text: string) => Number.parseFloat(text.replace(/[,$\s]/g, ""));

export function StockLots({ symbol, open, sold, price }: { symbol: string; open: TradeLot[]; sold: SoldLot[]; price: number }) {
  const [tab, setTab] = useState<"open" | "sold">(open.length === 0 && sold.length > 0 ? "sold" : "open");
  const [all, setAll] = useState(false);
  const [editing, setEditing] = useState<TradeLot | null>(null);
  const rows = tab === "open" ? open.length : sold.length;
  const shown = all ? rows : FIRST_ROWS;

  return (
    <section>
      <SectionTitle
        action={
          <Segmented
            label="Which lots"
            value={tab}
            onChange={(next) => {
              setTab(next);
              setAll(false);
            }}
            options={[
              { value: "open", label: `Open ${open.length}` },
              { value: "sold", label: `Sold ${sold.length}` },
            ]}
          />
        }
      >
        Your lots
      </SectionTitle>

      {rows === 0 ? (
        <p className="border-y border-border py-6 text-[15px] text-subtle">
          {tab === "open" ? `You don’t have any ${symbol} lots. Record a buy and it shows up here.` : `No recent ${symbol} sales.`}
        </p>
      ) : (
        <div role="table" aria-label={tab === "open" ? "Open lots" : "Sold lots"} className="border-b border-border">
          <div role="row" className={`hidden border-b border-border pb-2 text-xs text-subtle ${GRID}`}>
            <span role="columnheader">{tab === "open" ? "Bought" : "Sold"}</span>
            <span role="columnheader">Account</span>
            <span role="columnheader" className="text-right">Shares</span>
            <span role="columnheader" className="text-right">{tab === "open" ? "Paid each" : "Sold at"}</span>
            <span role="columnheader" className="text-right">Gain</span>
            <span role="columnheader" className="sr-only">Actions</span>
          </div>
          {tab === "open"
            ? open.slice(0, shown).map((lot, i) => {
                const gain = price > 0 ? lot.quantity * (price - lot.costBasis) : null;
                return (
                  <Row
                    key={lot.id}
                    i={i}
                    date={dayLabel(lot.purchaseDate)}
                    account={lot.account?.trim() || "No account"}
                    quantity={lot.quantity}
                    price={lot.costBasis}
                    gain={gain}
                    actions={
                      <>
                        <Button look="quiet" small onClick={() => setEditing(lot)} aria-label={`Edit the lot bought ${dayLabel(lot.purchaseDate)}`} className="min-h-11 sm:min-h-9">
                          Edit
                        </Button>
                        <Button
                          look="quiet"
                          small
                          onClick={() => openTrade({ symbol, side: "SELL", lotId: lot.id })}
                          aria-label={`Sell from the lot bought ${dayLabel(lot.purchaseDate)}`}
                          className="-mr-3.5 min-h-11 sm:min-h-9"
                        >
                          Sell
                        </Button>
                      </>
                    }
                  />
                );
              })
            : sold.slice(0, shown).map((lot, i) => (
                <Row
                  key={`${lot.saleDate}-${lot.quantity}-${lot.salePrice}-${i}`}
                  i={i}
                  date={dayLabel(lot.saleDate)}
                  account={lot.account?.trim() || "No account"}
                  quantity={lot.quantity}
                  price={lot.salePrice}
                  gain={lot.realizedGainLoss}
                />
              ))}
        </div>
      )}
      {rows > FIRST_ROWS ? (
        <Button look="quiet" small onClick={() => setAll(!all)} className="-ml-3.5 mt-2">
          {all ? "Show fewer" : `Show all ${rows}`}
        </Button>
      ) : null}

      <AppModal open={editing != null} onClose={() => setEditing(null)} title="Edit lot">
        {editing ? <LotForm key={editing.id} symbol={symbol} lot={editing} onDone={() => setEditing(null)} /> : null}
      </AppModal>
    </section>
  );
}

function Row({
  i,
  date,
  account,
  quantity,
  price,
  gain,
  actions,
}: {
  i: number;
  date: string;
  account: string;
  quantity: number;
  price: number;
  gain: number | null;
  actions?: React.ReactNode;
}) {
  return (
    <div
      role="row"
      className={`rise grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-0.5 border-t border-border-subtle py-3 text-[15px] first-of-type:border-t-0 sm:py-2 ${GRID}`}
      style={{ "--i": Math.min(i, 14) } as React.CSSProperties}
    >
      <span role="cell">{date}</span>
      <span role="cell" className="order-3 truncate text-sm text-subtle sm:order-none sm:text-[15px]" title={account}>
        {account}
      </span>
      <span role="cell" className="order-4 text-right text-sm text-subtle sm:order-none sm:text-[15px] sm:text-foreground">
        {formatNumberMax2(quantity)}
        <span className="sm:hidden">
          {" "}
          at {money(price)}
        </span>
      </span>
      <span role="cell" className="hidden text-right sm:block">
        {money(price)}
      </span>
      <span role="cell" className="order-2 text-right sm:order-none">
        <Change value={gain}>{gain == null ? "–" : signedMoney(gain)}</Change>
      </span>
      <span role="cell" className={actions ? "order-5 col-span-2 -ml-3.5 flex sm:order-none sm:col-span-1 sm:ml-0 sm:justify-end" : "hidden sm:block"}>
        {actions}
      </span>
    </div>
  );
}

function LotForm({ symbol, lot, onDone }: { symbol: string; lot: TradeLot; onDone: () => void }) {
  const editOpenLot = usePortfolioStore((s) => s.editOpenLot);
  const removeOpenLot = usePortfolioStore((s) => s.removeOpenLot);
  const parsedDate = Date.parse(lot.purchaseDate);
  const [date, setDate] = useState(Number.isFinite(parsedDate) ? new Date(parsedDate).toISOString().slice(0, 10) : "");
  const [quantity, setQuantity] = useState(String(Number(lot.quantity.toFixed(8))));
  const [price, setPrice] = useState(String(Number(lot.costBasis.toFixed(4))));
  const [account, setAccount] = useState(lot.account?.trim() || "");
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const nextQuantity = parse(quantity);
  const nextPrice = parse(price);
  const valid = Boolean(date) && Number.isFinite(nextQuantity) && nextQuantity > 0 && Number.isFinite(nextPrice) && nextPrice > 0;
  const total = valid ? nextQuantity * nextPrice : null;
  const cash = total != null ? lot.quantity * lot.costBasis - total : 0;

  function save(e: FormEvent) {
    e.preventDefault();
    if (!valid) return setError("Enter a valid quantity, price, and date.");
    if (!account.trim()) return setError("Account is required.");
    editOpenLot(symbol, lot.id, {
      purchaseDate: date,
      quantity: nextQuantity,
      costBasis: nextPrice,
      account: account.trim(),
      isRetirementAccount: lot.isRetirementAccount ?? null,
    });
    void flushCurrentPortfolioSnapshotNow(true);
    onDone();
  }

  return (
    <form onSubmit={save} noValidate className="min-h-0 overflow-y-auto px-6 pb-6 pt-4">
      <div className="grid grid-cols-2 gap-x-3 gap-y-4">
        <Field label="Shares" inputMode="decimal" autoComplete="off" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
        <Field label="Price per share" inputMode="decimal" autoComplete="off" value={price} onChange={(e) => setPrice(e.target.value)} />
        <Field label="Date bought" type="date" value={date} onChange={(e) => setDate(e.target.value)} className="col-span-2" />
        <Field label="Account" autoComplete="off" value={account} onChange={(e) => setAccount(e.target.value)} className="col-span-2" />
      </div>
      <dl className="mt-5 border-t border-border text-[15px]">
        {[
          ["Account type", lot.isRetirementAccount == null ? "Not set" : lot.isRetirementAccount ? "Retirement" : "Taxable"],
          ["Total paid", total != null ? money(total) : "–"],
        ].map(([label, value]) => (
          <div key={label} className="flex min-h-10 items-center justify-between gap-4 border-b border-border-subtle py-1.5">
            <dt className="text-subtle">{label}</dt>
            <dd className="truncate">{value}</dd>
          </div>
        ))}
      </dl>
      {Math.abs(cash) >= 0.005 ? (
        <p className="mt-3 text-sm text-gold">
          Saving {cash > 0 ? "adds" : "takes"} {money(Math.abs(cash))} {cash > 0 ? "to" : "from"} your cash to match the new total.
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-3 text-sm text-error">
          {error}
        </p>
      ) : null}
      <div className="mt-6 flex flex-wrap gap-2">
        <Button look="danger" onClick={() => setRemoving(true)} className="mr-auto">
          Remove lot
        </Button>
        <Button onClick={onDone}>Cancel</Button>
        <Button type="submit" look="primary">
          Save lot
        </Button>
      </div>
      <ConfirmModal
        open={removing}
        onClose={() => setRemoving(false)}
        onConfirm={() => {
          removeOpenLot(symbol, lot.id);
          void flushCurrentPortfolioSnapshotNow(true);
          onDone();
        }}
        title="Remove this lot?"
        description={`This removes ${shares(lot.quantity)} of ${symbol} bought ${dayLabel(lot.purchaseDate)}. Its current value goes back to cash in that account. To record the price you got, sell the shares instead. You can’t undo this.`}
        confirmLabel="Remove lot"
        variant="danger"
      />
    </form>
  );
}
