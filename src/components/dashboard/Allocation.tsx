"use client";

import { useState } from "react";
import { Pencil } from "lucide-react";
import { formatWholePercent } from "@/lib/numberFormat";
import { Change, IconButton, SectionTitle } from "@/components/ui/kit";
import { cn } from "@/lib/utils";
import { gainPct, share, useMoney } from "@/components/dashboard/amounts";
import { MixBar, segmentsOf, Swatch, type MixRow, type Segment } from "@/components/dashboard/MixBar";
import { CashAccountsEditor } from "@/components/dashboard/CashAccountsEditor";
import { FixedIncomeAccountsEditor } from "@/components/dashboard/FixedIncomeAccountsEditor";
import type { usePortfolioSummary } from "@/components/dashboard/usePortfolioSummary";

type Row = {
  key: MixRow | "equities" | "total";
  label: string;
  paid: number;
  now: number;
  /** Null for money that does not gain or lose here. */
  gain: string | null;
  onEdit?: () => void;
};

/** What was paid, what it is worth, and how it splits. Pointing at the bar or a row links the two. */
export function Allocation({ summary: s }: { summary: ReturnType<typeof usePortfolioSummary> }) {
  const { shown, money, signedMoney } = useMoney();
  const [active, setActive] = useState<Segment | null>(null);
  const [activeRow, setActiveRow] = useState<Row["key"] | null>(null);
  const [editing, setEditing] = useState<"cash" | "bonds" | null>(null);

  const segments = segmentsOf({
    stockPaid: s.stockCostBasisOnly,
    stockNow: s.stockValueOnly,
    etfPaid: s.etfCostBasis,
    etfNow: s.etfValue,
    bonds: s.fixedIncomeValue,
    cash: s.cash,
  });
  const barTotal = segments.reduce((a, x) => a + x.value, 0);
  const inRow = (seg: Segment, row: Row["key"]) => seg.row === row || row === "total" || (row === "equities" && (seg.row === "stocks" || seg.row === "etf"));
  const lit = active ? (x: Segment) => x.key === active.key : activeRow ? (x: Segment) => inRow(x, activeRow) : undefined;

  const rows: Row[] = [
    { key: "stocks", label: "Stocks", paid: s.stockCostBasisOnly, now: s.stockValueOnly, gain: gainPct(s.stockValueOnly, s.stockCostBasisOnly) },
    { key: "etf", label: "ETFs", paid: s.etfCostBasis, now: s.etfValue, gain: gainPct(s.etfValue, s.etfCostBasis) },
    { key: "equities", label: "All equities", paid: s.holdingsCostBasis, now: s.holdingsValue, gain: formatWholePercent(s.holdingsPnLPctVsInvested, true) },
    { key: "bonds", label: "Bonds and CDs", paid: s.fixedIncomeValue, now: s.fixedIncomeValue, gain: null, onEdit: () => setEditing("bonds") },
    { key: "cash", label: "Cash", paid: s.cash, now: s.cash, gain: null, onEdit: () => setEditing("cash") },
    { key: "total", label: "Total", paid: s.totalInvested, now: s.totalBalance, gain: formatWholePercent(s.totalPnLPct, true) },
  ];
  const swatch: Partial<Record<Row["key"], React.ReactNode>> = {
    stocks: <Swatch color="var(--home-chart-cost-line)" />,
    etf: <Swatch color="var(--home-chart-cost-line)" hatch />,
    bonds: <Swatch color="var(--home-chart-fixed-line)" />,
    cash: <Swatch color="var(--home-chart-cash-line)" />,
  };
  const amount = (v: number, of: number) => (
    <>
      {shown ? <span>{money(v)}</span> : null}
      <span className={cn("inline-block min-w-[3.25rem] text-right", shown && "text-subtle")}>{share(v, of)}</span>
    </>
  );

  return (
    <section>
      <SectionTitle>Portfolio split by asset class</SectionTitle>
      <MixBar segments={segments} className={cn("h-4 cursor-crosshair", barTotal <= 0 && "hidden")} active={lit} onActive={setActive} />
      <p className={cn("mt-3 flex min-h-[1.4rem] flex-wrap items-center gap-x-5 gap-y-1 text-sm text-subtle", barTotal <= 0 && "hidden")} aria-hidden="true">
        {active ? (
          <span className="text-foreground">
            {active.label}: {shown ? `${money(active.value)}, ` : ""}
            {formatWholePercent((active.value / barTotal) * 100)}
          </span>
        ) : (
          <>
            <span className="inline-flex items-center gap-2">
              <Swatch color="var(--home-chart-cost-line)" /> What you paid
            </span>
            {segments.some((x) => x.key.endsWith("gain")) ? (
              <span className="inline-flex items-center gap-2">
                <Swatch color="var(--chart-you)" /> Gain
              </span>
            ) : null}
            {segments.some((x) => x.key.endsWith("loss")) ? (
              <span className="inline-flex items-center gap-2">
                <Swatch color="var(--chart-loss)" /> Loss
              </span>
            ) : null}
            {s.etfValue > 0 ? <span>Striped is ETFs</span> : null}
          </>
        )}
      </p>

      <table className="mt-4 w-full text-[15px]">
        <thead>
          <tr className="border-b border-border text-xs text-subtle">
            <th scope="col" className="pb-2.5 pl-0 text-left font-normal">
              <span className="sr-only">Kind</span>
            </th>
            <th scope="col" className="pb-2.5 text-right font-normal max-sm:hidden">
              Paid
            </th>
            <th scope="col" className="pb-2.5 text-right font-normal">
              Worth now
            </th>
            <th scope="col" className="pb-2.5 text-right font-normal max-sm:hidden">
              Gain
            </th>
            <th scope="col" className="w-12 pb-2.5">
              <span className="sr-only">Edit</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const gain = r.gain ? (
              <Change value={r.now - r.paid}>
                {shown ? `${signedMoney(r.now - r.paid)} ` : ""}
                <span className={cn("text-right sm:inline-block sm:min-w-[4rem]")}>{r.gain}</span>
              </Change>
            ) : null;
            return (
              <tr
                key={r.key}
                onPointerEnter={() => setActiveRow(r.key)}
                onPointerLeave={() => setActiveRow(null)}
                className={cn(
                  "h-[52px] border-b border-border-subtle last:border-0 hover:bg-row-hover",
                  r.key === "total" && "border-t border-t-border font-medium",
                  active && inRow(active, r.key) && r.key === active.row && "bg-row-hover"
                )}
              >
                <th scope="row" className={cn("py-2 pl-0 text-left", r.key !== "total" && "font-normal")}>
                  <span className="flex items-center gap-2.5">
                    {swatch[r.key] ?? null}
                    {r.label}
                  </span>
                  {r.gain ? (
                    <span className="mt-0.5 block text-sm font-normal text-subtle sm:hidden">
                      Paid {shown ? `${money(r.paid)}, ` : ""}
                      {share(r.paid, s.totalInvested)}
                    </span>
                  ) : null}
                </th>
                <td className="whitespace-nowrap text-right max-sm:hidden">{amount(r.paid, s.totalInvested)}</td>
                <td className="whitespace-nowrap text-right">
                  {amount(r.now, s.totalBalance)}
                  {gain ? <span className="mt-0.5 block text-sm font-normal sm:hidden">{gain}</span> : null}
                </td>
                <td className="whitespace-nowrap text-right max-sm:hidden">{gain}</td>
                <td className="w-12 pr-0 text-right">
                  {r.onEdit ? (
                    <IconButton label={r.key === "cash" ? "Edit cash" : "Edit bonds and CDs"} onClick={r.onEdit} className="-mr-3">
                      <Pencil className="h-[18px] w-[18px]" strokeWidth={1.75} />
                    </IconButton>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <CashAccountsEditor open={editing === "cash"} onClose={() => setEditing(null)} />
      <FixedIncomeAccountsEditor open={editing === "bonds"} onClose={() => setEditing(null)} />
    </section>
  );
}
