"use client";

import { useState, type FormEvent } from "react";
import { money } from "@/components/stock/format";
import { ManualProfitTargetMark } from "@/components/stock/ManualProfitTargetMark";
import { RecommendationTreeModal } from "@/components/stock/RecommendationFlow";
import { sellTargetFor } from "@/components/stock/recommendationPaths";
import { AppModal } from "@/components/ui/AppModal";
import { Button, Collapse, Field } from "@/components/ui/kit";
import { recommendedWatchlistSize } from "@/lib/ios-recommendation";
import type { StockHolding } from "@/store/portfolioStore";

type Props = {
  open: boolean;
  onClose: () => void;
  stock: StockHolding;
  etfProfitTarget: number;
  stockProfitTarget: number;
  portfolioSize: number;
  limitWatchlistSize: boolean;
  activeStockCount: number;
  onSave: (patch: Partial<StockHolding>) => void;
};

const cents = (n: number) => String(Number(n.toFixed(2)));

export function StockStrategyModal({ open, onClose, ...rest }: Props) {
  return (
    <AppModal open={open} onClose={onClose} title={`Rules for ${rest.stock.symbol}`}>
      {open ? <RulesForm onClose={onClose} {...rest} /> : null}
    </AppModal>
  );
}

function RulesForm({
  onClose,
  stock,
  etfProfitTarget,
  stockProfitTarget,
  portfolioSize,
  limitWatchlistSize,
  activeStockCount,
  onSave,
}: Omit<Props, "open">) {
  const [shortSMA, setShortSMA] = useState(String(stock.shortSMA));
  const [dynamicFactor, setDynamicFactor] = useState(String(stock.dynamicFactor));
  const [stockLimit, setStockLimit] = useState(cents(stock.stockLimit));
  const [transactionLimit, setTransactionLimit] = useState(cents(stock.transactionLimit));
  const [targetPrice, setTargetPrice] = useState(stock.targetPrice != null ? String(stock.targetPrice) : "");
  const [limitHelp, setLimitHelp] = useState(false);
  const [treeOpen, setTreeOpen] = useState(false);
  const target = sellTargetFor(stock, etfProfitTarget, stockProfitTarget);

  function submit(e: FormEvent) {
    e.preventDefault();
    onSave({
      shortSMA: Math.max(1, Math.round(parseFloat(shortSMA) || stock.shortSMA)),
      dynamicFactor: Math.max(0, parseFloat(dynamicFactor) || stock.dynamicFactor),
      // An untouched limit keeps its exact value, not the rounded one on screen.
      stockLimit: stockLimit === cents(stock.stockLimit) ? stock.stockLimit : Math.max(0, parseFloat(stockLimit) || stock.stockLimit),
      transactionLimit:
        transactionLimit === cents(stock.transactionLimit) ? stock.transactionLimit : Math.max(0, parseFloat(transactionLimit) || stock.transactionLimit),
      targetPrice: targetPrice.trim() === "" ? undefined : Math.max(0, parseFloat(targetPrice) || 0),
      pendingOptimization: false,
    });
    onClose();
  }

  // The engine switches at 90 (`addBasis` in ios-recommendation).
  const usesAverageCost = stock.score != null && stock.score < 90;
  const places = limitWatchlistSize ? recommendedWatchlistSize(portfolioSize) : Math.max(activeStockCount, 1);
  const base = portfolioSize / places;
  // Funds get ten times a stock's limit, and more when you hold fewer funds than your minimum share.
  const concentration = base > 0 ? stock.stockLimit / base / 10 : 1;

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6 pt-4">
        <div className="grid grid-cols-1 gap-x-3 gap-y-5 sm:grid-cols-2">
          <Field
            label="Average price line (days)"
            note="The moving average that buys compare with."
            type="number"
            min={1}
            max={500}
            value={shortSMA}
            onChange={(e) => setShortSMA(e.target.value)}
          />
          <Field
            label="Add discount (%)"
            note={
              stock.score == null
                ? "How far under the moving average to add. Uses your average price once it scores below 90."
                : usesAverageCost
                  ? "How far under your average price to add, because it scores below 90."
                  : "How far under the moving average to add, because it scores 90 or higher."
            }
            type="number"
            min={0}
            step={0.5}
            value={dynamicFactor}
            onChange={(e) => setDynamicFactor(e.target.value)}
          />
          <Field
            label="Most to hold ($)"
            type="number"
            min={0}
            step={100}
            value={stockLimit}
            onChange={(e) => setStockLimit(e.target.value)}
            action={
              <button
                type="button"
                aria-expanded={limitHelp}
                onClick={() => setLimitHelp(!limitHelp)}
                className="-my-2 rounded py-2 text-sm font-medium text-primary hover:underline"
              >
                How it’s set
              </button>
            }
          />
          <Field
            label="Most per trade ($)"
            type="number"
            min={0}
            step={100}
            value={transactionLimit}
            onChange={(e) => setTransactionLimit(e.target.value)}
          />
        </div>
        <Collapse open={limitHelp}>
          <dl className="mt-4 border-t border-border text-[15px]">
            <Line label="Your portfolio">{money(portfolioSize)}</Line>
            <Line label={limitWatchlistSize ? "Split over your suggested shortlist size" : "Split over the stocks you follow"}>{places}</Line>
            <Line label="Share for one stock">{money(base)}</Line>
            <Line label={stock.isETF ? "ETFs get" : "Stocks get"}>
              {stock.isETF ? `10×${concentration > 1.01 ? ` × ${concentration.toFixed(1)}, you hold few ETFs` : ""}` : "1×"}
            </Line>
            <Line label="Limit now">{money(stock.stockLimit)}</Line>
          </dl>
        </Collapse>
        <Field
          label="Your target price (optional)"
          note="Used in place of the analyst target."
          type="number"
          min={0}
          step={0.01}
          placeholder="Use the analyst target"
          value={targetPrice}
          onChange={(e) => setTargetPrice(e.target.value)}
          className="mt-5"
        />
        <dl className="mt-6 border-t border-border text-[15px]">
          <Line label="Sells from">
            {target.price != null && target.manual ? <ManualProfitTargetMark className="mr-1.5 align-text-bottom" /> : null}
            {target.price != null ? money(target.price) : "–"} <span className="text-subtle">({target.source})</span>
          </Line>
          <Line label="Paid so far">{money(stock.quantity * stock.averageCost)}</Line>
          <Line label="Most you can build up to when averaging down">{money(2 * stock.stockLimit)}</Line>
        </dl>
        <p className="mt-4 text-sm text-subtle">RSI levels are the same for every stock. Change them in Settings.</p>
        <Button look="quiet" small onClick={() => setTreeOpen(true)} className="-ml-3.5 mt-2">
          How a recommendation is made
        </Button>
      </div>
      <div className="flex shrink-0 justify-end gap-2 border-t border-border px-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-4">
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" look="primary">
          Save rules
        </Button>
      </div>
      <RecommendationTreeModal open={treeOpen} onClose={() => setTreeOpen(false)} symbol={stock.symbol} />
    </form>
  );
}

function Line({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-10 items-center justify-between gap-4 border-b border-border-subtle py-1.5">
      <dt className="text-subtle">{label}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  );
}
