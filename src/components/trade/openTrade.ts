"use client";

import { create } from "zustand";

/**
 * What the trade window opens with. Leave `symbol` out to let the person pick one.
 * `lotId` sells from that one lot instead of the oldest shares in an account.
 */
export type TradeRequest = { symbol?: string; side?: "BUY" | "SELL"; quantity?: number; price?: number; lotId?: string };

/** One trade window for the whole app, mounted in AppShell. Call `openTrade({...})` from anywhere. */
export const useTradeDialog = create<{ request: TradeRequest | null }>()(() => ({ request: null }));
export const openTrade = (request: TradeRequest = {}) => useTradeDialog.setState({ request });
export const closeTrade = () => useTradeDialog.setState({ request: null });
