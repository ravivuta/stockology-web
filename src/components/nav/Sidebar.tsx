"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion, useReducedMotion } from "framer-motion";
import { CircleHelp, LogOut, Settings2, type LucideIcon } from "lucide-react";
import { useMemo } from "react";
import { BrandMark } from "@/components/landing/BrandMark";
import { NAV_ITEMS } from "@/components/nav/navItems";
import { useSignOut } from "@/components/nav/useSignOut";
import { Change, Figure, IconButton } from "@/components/ui/kit";
import { normalizeAppPathname } from "@/lib/base-path";
import { isCashSymbol } from "@/lib/cash-accounts";
import { isFixedIncomeSymbol } from "@/lib/fixed-income-accounts";
import { formatCurrency, formatNumberMax2, formatPercent, formatWholeCurrency } from "@/lib/numberFormat";
import { cn } from "@/lib/utils";
import { usePortfolioStore } from "@/store/portfolioStore";

export type SidebarProps = { userDisplayName: string; userEmail: string; planLabel: string };

function formatSidebarMoney(value: number, signed = false): string {
  if (!Number.isFinite(value)) return "—";
  const sign = signed ? (value >= 0 ? "+" : "−") : value < 0 ? "−" : "";
  const abs = Math.abs(value);
  if (abs < 1000) return `${sign}${formatWholeCurrency(abs)}`;
  const units = [
    { size: 1_000_000_000, suffix: "b" },
    { size: 1_000_000, suffix: "m" },
    { size: 1_000, suffix: "k" },
  ] as const;
  for (const unit of units) {
    if (abs < unit.size) continue;
    const scaled = abs / unit.size;
    const rounded = Math.round(scaled * 10) / 10;
    if (rounded >= 1000 && unit.suffix === "k") {
      const millions = Math.round((abs / 1_000_000) * 10) / 10;
      const text = Number.isInteger(millions) ? String(millions) : millions.toFixed(1);
      return `${sign}${text}m`;
    }
    if (rounded >= 1000 && unit.suffix === "m") {
      const billions = Math.round((abs / 1_000_000_000) * 10) / 10;
      const text = Number.isInteger(billions) ? String(billions) : billions.toFixed(1);
      return `${sign}${text}b`;
    }
    const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
    return `${sign}${text}${unit.suffix}`;
  }
  return `${sign}${formatWholeCurrency(abs)}`;
}

function formatDailyPercent(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return formatPercent(value, true).replace("-", "−");
}

function NavRow({ href, label, icon: Icon, active, count }: { href: string; label: string; icon: LucideIcon; active: boolean; count?: number }) {
  const reduce = useReducedMotion();
  return (
    <Link
      href={href}
      prefetch
      aria-current={active ? "page" : undefined}
      className={cn(
        "ui-press relative flex min-h-11 items-center gap-3 rounded-[10px] px-3 text-[15px] font-medium",
        active ? "text-foreground" : "text-subtle hover:text-foreground"
      )}
    >
      {active ? (
        <motion.span
          layoutId="sidebar-here"
          className="absolute inset-0 rounded-[10px] bg-muted"
          transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 480, damping: 40 }}
        />
      ) : null}
      <Icon aria-hidden="true" className="relative h-[18px] w-[18px] shrink-0" strokeWidth={1.75} />
      <span className="relative flex-1">{label}</span>
      {count ? <span className="relative text-sm font-normal text-subtle">{count}</span> : null}
    </Link>
  );
}

export default function Sidebar({ userDisplayName, userEmail, planLabel }: SidebarProps) {
  const pathname = normalizeAppPathname(usePathname());
  const signOut = useSignOut();
  const stocks = usePortfolioStore((s) => s.stocks);
  const showAmounts = usePortfolioStore((s) => s.homeShowsAmountValues);
  const holdings = useMemo(() => {
    return stocks
      .filter((stock) => stock.quantity > 0 && !isCashSymbol(stock.symbol) && !isFixedIncomeSymbol(stock.symbol))
      .map((stock) => {
        const price = stock.lastPrice ?? 0;
        const costBasis = stock.quantity * stock.averageCost;
        const value = stock.quantity * price;
        const gain = value - costBasis;
        const gainPct = costBasis > 0.0001 ? (gain / costBasis) * 100 : null;
        return { symbol: stock.symbol, quantity: stock.quantity, price, value, gain, gainPct, costBasis, dailyChangePercent: stock.dailyChangePercent };
      })
      .sort((a, b) => b.costBasis - a.costBasis || a.symbol.localeCompare(b.symbol))
      .slice(0, 5);
  }, [stocks]);
  const watched = stocks.filter((s) => !isCashSymbol(s.symbol)).length;
  const hidden = "••••";

  return (
    <aside className="fixed inset-y-0 left-0 z-40 hidden w-[232px] flex-col border-r border-border bg-background px-3.5 pb-4 pt-6 lg:flex">
      <Link href="/dashboard" prefetch className="mb-8 flex items-center gap-2.5 px-3 text-[17px] font-semibold tracking-[-0.01em]">
        <BrandMark />
        Stocks PM
      </Link>
      <nav aria-label="Main" className="flex flex-col gap-0.5">
        {NAV_ITEMS.map(({ also, ...item }) => (
          <NavRow
            key={item.href}
            {...item}
            active={pathname === item.href || (also?.includes(pathname) ?? false)}
            count={item.href === "/watchlist" ? watched : undefined}
          />
        ))}
      </nav>
      {holdings.length ? (
        <section className="mt-8 min-h-0 overflow-y-auto px-3" aria-label="Top 5 Holdings">
          <h2 className="mb-2 text-xs text-subtle">Top 5 Holdings</h2>
          <ul>
            {holdings.map((holding) => {
              const pct =
                holding.gainPct == null
                  ? null
                  : `${Math.round(holding.gainPct) >= 0 ? "+" : "−"}${Math.abs(Math.round(holding.gainPct))}%`;
              return (
                <li key={holding.symbol} className="py-1.5 text-sm">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="truncate font-medium" title={holding.symbol}>
                      {holding.symbol}
                    </span>
                    <span className="flex shrink-0 items-baseline gap-1 text-subtle">
                      {showAmounts ? <Figure value={holding.price} format={formatCurrency} /> : hidden}
                      <Change value={holding.dailyChangePercent} className="text-xs">
                        {formatDailyPercent(holding.dailyChangePercent)}
                      </Change>
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-subtle">
                    {formatNumberMax2(holding.quantity)}
                    {" · "}
                    {showAmounts ? formatSidebarMoney(holding.value) : hidden}
                    {" · "}
                    <Change value={holding.gain} className="whitespace-nowrap">
                      {showAmounts ? formatSidebarMoney(holding.gain, true) : hidden}
                      {pct ? ` (${pct})` : ""}
                    </Change>
                  </p>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      <div className="mt-auto flex flex-col gap-0.5 pt-6">
        <NavRow href="/settings" label="Settings" icon={Settings2} active={pathname === "/settings"} />
        <NavRow href="/help" label="Help" icon={CircleHelp} active={pathname === "/help"} />
        <div className="mt-3 flex items-center gap-2 border-t border-border pl-3 pt-3">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium" title={userEmail}>
              {userDisplayName || userEmail || "Your account"}
            </p>
            <p className="text-xs text-subtle">{planLabel} plan</p>
          </div>
          <IconButton label="Sign out" onClick={signOut}>
            <LogOut className="h-[18px] w-[18px]" strokeWidth={1.75} />
          </IconButton>
        </div>
      </div>
    </aside>
  );
}
