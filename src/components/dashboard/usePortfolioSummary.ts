"use client";

import { useEffect, useMemo, useState } from "react";
import { usePortfolioStore } from "@/store/portfolioStore";
import { effectiveOutlookCashTargetPct } from "@/lib/market-outlook";
import { shortlistCapacityDiagnostics } from "@/lib/ios-recommendation";
import {
  computeTodayChangeFromLiveQuotes,
  readCachedTodayQuoteChange,
  writeCachedTodayQuoteChange,
  type TodayChangeDelta,
} from "@/lib/portfolio-net-worth-series";
import { isUsMarketTradingDay } from "@/lib/market-hours";
import { cashByAccount, displayAccount, isCashSymbol, preferredAccountLabel } from "@/lib/cash-accounts";
import { fixedIncomeTotal, isFixedIncomeSymbol } from "@/lib/fixed-income-accounts";

export type AccountRow = {
  account: string;
  value: number;
  costBasis: number;
  etfValue: number;
  etfCostBasis: number;
  cash: number;
  fixedIncome: number;
};

export type Target = { key: "cash" | "etf" | "stocks"; label: string; actualPct: number; targetPct: number };

/** Every total on Today. */
export function usePortfolioSummary() {
  const stocks = usePortfolioStore((s) => s.stocks);
  const portfolioSize = usePortfolioStore((s) => s.portfolioSize);
  const limitWatchlistSize = usePortfolioStore((s) => s.limitWatchlistSize);
  const guideEtfShareByRisk = usePortfolioStore((s) => s.guideEtfShareByRisk);
  const etfShareMinPctLow = usePortfolioStore((s) => s.etfShareMinPctLow);
  const etfShareMaxPctLow = usePortfolioStore((s) => s.etfShareMaxPctLow);
  const etfShareMinPctMedium = usePortfolioStore((s) => s.etfShareMinPctMedium);
  const etfShareMaxPctMedium = usePortfolioStore((s) => s.etfShareMaxPctMedium);
  const etfShareMinPctHigh = usePortfolioStore((s) => s.etfShareMinPctHigh);
  const etfShareMaxPctHigh = usePortfolioStore((s) => s.etfShareMaxPctHigh);
  const enableRiskFilter = usePortfolioStore((s) => s.enableRiskFilter);
  const riskAppetite = usePortfolioStore((s) => s.riskAppetite);
  const marketOutlook = usePortfolioStore((s) => s.marketOutlook);
  const marketOutlookCashTargetRiskOn = usePortfolioStore((s) => s.marketOutlookCashTargetRiskOn);
  const marketOutlookCashTargetNeutral = usePortfolioStore((s) => s.marketOutlookCashTargetNeutral);
  const marketOutlookCashTargetElevated = usePortfolioStore((s) => s.marketOutlookCashTargetElevated);
  const marketOutlookCashTargetRiskOff = usePortfolioStore((s) => s.marketOutlookCashTargetRiskOff);
  const marketOutlookCashTargetSevere = usePortfolioStore((s) => s.marketOutlookCashTargetSevere);
  const useMarketRegimeCashTilt = usePortfolioStore((s) => s.useMarketRegimeCashTilt);
  const cash = usePortfolioStore((s) => s.cashBalance);
  const fixedIncomeByAccount = usePortfolioStore((s) => s.fixedIncomeByAccount);
  const lotsBySymbol = usePortfolioStore((s) => s.lotsBySymbol);
  const held = useMemo(() => stocks.filter((s) => s.quantity > 0 && !isCashSymbol(s.symbol)), [stocks]);
  const holdingsValue = useMemo(() => held.reduce((a, s) => a + s.quantity * (s.lastPrice ?? 0), 0), [held]);
  const holdingsCostBasis = useMemo(() => held.reduce((a, s) => a + s.quantity * s.averageCost, 0), [held]);
  const fixedIncomeValue = useMemo(() => fixedIncomeTotal(fixedIncomeByAccount), [fixedIncomeByAccount]);
  const holdingsPnL = holdingsValue - holdingsCostBasis;
  const etfValue = useMemo(
    () => held.filter((stock) => stock.isETF === true).reduce((sum, stock) => sum + stock.quantity * (stock.lastPrice ?? 0), 0),
    [held]
  );
  const etfCostBasis = useMemo(
    () => held.filter((stock) => stock.isETF === true).reduce((sum, stock) => sum + stock.quantity * stock.averageCost, 0),
    [held]
  );
  const stockValueOnly = Math.max(0, holdingsValue - etfValue);
  const stockCostBasisOnly = Math.max(0, holdingsCostBasis - etfCostBasis);
  const totalBalance = holdingsValue + cash + fixedIncomeValue;
  const totalInvested = holdingsCostBasis + cash + fixedIncomeValue;
  const holdingsPnLPctVsInvested = holdingsCostBasis > 0.0001 ? (holdingsPnL / holdingsCostBasis) * 100 : 0;
  const totalPnLPct = totalInvested > 0.0001 ? (holdingsPnL / totalInvested) * 100 : 0;
  const todayQuoteChange = useMemo(
    () =>
      computeTodayChangeFromLiveQuotes(
        stocks.filter((s) => !isCashSymbol(s.symbol) && !isFixedIncomeSymbol(s.symbol)),
        cash + fixedIncomeValue
      ),
    [stocks, cash, fixedIncomeValue]
  );
  const [cachedQuoteToday, setCachedQuoteToday] = useState<TodayChangeDelta | null>(() =>
    readCachedTodayQuoteChange()
  );
  useEffect(() => {
    if (todayQuoteChange.hasBaseline && Math.abs(todayQuoteChange.change) > 0.01) {
      writeCachedTodayQuoteChange(todayQuoteChange);
      setCachedQuoteToday(todayQuoteChange);
    }
  }, [todayQuoteChange]);
  // Live quote % is the session figure. Snapshot-vs-live-total is a multi-day P/L until
  // percents hydrate (the $40k flash). Keep last quote-based Today for this ET day instead.
  const quotesReady = todayQuoteChange.hasBaseline && Math.abs(todayQuoteChange.change) > 0.01;
  const todayChange = quotesReady
    ? todayQuoteChange
    : cachedQuoteToday?.hasBaseline
      ? cachedQuoteToday
      : { change: 0, percent: 0, hasBaseline: false };
  const tradingDay = isUsMarketTradingDay();
  const showTodayChange = tradingDay && todayChange.hasBaseline && Math.abs(todayChange.change) > 0.01;
  const todayStatusLoading = tradingDay && !quotesReady && !cachedQuoteToday?.hasBaseline;
  const cashEquivalentSharePct = totalInvested > 0.0001 ? ((cash + fixedIncomeValue) / totalInvested) * 100 : 0;
  const etfInvestedPct = totalInvested > 0.0001 ? (etfCostBasis / totalInvested) * 100 : 0;
  const stockInvestedPct = totalInvested > 0.0001 ? (stockCostBasisOnly / totalInvested) * 100 : 0;
  const cashEquivalentTargetPct = marketOutlook
    ? effectiveOutlookCashTargetPct(marketOutlook, {
      riskOn: marketOutlookCashTargetRiskOn,
      neutral: marketOutlookCashTargetNeutral,
      elevated: marketOutlookCashTargetElevated,
      riskOff: marketOutlookCashTargetRiskOff,
      severe: marketOutlookCashTargetSevere,
    })
    : marketOutlookCashTargetNeutral;
  const etfTargetPct = useMemo(() => {
    const diagnostics = shortlistCapacityDiagnostics(
      stocks,
      {
        limitWatchlistSize,
        enableRiskFilter,
        riskAppetite,
        portfolioSize,
        guideEtfShareByRisk,
        etfShareMinPctLow,
        etfShareMaxPctLow,
        etfShareMinPctMedium,
        etfShareMaxPctMedium,
        etfShareMinPctHigh,
        etfShareMaxPctHigh,
      }
    );
    return diagnostics.etfMinTargetRatio * 100;
  }, [enableRiskFilter, etfShareMaxPctHigh, etfShareMaxPctLow, etfShareMaxPctMedium, etfShareMinPctHigh, etfShareMinPctLow, etfShareMinPctMedium, guideEtfShareByRisk, limitWatchlistSize, portfolioSize, riskAppetite, stocks]);
  const stockTargetPct = Math.max(0, 100 - cashEquivalentTargetPct - etfTargetPct);
  const showCashEquivalentBar = useMarketRegimeCashTilt === true;
  const showEtfAndStockBars = limitWatchlistSize === true && guideEtfShareByRisk === true;
  const accountBreakdown = useMemo(() => {
    const bySymbol = new Map(stocks.map((stock) => [stock.symbol, stock]));
    const accountMap = new Map<string, AccountRow>();

    const addToAccount = (
      account: string,
      value = 0,
      costBasis = 0,
      cash = 0,
      fixedIncome = 0,
      etfValue = 0,
      etfCostBasis = 0
    ) => {
      if (value <= 0 && costBasis <= 0 && cash <= 0 && fixedIncome <= 0 && etfValue <= 0 && etfCostBasis <= 0) return;
      const key = account.trim().toLowerCase();
      const existing = accountMap.get(key) ?? {
        account,
        value: 0,
        costBasis: 0,
        etfValue: 0,
        etfCostBasis: 0,
        cash: 0,
        fixedIncome: 0,
      };
      existing.value += value;
      existing.costBasis += costBasis;
      existing.etfValue += etfValue;
      existing.etfCostBasis += etfCostBasis;
      existing.cash += cash;
      existing.fixedIncome += fixedIncome;
      existing.account = preferredAccountLabel(existing.account, account);
      accountMap.set(key, existing);
    };

    for (const [symbol, lots] of Object.entries(lotsBySymbol)) {
      if (isCashSymbol(symbol)) continue;
      const stock = bySymbol.get(symbol);
      if (!stock || stock.quantity <= 0) continue;

      const price = stock.lastPrice ?? 0;
      const averageCost = Number(stock.averageCost) || 0;
      let remainingQty = Number(stock.quantity) || 0;

      for (const lot of lots.open ?? []) {
        if (remainingQty <= 1e-6) break;

        const account = displayAccount(lot.account);
        const rawLotQty = Number(lot.quantity) || 0;
        const lotCost = Number(lot.costBasis) || 0;
        const lotQty = Math.min(rawLotQty, remainingQty);
        if (lotQty <= 1e-6) continue;

        const currentValue = lotQty * price;
        const lotCostTotal = lotQty * lotCost;
        const isEtf = stock.isETF === true;
        addToAccount(account, currentValue, lotCostTotal, 0, 0, isEtf ? currentValue : 0, isEtf ? lotCostTotal : 0);
        remainingQty -= lotQty;
      }

      if (remainingQty > 1e-6) {
        const fallbackValue = remainingQty * price;
        const fallbackCost = remainingQty * averageCost;
        const isEtf = stock.isETF === true;
        addToAccount(
          displayAccount(null),
          fallbackValue,
          fallbackCost,
          0,
          0,
          isEtf ? fallbackValue : 0,
          isEtf ? fallbackCost : 0
        );
      }
    }

    for (const [account, amount] of Object.entries(cashByAccount(lotsBySymbol["$CASH"]))) {
      addToAccount(account, 0, 0, amount);
    }

    for (const [account, amount] of Object.entries(fixedIncomeByAccount)) {
      const normalized = Number(amount);
      if (!Number.isFinite(normalized) || normalized <= 0.005) continue;
      addToAccount(displayAccount(account), 0, 0, 0, normalized);
    }

    const allRows = Array.from(accountMap.values())
      .filter((item) => item.value > 0 || item.costBasis > 0 || item.cash > 0 || item.fixedIncome > 0)
      .sort((a, b) => b.value + b.cash + b.fixedIncome - (a.value + a.cash + a.fixedIncome));

    const total = allRows.reduce((sum, row) => sum + row.value, 0);
    const cashTotal = allRows.reduce((sum, row) => sum + row.cash, 0);
    const fixedIncomeTotal = allRows.reduce((sum, row) => sum + row.fixedIncome, 0);
    if (allRows.length < 2) {
      return null;
    }

    const topRows = allRows.slice(0, 5);
    const remaining = allRows.slice(5);
    const otherValue = remaining.reduce((sum, row) => sum + row.value, 0);
    const otherCost = remaining.reduce((sum, row) => sum + row.costBasis, 0);
    const otherEtfValue = remaining.reduce((sum, row) => sum + row.etfValue, 0);
    const otherEtfCost = remaining.reduce((sum, row) => sum + row.etfCostBasis, 0);
    const otherCash = remaining.reduce((sum, row) => sum + row.cash, 0);
    const otherFixedIncome = remaining.reduce((sum, row) => sum + row.fixedIncome, 0);

    const rows = remaining.length > 0
      ? [...topRows, { account: "Other", value: otherValue, costBasis: otherCost, etfValue: otherEtfValue, etfCostBasis: otherEtfCost, cash: otherCash, fixedIncome: otherFixedIncome }]
      : topRows;

    return { rows, total, cashTotal, fixedIncomeTotal };
  }, [fixedIncomeByAccount, lotsBySymbol, stocks]);

  const targets: Target[] = [
    ...(showEtfAndStockBars
      ? [
          { key: "stocks" as const, label: "Stocks", actualPct: stockInvestedPct, targetPct: stockTargetPct },
          ...(etfInvestedPct >= 0.5 || etfTargetPct >= 0.5
            ? [{ key: "etf" as const, label: "ETFs", actualPct: etfInvestedPct, targetPct: etfTargetPct }]
            : []),
        ]
      : []),
    ...(showCashEquivalentBar
      ? [{ key: "cash" as const, label: "Cash, bonds and CDs", actualPct: cashEquivalentSharePct, targetPct: cashEquivalentTargetPct }]
      : []),
  ];

  return {
    held,
    cash,
    fixedIncomeValue,
    holdingsValue,
    holdingsCostBasis,
    holdingsPnL,
    holdingsPnLPctVsInvested,
    totalPnLPct,
    etfValue,
    etfCostBasis,
    stockValueOnly,
    stockCostBasisOnly,
    totalBalance,
    totalInvested,
    todayChange,
    showTodayChange,
    quotesReady,
    todayStatusLoading,
    targets,
    accountBreakdown,
  };
}
