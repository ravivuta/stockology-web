"use client";

import Link from "next/link";
import { Change, SectionTitle } from "@/components/ui/kit";
import { gainPct, share, useMoney } from "@/components/dashboard/amounts";
import { MixBar, segmentsOf } from "@/components/dashboard/MixBar";
import type { AccountRow } from "@/components/dashboard/usePortfolioSummary";
import { ALL_ACCOUNTS } from "@/components/portfolio/PortfolioSummary";

export function Accounts({ rows, total }: { rows: AccountRow[]; total: number }) {
  const { shown, money, signedMoney } = useMoney();
  const showBonds = rows.some((r) => r.fixedIncome > 0);
  const max = Math.max(...rows.map((r) => Math.max(r.value, r.costBasis) + Math.max(0, r.cash) + Math.max(0, r.fixedIncome)), 0.0001);
  const cell = (v: number, of: number) =>
    v > 0.005 ? (
      <>
        {shown ? <span className="block">{money(v)}</span> : null}
        <span className={shown ? "block text-xs text-subtle" : undefined}>{share(v, of)}</span>
      </>
    ) : (
      <span className="text-subtle">—</span>
    );
  const cells = rows.map((r) => {
    const sum = r.value + r.cash + r.fixedIncome;
    return {
      r,
      bar: (
        <MixBar
          className="h-3"
          max={max}
          segments={segmentsOf({
            stockPaid: r.costBasis - r.etfCostBasis,
            stockNow: r.value - r.etfValue,
            etfPaid: r.etfCostBasis,
            etfNow: r.etfValue,
            bonds: r.fixedIncome,
            cash: r.cash,
          })}
        />
      ),
      total: cell(sum, total),
      paid: cell(r.costBasis, sum),
      gain: (
        <Change value={r.value - r.costBasis}>
          {shown ? <span className="block">{signedMoney(r.value - r.costBasis)}</span> : null}
          <span className={shown ? "block text-xs" : undefined}>{gainPct(r.value, r.costBasis)}</span>
        </Change>
      ),
      bonds: cell(r.fixedIncome, sum),
      cash: cell(r.cash, sum),
    };
  });
  const portfolioUrlForAccount = (account: string) =>
    account === "Other" ? "/portfolio" : `/portfolio?account=${encodeURIComponent(account === "All accounts" ? ALL_ACCOUNTS : account)}`;

  return (
    <section>
      <SectionTitle>Accounts</SectionTitle>
      <table className="w-full text-[15px] max-md:hidden">
        <thead>
          <tr className="border-b border-border text-xs text-subtle">
            {["Account", "Mix", "Total", "Paid", "Gain", ...(showBonds ? ["Bonds and CDs"] : []), "Cash"].map((h, i) => (
              <th key={h} scope="col" className={`whitespace-nowrap pb-2.5 font-normal ${i < 2 ? "pl-0 text-left" : "pl-4 pr-0 text-right"}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {cells.map((c) => (
            <tr key={c.r.account} className="h-16 border-b border-border-subtle last:border-0">
              <th scope="row" className="max-w-[12rem] truncate pl-0 pr-6 text-left font-medium" title={c.r.account}>
                <Link href={portfolioUrlForAccount(c.r.account)} className="hover:text-foreground text-subtle">
                  {c.r.account}
                </Link>
              </th>
              <td className="w-[30%] pl-0 pr-4">{c.bar}</td>
              <td className="pl-4 pr-0 text-right">{c.total}</td>
              <td className="pl-4 pr-0 text-right">{c.paid}</td>
              <td className="pl-4 pr-0 text-right">{c.gain}</td>
              {showBonds ? <td className="pl-4 pr-0 text-right">{c.bonds}</td> : null}
              <td className="pl-4 pr-0 text-right">{c.cash}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <ul className="md:hidden">
        {cells.map((c) => (
          <li key={c.r.account} className="border-b border-border-subtle py-4 last:border-0">
            <div className="mb-3 flex items-start justify-between gap-4 text-[15px]">
              <div className="min-w-0">
                <h3 className="truncate font-medium">{c.r.account}</h3>
                <Link href={portfolioUrlForAccount(c.r.account)} className="text-sm text-subtle hover:text-foreground">
                  Open in portfolio
                </Link>
              </div>
              <div className="text-right">{c.total}</div>
            </div>
            {c.bar}
            <dl className={`mt-3 grid gap-3 text-sm ${showBonds ? "grid-cols-4" : "grid-cols-3"}`}>
              {[
                ["Paid", c.paid],
                ["Gain", c.gain],
                ...(showBonds ? [["Bonds", c.bonds]] : []),
                ["Cash", c.cash],
              ].map(([label, value]) => (
                <div key={label as string}>
                  <dt className="text-xs text-subtle">{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </section>
  );
}
