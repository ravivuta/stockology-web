import { displayAccount } from "@/lib/cash-accounts";

export type OpenLotLike = { quantity: number; costBasis: number; account?: string };
export type HoldingsHeatmapItem = { symbol: string; weight: number; pnl: number; pnlPercent: number };
export type HoldingsHeatmapTile = HoldingsHeatmapItem & { x: number; y: number; width: number; height: number };

export function layoutHoldingsHeatmapTiles(items: HoldingsHeatmapItem[], width: number, height: number, gap = 2): HoldingsHeatmapTile[] {
  const filtered = items.filter((item) => item.weight > 0).sort((a, b) => b.weight - a.weight);
  if (filtered.length === 0 || width <= 1 || height <= 1) return [];

  const split = (list: HoldingsHeatmapItem[], x: number, y: number, w: number, h: number): HoldingsHeatmapTile[] => {
    if (list.length === 0) return [];
    if (list.length === 1) {
      return [{
        ...list[0],
        x: x + gap / 2,
        y: y + gap / 2,
        width: Math.max(0, w - gap),
        height: Math.max(0, h - gap),
      }];
    }

    const total = list.reduce((sum, item) => sum + item.weight, 0);
    let running = 0;
    let splitIndex = 0;
    for (let i = 0; i < list.length; i += 1) {
      running += list[i].weight;
      splitIndex = i;
      if (running >= total * 0.5) break;
    }
    splitIndex = Math.min(Math.max(splitIndex, 0), list.length - 2);
    const left = list.slice(0, splitIndex + 1);
    const right = list.slice(splitIndex + 1);
    const leftWeight = left.reduce((sum, item) => sum + item.weight, 0);
    const frac = leftWeight / Math.max(total, 0.0001);

    if (w >= h) {
      const w1 = w * frac;
      return [...split(left, x, y, w1, h), ...split(right, x + w1, y, w - w1, h)];
    }
    const h1 = h * frac;
    return [...split(left, x, y, w, h1), ...split(right, x, y + h1, w, h - h1)];
  };

  return split(filtered, 0, 0, width, height);
}

/** Account filter uses that account's open lots, matching iOS `displayMetrics`. */
export function positionMetrics(
  stock: { quantity: number; averageCost: number; lastPrice?: number },
  openLots: OpenLotLike[] | undefined,
  accountFilter: string
): { quantity: number; averageCost: number; costBasis: number; value: number } {
  const price = stock.lastPrice ?? 0;
  if (accountFilter === "__all__") {
    const costBasis = stock.quantity * stock.averageCost;
    return { quantity: stock.quantity, averageCost: stock.averageCost, costBasis, value: stock.quantity * price };
  }
  const target = displayAccount(accountFilter).toLowerCase();
  const scoped = (openLots ?? []).filter(
    (lot) => (Number(lot.quantity) || 0) > 0.000001 && displayAccount(lot.account).toLowerCase() === target
  );
  const quantity = scoped.reduce((sum, lot) => sum + Math.max(0, lot.quantity), 0);
  const costBasis = scoped.reduce((sum, lot) => sum + Math.max(0, lot.quantity) * Math.max(0, lot.costBasis), 0);
  const averageCost = quantity > 0 ? costBasis / quantity : 0;
  return { quantity, averageCost, costBasis, value: quantity * price };
}
