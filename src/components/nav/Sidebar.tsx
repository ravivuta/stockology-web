"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion, useReducedMotion } from "framer-motion";
import { CircleHelp, LogOut, Settings2, type LucideIcon } from "lucide-react";
import { useMemo } from "react";
import { BrandMark } from "@/components/landing/BrandMark";
import { NAV_ITEMS } from "@/components/nav/navItems";
import { useSignOut } from "@/components/nav/useSignOut";
import { Figure, IconButton } from "@/components/ui/kit";
import { accountBalances } from "@/lib/account-balances";
import { normalizeAppPathname } from "@/lib/base-path";
import { isCashSymbol } from "@/lib/cash-accounts";
import { formatWholeCurrency } from "@/lib/numberFormat";
import { cn } from "@/lib/utils";
import { usePortfolioStore } from "@/store/portfolioStore";

export type SidebarProps = { userDisplayName: string; userEmail: string; planLabel: string };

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
  const lotsBySymbol = usePortfolioStore((s) => s.lotsBySymbol);
  const fixedIncomeByAccount = usePortfolioStore((s) => s.fixedIncomeByAccount);
  const showAmounts = usePortfolioStore((s) => s.homeShowsAmountValues);
  const accounts = useMemo(
    () => accountBalances(stocks, lotsBySymbol, fixedIncomeByAccount),
    [stocks, lotsBySymbol, fixedIncomeByAccount]
  );
  const total = accounts.reduce((sum, a) => sum + a.value, 0);
  const watched = stocks.filter((s) => !isCashSymbol(s.symbol)).length;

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
      {accounts.length ? (
        <section className="mt-8 min-h-0 overflow-y-auto px-3" aria-label="Accounts">
          <h2 className="mb-2 text-xs text-subtle">Accounts</h2>
          <ul>
            {accounts.map((a) => (
              <li key={a.name} className="flex min-h-[34px] items-center justify-between gap-3 text-sm">
                <span className="truncate" title={a.name}>
                  {a.name}
                </span>
                <span className="text-subtle">
                  {showAmounts ? <Figure value={a.value} format={formatWholeCurrency} /> : `${Math.round((a.value / total) * 100)}%`}
                </span>
              </li>
            ))}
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
