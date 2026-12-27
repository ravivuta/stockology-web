import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { preferredSymbolsForShortlistIndicator, symbolShortlistTextClass } from "@/lib/ios-recommendation";
import { usePortfolioStore, type StockHolding } from "@/store/portfolioStore";

/** The app-wide ticker color coding, and which names count as shortlisted. Same rules as Portfolio. */
export function useShortlist() {
  const stocks = usePortfolioStore((s) => s.stocks);
  const settings = usePortfolioStore(
    useShallow((s) => ({
      limitWatchlistSize: s.limitWatchlistSize,
      enableRiskFilter: s.enableRiskFilter,
      riskAppetite: s.riskAppetite,
      portfolioSize: s.portfolioSize,
      diversifyShortlistBySector: s.diversifyShortlistBySector,
      guideEtfShareByRisk: s.guideEtfShareByRisk,
      etfShareMinPctLow: s.etfShareMinPctLow,
      etfShareMaxPctLow: s.etfShareMaxPctLow,
      etfShareMinPctMedium: s.etfShareMinPctMedium,
      etfShareMaxPctMedium: s.etfShareMaxPctMedium,
      etfShareMinPctHigh: s.etfShareMinPctHigh,
      etfShareMaxPctHigh: s.etfShareMaxPctHigh,
    }))
  );
  return useMemo(() => {
    const shortlisted = preferredSymbolsForShortlistIndicator(stocks, settings);
    const autoShortlisted = preferredSymbolsForShortlistIndicator(
      stocks.map((stock) => ({ ...stock, includeInShortlist: false, excludeFromShortlist: false })),
      settings
    );
    return {
      isShortlisted: (s: StockHolding) => s.excludeFromShortlist !== true && (s.includeInShortlist === true || shortlisted.has(s.symbol)),
      tickerClass: (s: StockHolding) =>
        `${symbolShortlistTextClass(s, shortlisted, { limitWatchlistSize: settings.limitWatchlistSize, mode: "portfolio", autoShortlisted })}${
          s.isETF === true ? " rounded-sm border border-current px-0.5" : ""
        }`,
    };
  }, [stocks, settings]);
}

/** The same ticker color, looked up by symbol. Untracked symbols get normal text. */
export function useTickerClass(): (symbol: string) => string {
  const stocks = usePortfolioStore((s) => s.stocks);
  const { tickerClass } = useShortlist();
  return (symbol) => {
    const stock = stocks.find((s) => s.symbol.toUpperCase() === symbol.toUpperCase());
    return stock ? tickerClass(stock) : "font-bold text-foreground";
  };
}
