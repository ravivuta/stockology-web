"use client";

import { useParams } from "next/navigation";
import { StockDetail } from "@/components/stock/StockDetail";
import { Button, EmptyState } from "@/components/ui/kit";

export default function StockDetailPage() {
  const params = useParams();
  const raw = typeof params.symbol === "string" ? params.symbol : "";
  const symbol = decodeURIComponent(raw).toUpperCase();

  if (!/^[A-Z0-9][A-Z0-9.-]*$/.test(symbol)) {
    return (
      <EmptyState title="That isn’t a stock symbol" action={<Button href="/portfolio">Open portfolio</Button>}>
        Symbols use letters, numbers, dots and dashes.
      </EmptyState>
    );
  }
  return <StockDetail key={symbol} symbol={symbol} />;
}
