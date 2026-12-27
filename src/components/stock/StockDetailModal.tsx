"use client";

import { useTickerClass } from "@/hooks/useShortlist";
import { StockDetail } from "@/components/stock/StockDetail";
import { AppModal } from "@/components/ui/AppModal";
import { usePortfolioStore } from "@/store/portfolioStore";

type Props = {
  symbol: string | null;
  onClose: () => void;
};

export function StockDetailModal({ symbol, onClose }: Props) {
  const name = usePortfolioStore((s) => s.stocks.find((x) => x.symbol === symbol)?.name);
  const tickerClass = useTickerClass();
  return (
    <AppModal
      open={symbol != null}
      onClose={onClose}
      title={
        symbol ? (
          <>
            {name ? `${name} ` : null}
            <span className={tickerClass(symbol)}>{symbol}</span>
          </>
        ) : undefined
      }
      panelClassName="!max-w-[min(100vw,1180px)]"
    >
      {symbol ? (
        <div className="min-h-0 overflow-y-auto px-5 pb-10 pt-2 sm:px-8">
          <StockDetail symbol={symbol} inModal />
        </div>
      ) : null}
    </AppModal>
  );
}
