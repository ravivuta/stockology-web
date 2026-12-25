"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createClient, hasSupabaseConfig } from "@/lib/supabase/client";
import { ACTIVE_DATA_USER_KEY } from "@/lib/clear-portfolio-client-state";
import { resolveStocksPmDataUserId } from "@/lib/resolve-stocks-pm-data-user-id";
import { globalSettingsFromStore, snapshotSaveBlockReason, type PortfolioSlice } from "@/lib/portfolio-cloud-sync";
import { syncStocksPmAuthUser } from "@/lib/stocks-pm-account";
import { pushPortfolioSnapshotSlice } from "@/lib/portfolio-snapshot-client";
import { fetchTickerHydrationFromTables, supplementalFetchEtDay, type TickerHydrationPriceRow } from "@/lib/ticker-direct-hydration";
import { reimportDetectedSplitHistory } from "@/lib/supabase-stock-history";
import { recordLiveHistoricalPrice } from "@/lib/historical-price-cache";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { usePortfolioStore, type StockHolding } from "@/store/portfolioStore";
import { fieldInputClass } from "@/lib/field-input";
import { useSubscriptionGate } from "@/hooks/useSubscriptionGate";
import { trackedStockLimit, trackedStockLimitMessage } from "@/lib/subscription-limits";
import {
  CSV_IMPORT_FIELDS,
  parsePortfolioCsv,
  parseWatchlistCsv,
  shouldShowCsvMapping,
  holdingsImportGate,
  csvHasPopulatedAccountColumn,
  csvDetectedAccountNames,
  suggestCsvColumnMapping,
  normalizeCsvHeader,
  extractCsvHeaders,
  csvHasStatusColumn,
  exportPortfolioCsv,
  exportWatchlistCsv,
  downloadCsv,
  isBlankMappingValue,
  type CsvColumnMapping,
  type CsvColumnStandard,
  type CsvExportStock,
  type CsvImportField,
  type CsvImportTrade,
  type CsvImportRow,
  type CsvCashAdjustment,
} from "@/lib/csvPortfolio";
import { AppModal, ModalSection } from "@/components/ui/AppModal";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { parseStockPeg } from "@/lib/stock-metric-parse";
import { formatCurrency, formatNumberMax2 } from "@/lib/numberFormat";
import { activeHoldingAccountNames } from "@/lib/cash-accounts";
import { upsertProfile } from "@/lib/account-profiles";

const HIDDEN_MAPPING_FIELDS = new Set<CsvColumnStandard>(["name", "account", "retirementAccount"]);
const FIELD_LABELS: Partial<Record<CsvColumnStandard, string>> = {
  qty: "Qty",
  price: "Avg cost",
};

function getMappingFieldsForMode(importMode: "portfolio" | "watchlist"): CsvImportField[] {
  const byKey = new Map(CSV_IMPORT_FIELDS.map((field) => [field.key, field]));
  const symbol = byKey.get("symbol");
  const qty = byKey.get("qty");
  const price = byKey.get("price");

  if (importMode === "portfolio") {
    const rest = CSV_IMPORT_FIELDS.filter((field) => !["symbol", "qty", "price"].includes(field.key));
    return [
      symbol ? { ...symbol, label: "Symbol", required: true } : { key: "symbol", label: "Symbol", required: true, description: "Required ticker column." },
      qty ? { ...qty, label: "Qty", required: true } : { key: "qty", label: "Qty", required: true, description: "Required. Use with Avg cost for holdings." },
      price ? { ...price, label: "Avg cost", required: true } : { key: "price", label: "Avg cost", required: true, description: "Required. Use with Qty for holdings." },
      ...rest.map((field) => ({ ...field, label: FIELD_LABELS[field.key] ?? field.label, required: false })),
    ];
  }

  return [
    symbol ? { ...symbol, label: "Symbol", required: true } : { key: "symbol", label: "Symbol", required: true, description: "Required ticker column." },
  ];
}

const CSV_MAPPING_MEMORY_KEY = "stocks-pm-csv-mapping-memory:v1";
const CSV_MAPPING_PRESETS_KEY = "stocks-pm-csv-mapping-presets:v1";

type Props = {
  exportFilename: string;
  /** Defaults to all symbols in the store (same as iOS: full tracked list). */
  exportStocks?: CsvExportStock[];
  compact?: boolean;
  importMode?: "portfolio" | "watchlist";
};

type PendingMappingImport = {
  text: string;
  headers: string[];
  mapping: CsvColumnMapping;
  defaultAccountName: string;
  defaultRetirementAccount: "no" | "yes" | "";
  activePresetId: string | null;
  accountsPopulated: boolean;
};

type ImportProgress = {
  active: boolean;
  label: string;
  value: number;
};

type SavedCsvMappingPreset = {
  id: string;
  name: string;
  mapping: CsvColumnMapping;
  defaultAccountName: string;
  defaultRetirementAccount: "no" | "yes";
  updatedAt: string;
};

type CloudCsvMappingPresetRow = {
  id?: string;
  name?: string;
  mapping?: unknown;
  defaultAccountName?: string;
  defaultRetirementAccount?: "no" | "yes";
  retirementAccountSelection?: "no" | "yes";
  updatedAt?: string;
};

type CsvMappingsFunctionResponse = {
  success?: boolean;
  mappings?: CloudCsvMappingPresetRow[];
};

function describeAccountType(value: "no" | "yes"): string {
  return value === "yes" ? "Retirement" : "Taxable";
}

function canSubmitMappingImport(pending: PendingMappingImport | null): boolean {
  if (!pending) return false;
  const symbol = pending.mapping.symbol;
  if (isBlankMappingValue(symbol) || symbol?.toLowerCase() === "none") return false;
  if (pending.accountsPopulated) return true;
  if (!pending.defaultAccountName.trim()) return false;
  if (!(pending.defaultRetirementAccount === "no" || pending.defaultRetirementAccount === "yes")) return false;
  return true;
}

function describePreset(preset: SavedCsvMappingPreset): string {
  const accountName = preset.defaultAccountName.trim() || "No default account name";
  return `${accountName} • ${describeAccountType(preset.defaultRetirementAccount)}`;
}

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

function mapHydrationRowToPatch(row: TickerHydrationPriceRow): Partial<StockHolding> {
  const patch: Partial<StockHolding> = {};
  if (row.last_price != null && Number.isFinite(Number(row.last_price))) patch.lastPrice = Number(row.last_price);
  if (row.daily_pct_change != null && Number.isFinite(Number(row.daily_pct_change))) patch.dailyChangePercent = Number(row.daily_pct_change);
  if (typeof row.company_name === "string" && row.company_name.trim()) patch.name = row.company_name.trim();
  if (row.analyst_target != null) {
    const target = Number(row.analyst_target);
    if (Number.isFinite(target) && target > 0) patch.analystTarget = target;
  }
  if (row.analyst_average != null) {
    if (typeof row.analyst_average === "number" && Number.isFinite(row.analyst_average)) patch.analystAvg = row.analyst_average.toFixed(2);
    if (typeof row.analyst_average === "string" && row.analyst_average.trim()) {
      const parsed = Number.parseFloat(row.analyst_average);
      patch.analystAvg = Number.isFinite(parsed) ? parsed.toFixed(2) : row.analyst_average.trim();
    }
  }
  if (row.market_cap != null) {
    const marketCap = Number(row.market_cap);
    if (Number.isFinite(marketCap) && marketCap > 0) patch.marketCap = marketCap;
  }
  const peg = parseStockPeg(row.peg_ratio);
  if (peg !== undefined) patch.peg = peg;
  if (row.return_on_equity != null) {
    const roe = Number(row.return_on_equity);
    if (Number.isFinite(roe)) patch.returnOnEquity = roe;
  }
  if (row.profit_margin != null) {
    const margin = Number(row.profit_margin);
    if (Number.isFinite(margin)) patch.profitMargin = margin;
  }
  if (row.trailing_pe != null) {
    const trailingPe = Number(row.trailing_pe);
    if (Number.isFinite(trailingPe) && trailingPe > 0) patch.trailingPE = trailingPe;
  }
  if (row.debt_to_equity != null) {
    const debtToEquity = Number(row.debt_to_equity);
    if (Number.isFinite(debtToEquity) && debtToEquity >= 0) patch.debtToEquity = debtToEquity;
  }
  if (row.dividend_yield != null) {
    const dividendYield = Number(row.dividend_yield);
    if (Number.isFinite(dividendYield) && dividendYield > 0) patch.dividendYield = dividendYield;
  }
  if (row.payout_ratio != null) {
    const payoutRatio = Number(row.payout_ratio);
    if (Number.isFinite(payoutRatio) && payoutRatio >= 0) patch.payoutRatio = payoutRatio;
  }
  if (row.beta != null) {
    const beta = Number(row.beta);
    if (Number.isFinite(beta)) patch.beta = beta;
  }
  if (row.is_etf === true) patch.isETF = true;
  if (row.is_etf === false) patch.isETF = false;
  return patch;
}

function loadSavedMappingMemory(): Partial<Record<string, CsvColumnStandard>> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(CSV_MAPPING_MEMORY_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Partial<Record<string, CsvColumnStandard>>;
  } catch {
    return {};
  }
}

function saveMappingMemory(mapping: CsvColumnMapping) {
  if (typeof window === "undefined") return;
  try {
    const previous = loadSavedMappingMemory();
    const next = { ...previous };
    for (const [standard, source] of Object.entries(mapping) as Array<[CsvColumnStandard, string]>) {
      if (!source || source.toLowerCase() === "none") continue;
      next[normalizeCsvHeader(source)] = standard;
    }
    window.localStorage.setItem(CSV_MAPPING_MEMORY_KEY, JSON.stringify(next));
  } catch {
    // ignore storage failures
  }
}

function loadSavedMappingPresets(): SavedCsvMappingPreset[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(CSV_MAPPING_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is SavedCsvMappingPreset => {
        return typeof item?.id === "string" && typeof item?.name === "string" && typeof item?.updatedAt === "string";
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } catch {
    return [];
  }
}

function persistSavedMappingPresets(presets: SavedCsvMappingPreset[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CSV_MAPPING_PRESETS_KEY, JSON.stringify(presets));
  } catch {
    // ignore storage failures
  }
}

function upsertSavedMappingPreset(preset: Omit<SavedCsvMappingPreset, "id" | "updatedAt"> & { id?: string }): SavedCsvMappingPreset[] {
  const trimmedName = preset.name.trim();
  if (!trimmedName) return loadSavedMappingPresets();
  const existing = loadSavedMappingPresets();
  const normalizedName = trimmedName.toLowerCase();
  const match = preset.id
    ? existing.find((item) => item.id === preset.id)
    : existing.find((item) => item.name.trim().toLowerCase() === normalizedName);
  const retirementFlag =
    preset.defaultRetirementAccount === "yes" ? true : preset.defaultRetirementAccount === "no" ? false : null;
  const knownAccounts = [
    ...existing.map((item) => item.defaultAccountName),
    ...existing.map((item) => item.name),
    ...activeHoldingAccountNames(
      usePortfolioStore.getState().lotsBySymbol,
      usePortfolioStore.getState().fixedIncomeByAccount
    ),
  ];
  const canonicalMappingName = upsertProfile(trimmedName, retirementFlag, knownAccounts) || trimmedName;
  const canonicalDefaultAccount =
    upsertProfile(preset.defaultAccountName.trim() || canonicalMappingName, retirementFlag, [
      ...knownAccounts,
      canonicalMappingName,
    ]) || canonicalMappingName;
  const nextPreset: SavedCsvMappingPreset = {
    id: match?.id ?? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: match?.name ?? canonicalMappingName,
    mapping: preset.mapping,
    defaultAccountName: canonicalDefaultAccount,
    defaultRetirementAccount: preset.defaultRetirementAccount,
    updatedAt: new Date().toISOString(),
  };
  const next = [nextPreset, ...existing.filter((item) => item.id !== nextPreset.id)].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  persistSavedMappingPresets(next);
  return next;
}

function removeSavedMappingPreset(id: string): SavedCsvMappingPreset[] {
  const next = loadSavedMappingPresets().filter((item) => item.id !== id);
  persistSavedMappingPresets(next);
  return next;
}

function dedupeSymbolRows(rows: CsvImportRow[]): CsvImportRow[] {
  const seen = new Set<string>();
  const out: CsvImportRow[] = [];
  for (const row of rows) {
    const symbol = row.symbol.toUpperCase();
    if (seen.has(symbol)) continue;
    seen.add(symbol);
    out.push({ symbol, qty: 0, price: 0, name: row.name });
  }
  return out;
}

function hasExistingPositionData(
  symbol: string,
  stocks: StockHolding[],
  lotsBySymbol: Record<string, { open: { quantity: number }[]; sold: { quantity: number }[] }>
): boolean {
  const existing = stocks.find((stock) => stock.symbol.toUpperCase() === symbol.toUpperCase());
  if (!existing) return false;
  if (existing.quantity > 0) return true;
  const lots = lotsBySymbol[existing.symbol];
  return !!lots && (lots.open.length > 0 || lots.sold.length > 0);
}

export function CsvImportExportBar({
  exportFilename,
  exportStocks,
  compact = false,
  importMode = "portfolio",
}: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const importCsvRows = usePortfolioStore((s) => s.importCsvRows);
  const clearAllHoldingsKeepingWatchlist = usePortfolioStore((s) => s.clearAllHoldingsKeepingWatchlist);
  const recalc = usePortfolioStore((s) => s.recalcMetrics);
  const updateStock = usePortfolioStore((s) => s.updateStock);
  const storeStocks = usePortfolioStore((s) => s.stocks);
  const [userId, setUserId] = useState<string | undefined>();
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const { row } = useSubscriptionGate(userId);
  const lotsBySymbol = usePortfolioStore((s) => s.lotsBySymbol);
  const toExport = exportStocks ?? storeStocks;
  const [flash, setFlash] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [pendingMappingImport, setPendingMappingImport] = useState<PendingMappingImport | null>(null);
  const [presetPendingDelete, setPresetPendingDelete] = useState<SavedCsvMappingPreset | null>(null);
  const [progress, setProgress] = useState<ImportProgress>({ active: false, label: "", value: 0 });
  const [savedPresets, setSavedPresets] = useState<SavedCsvMappingPreset[]>([]);
  const [deleteHoldingsOpen, setDeleteHoldingsOpen] = useState(false);
  const mappingFields = getMappingFieldsForMode(importMode);
  const importLabel = importMode === "watchlist" ? "Import watchlist (CSV)" : "Import holdings (CSV)";
  // importBusy tracks only the import's own progress — not background optimization.
  // importCsvRows already cancels any in-flight optimizePendingStocks via optimizationGeneration,
  // so blocking import on `optimizing` just locks the button during normal post-load auto-optimize.
  const importBusy = progress.active;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const supabase = createClient();
      const { data } = await supabase.auth.getUser();
      if (cancelled) return;
      setAccountEmail(data.user?.email ?? null);
      const uid = data.user?.id;
      if (!uid) return;
      const resolved = await syncStocksPmAuthUser(supabase, uid);
      if (!cancelled) setUserId(resolved);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  function normalizeCloudPreset(item: CloudCsvMappingPresetRow): SavedCsvMappingPreset | null {
    const name = typeof item.name === "string" ? item.name.trim() : "";
    if (!name) return null;

    const mapping = item.mapping && typeof item.mapping === "object" ? (item.mapping as CsvColumnMapping) : ({} as CsvColumnMapping);
    const defaultAccountName =
      typeof item.defaultAccountName === "string" && item.defaultAccountName.trim()
        ? item.defaultAccountName.trim()
        : name;
    const defaultRetirementAccount =
      item.defaultRetirementAccount === "yes" || item.retirementAccountSelection === "yes"
        ? "yes"
        : "no";

    return {
      id: typeof item.id === "string" && item.id.trim() ? item.id : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name,
      mapping,
      defaultAccountName,
      defaultRetirementAccount,
      updatedAt: typeof item.updatedAt === "string" && item.updatedAt.trim() ? item.updatedAt : new Date().toISOString(),
    };
  }

  const fetchCloudSavedPresets = useCallback(async (): Promise<SavedCsvMappingPreset[] | null> => {
    if (!hasSupabaseConfig()) return null;

    try {
      const supabase = createClient();
      const { data: userData } = await supabase.auth.getUser();
      const authUserId = userData.user?.id;
      if (!authUserId) return null;

      const dataUserId = await resolveStocksPmDataUserId(supabase, authUserId);
      const { data: sessionData } = await supabase.auth.getSession();
      const { url, key } = getSupabaseEnv();
      const bearer = sessionData.session?.access_token ?? key;

      const response = await fetch(`${url}/functions/v1/csv-mappings`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "apikey": key,
          "Authorization": `Bearer ${bearer}`,
        },
        body: JSON.stringify({ operation: "get", user_id: dataUserId }),
      });

      if (!response.ok) return null;
      const payload = (await response.json()) as CsvMappingsFunctionResponse;
      if (!payload?.success || !Array.isArray(payload.mappings)) return [];

      return payload.mappings
        .map(normalizeCloudPreset)
        .filter((item): item is SavedCsvMappingPreset => item != null)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    } catch {
      return null;
    }
  }, []);

  const saveCloudSavedPresets = useCallback(async (presets: SavedCsvMappingPreset[]) => {
    if (!hasSupabaseConfig()) return;

    try {
      const supabase = createClient();
      const { data: userData } = await supabase.auth.getUser();
      const authUserId = userData.user?.id;
      if (!authUserId) return;

      const dataUserId = await resolveStocksPmDataUserId(supabase, authUserId);
      const { data: sessionData } = await supabase.auth.getSession();
      const { url, key } = getSupabaseEnv();
      const bearer = sessionData.session?.access_token ?? key;

      const mappingsPayload = presets.map((preset) => ({
        ...preset,
        retirementAccountSelection: preset.defaultRetirementAccount,
      }));

      await fetch(`${url}/functions/v1/csv-mappings`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "apikey": key,
          "Authorization": `Bearer ${bearer}`,
        },
        body: JSON.stringify({ operation: "set", user_id: dataUserId, mappings: mappingsPayload }),
      });
    } catch {
      // ignore cloud sync failures; local storage remains source of truth fallback
    }
  }, []);

  useEffect(() => {
    const localPresets = loadSavedMappingPresets();
    setSavedPresets(localPresets);

    void (async () => {
      const cloudPresets = await fetchCloudSavedPresets();
      if (cloudPresets == null) return;

      if (cloudPresets.length > 0) {
        persistSavedMappingPresets(cloudPresets);
        setSavedPresets(cloudPresets);
        return;
      }

      if (localPresets.length > 0) {
        await saveCloudSavedPresets(localPresets);
      }
    })();
  }, [fetchCloudSavedPresets, saveCloudSavedPresets]);

  function beginImportProgress(label: string, value: number) {
    setProgress({ active: true, label, value });
  }

  function updateImportProgress(label: string, value: number) {
    setProgress({ active: true, label, value });
  }

  function finishImportProgress() {
    setProgress({ active: false, label: "", value: 0 });
  }

  async function hydrateImportedSymbols(symbols: string[]) {
    if (!hasSupabaseConfig()) return;
    const supabase = createClient();
    for (const batch of chunk(symbols, 35)) {
      const { prices, sentiment, supplementalFetched } = await fetchTickerHydrationFromTables(supabase, batch);
      for (const sym of Object.keys(prices)) {
        const priceRow = prices[sym];
        if (!priceRow) continue;
        if (priceRow.last_price != null && Number(priceRow.last_price) > 0) {
          recordLiveHistoricalPrice(sym, Number(priceRow.last_price), priceRow.last_updated);
        }
        const patch = mapHydrationRowToPatch(priceRow);
        const sent = sentiment[sym];
        if (sent?.sentiment_score != null && Number.isFinite(Number(sent.sentiment_score))) {
          patch.aiSentimentScore = Number(sent.sentiment_score);
        }
        if (sent?.last_updated) {
          patch.aiSentimentLastUpdated = sent.last_updated;
        }
        if (supplementalFetched.includes(sym)) {
          patch.supplementalDataFetchedOn = supplementalFetchEtDay();
        }
        if (Object.keys(patch).length > 0) {
          updateStock(sym, patch);
        }
      }
    }
  }

  async function saveImportSnapshot(
    options?: { allowEmptyHoldings?: boolean },
    sliceOverride?: PortfolioSlice
  ): Promise<string | null> {
    if (!hasSupabaseConfig()) return null;

    const supabase = createClient();
    let dataUserId = "";
    try {
      dataUserId = sessionStorage.getItem(ACTIVE_DATA_USER_KEY) ?? "";
    } catch {
      dataUserId = "";
    }
    if (!dataUserId) {
      const { data } = await supabase.auth.getUser();
      const authUserId = data.user?.id;
      if (!authUserId) return "Not signed in, so the snapshot was not saved.";
      dataUserId = await syncStocksPmAuthUser(supabase, authUserId);
    }
    const state = sliceOverride ?? usePortfolioStore.getState();
    const live = usePortfolioStore.getState();
    const slice: PortfolioSlice = {
      cashBalance: state.cashBalance,
      fixedIncomeByAccount: state.fixedIncomeByAccount,
      stocks: state.stocks,
      lotsBySymbol: state.lotsBySymbol,
      globalSettings: globalSettingsFromStore(live),
    };
    const saved = await pushPortfolioSnapshotSlice(dataUserId, slice, {
      force: true,
      allowEmptyHoldings: options?.allowEmptyHoldings,
      supabase,
    });
    if (saved.error) return `Cloud snapshot save failed: ${saved.error.message}`;
    if (saved.skipped) {
      const reason = snapshotSaveBlockReason(slice, options);
      return reason ? `Cloud snapshot was not saved (${reason}).` : "Cloud snapshot was not saved.";
    }
    return null;
  }

  async function applyImport(
    rows: CsvImportRow[],
    skipped: string[],
    defaults?: { defaultRetirementAccount?: boolean; defaultAccountName?: string },
    importedTrades: CsvImportTrade[] = [],
    rowErrors: string[] = [],
    cashAdjustments: CsvCashAdjustment[] = [],
    hasStatusColumn = false
  ) {
    const importedSymbols = [...new Set(rows.map((row) => row.symbol.toUpperCase()))];
    const currentSymbols = new Set(storeStocks.map((stock) => stock.symbol.toUpperCase()));
    const newSymbols = importedSymbols.filter((symbol) => !currentSymbols.has(symbol));
    const stockCap = trackedStockLimit(row ?? null, accountEmail);
    if (currentSymbols.size + newSymbols.length > stockCap) {
      setFlash({
        kind: "err",
        text: trackedStockLimitMessage(currentSymbols.size, row ?? null, accountEmail),
      });
      return;
    }

    updateImportProgress("Applying import", 58);
    const knownForImport = activeHoldingAccountNames(
      usePortfolioStore.getState().lotsBySymbol,
      usePortfolioStore.getState().fixedIncomeByAccount
    );
    const defaultAccountRaw = defaults?.defaultAccountName?.trim();
    const defaultAccountName = defaultAccountRaw
      ? upsertProfile(
          defaultAccountRaw,
          defaults?.defaultRetirementAccount ?? null,
          knownForImport
        )
      : undefined;
    const normalizedWithDefaults =
      defaults?.defaultRetirementAccount == null && !defaultAccountName
        ? rows
        : rows.map((row) =>
            row.qty > 0
              ? {
                  ...row,
                  isRetirementAccount:
                    row.isRetirementAccount == null ? defaults?.defaultRetirementAccount : row.isRetirementAccount,
                  account: defaultAccountName || row.account?.trim() || row.account,
                }
              : row
          );
    const tradesWithDefaults =
      !defaultAccountName
        ? importedTrades
        : importedTrades.map((trade) => ({
            ...trade,
            account: defaultAccountName || trade.account?.trim(),
          }));
    const normalizedRows = importMode === "watchlist" ? dedupeSymbolRows(rows) : rows;
    const importRows =
      importMode === "watchlist"
        ? normalizedRows.filter((row) => !hasExistingPositionData(row.symbol, storeStocks, lotsBySymbol))
        : normalizedRows;
    const cashWithDefaults =
      !defaultAccountName
        ? cashAdjustments
        : cashAdjustments.map((adj) => ({
            ...adj,
            account: defaultAccountName || adj.account?.trim(),
          }));
    const outcome = importCsvRows(
      importMode === "watchlist" ? importRows : normalizedWithDefaults,
      importMode,
      tradesWithDefaults,
      cashWithDefaults,
      { hasStatusColumn }
    );

    let snapshotWarning: string | null = null;

    if (outcome.splitAdjustedSymbols.length > 0 && hasSupabaseConfig()) {
      const supabase = createClient();
      for (let index = 0; index < outcome.splitAdjustedSymbols.length; index += 6) {
        await Promise.all(outcome.splitAdjustedSymbols.slice(index, index + 6).map((symbol) =>
          reimportDetectedSplitHistory(supabase, symbol)
        ));
      }
    }

    const importMutatedPortfolio =
      outcome.importedCount > 0 ||
      outcome.importedTradeCount > 0 ||
      outcome.netUpdates.length > 0 ||
      outcome.lotDetailUpdates.length > 0 ||
      outcome.prunedWatchlistCount > 0 ||
      Math.abs(outcome.cashAdjustedBy) > 1e-6 ||
      Math.abs(outcome.liquidationCashCredited) > 1e-6;

    if (outcome.importedSymbols.length > 0) {
      updateImportProgress("Loading market data", 76);
      await hydrateImportedSymbols(outcome.importedSymbols);
    }

    if (importMutatedPortfolio) {
      recalc();
      usePortfolioStore.setState({ lastRefreshAt: new Date().toISOString() });
      updateImportProgress("Saving snapshot", 92);
      snapshotWarning = await saveImportSnapshot();
    }

    const invalidNote =
      skipped.length > 0
        ? ` Skipped invalid tickers: ${skipped.slice(0, 8).join(", ")}${skipped.length > 8 ? "…" : ""}.`
        : "";
    const rowErrorNote =
      rowErrors.length > 0
        ? `Skipped invalid rows (${rowErrors.length}): ${rowErrors.slice(0, 8).join(" | ")}${rowErrors.length > 8 ? " | …" : ""}`
        : "";

    if (importMode === "watchlist") {
      const alreadyTracked = normalizedRows.length - outcome.addedCount;
      const preservedHoldings = normalizedRows.filter((row) =>
        hasExistingPositionData(row.symbol, storeStocks, lotsBySymbol)
      ).length;
      const trackedNote = alreadyTracked > 0 ? ` ${alreadyTracked} already tracked.` : "";
      const preservedNote =
        preservedHoldings > 0 ? ` Preserved ${preservedHoldings} existing holding${preservedHoldings === 1 ? "" : "s"} and lot history.` : "";
      setFlash({
        kind: "ok",
        text: `Imported ${outcome.addedCount} new watchlist symbol(s).${trackedNote}${preservedNote}${invalidNote}${rowErrorNote ? `\n${rowErrorNote}` : ""}`,
      });
      return;
    }

    const prunedNote =
      outcome.prunedWatchlistCount > 0
        ? ` Removed ${outcome.prunedWatchlistCount} stale watchlist-only symbol(s).`
        : "";
    const beforeImportSymbols = new Set(storeStocks.map((stock) => stock.symbol.toUpperCase()));
    const buyUpdates = outcome.netUpdates.filter((update) => update.action === "BUY" && !beforeImportSymbols.has(update.symbol));
    const addUpdates = outcome.netUpdates.filter((update) => update.action === "BUY" && beforeImportSymbols.has(update.symbol));
    const soldUpdates = outcome.netUpdates.filter((update) => update.action === "SELL");
    const describeUpdates = (updates: Array<{ symbol: string; qty: number; account?: string }>, sign: "+" | "-") =>
      updates
        .map((update) => {
          const account = update.account ? ` (${update.account})` : "";
          return `${update.symbol} ${sign}${formatNumberMax2(update.qty)}${account}`;
        })
        .join("\n  ");

    const hasDeltaUpdates = buyUpdates.length + addUpdates.length + soldUpdates.length > 0;
    const hasStructuralUpdates = outcome.lotDetailUpdates.length > 0;
    const cashAdjustmentNote =
      Math.abs(outcome.cashAdjustedBy) > 1e-6
        ? `Cash ${outcome.cashAdjustedBy > 0 ? "increased" : "decreased"} by ${formatCurrency(Math.abs(outcome.cashAdjustedBy))} from CSV holdings updates.`
        : "";

    const structuralSummary =
      hasStructuralUpdates && !hasDeltaUpdates
        ? [
            "CSV lot details updated.",
            `Updated lots: ${outcome.lotDetailUpdates.map((symbol) => symbol).join(", ")}`,
          ].join("\n")
        : "";

    const summaryText = hasDeltaUpdates
      ? [
          "CSV updates applied.",
          `Buy: ${buyUpdates.length}${buyUpdates.length > 0 ? `\n  ${describeUpdates(buyUpdates, "+")}` : ""}`,
          `Add: ${addUpdates.length}${addUpdates.length > 0 ? `\n  ${describeUpdates(addUpdates, "+")}` : ""}`,
          `Sold: ${soldUpdates.length}${soldUpdates.length > 0 ? `\n  ${describeUpdates(soldUpdates, "-")}` : ""}`,
          cashAdjustmentNote,
        ]
          .filter(Boolean)
          .join("\n")
      : structuralSummary || "No updates detected from CSV.";

    setFlash({
      kind: "ok",
      text: [summaryText, prunedNote.trim(), invalidNote.trim(), rowErrorNote, snapshotWarning ?? ""].filter(Boolean).join("\n"),
    });
  }

  function onPickFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      void (async () => {
        try {
          beginImportProgress("Reading CSV file", 16);
          const text = String(reader.result ?? "");
          if (importMode === "portfolio" && shouldShowCsvMapping(text)) {
            const headers = extractCsvHeaders(text);
            const mapping = suggestCsvColumnMapping(headers, loadSavedMappingMemory());
            const detectedAccounts = csvDetectedAccountNames(text);
            const gate = holdingsImportGate(text);
            if (gate.kind === "import") {
              updateImportProgress("Parsing CSV", 36);
              const res = await parsePortfolioCsv(text, { columnMapping: mapping });
              if (!res.ok) {
                setFlash({ kind: "err", text: res.error });
                finishImportProgress();
                return;
              }
              await applyImport(res.rows, res.skipped, undefined, res.trades, res.rowErrors, res.cashAdjustments, csvHasStatusColumn(text));
              updateImportProgress("Finishing import", 100);
              finishImportProgress();
              return;
            }
            // Mapping/profile is the next step; do not block load with a row-fix error.
            setSavedPresets((current) => (current.length > 0 ? current : loadSavedMappingPresets()));
            const knownForDetected = activeHoldingAccountNames(
              usePortfolioStore.getState().lotsBySymbol,
              usePortfolioStore.getState().fixedIncomeByAccount
            );
            setPendingMappingImport({
              text,
              headers,
              mapping,
              defaultAccountName:
                detectedAccounts.length === 1
                  ? upsertProfile(detectedAccounts[0], null, knownForDetected)
                  : "",
              defaultRetirementAccount: "",
              activePresetId: null,
              accountsPopulated: csvHasPopulatedAccountColumn(text),
            });
            finishImportProgress();
            return;
          }

          updateImportProgress("Parsing CSV", 36);
          if (importMode === "watchlist") {
            const res = parseWatchlistCsv(text);
            if (!res.ok) {
              setFlash({ kind: "err", text: res.error });
              finishImportProgress();
              return;
            }
            await applyImport(res.rows, res.skipped, undefined, []);
          } else {
            const res = await parsePortfolioCsv(text);
            if (!res.ok) {
              setFlash({ kind: "err", text: res.error });
              finishImportProgress();
              return;
            }
            await applyImport(res.rows, res.skipped, undefined, res.trades, res.rowErrors, res.cashAdjustments, csvHasStatusColumn(text));
          }
          updateImportProgress("Finishing import", 100);
        } catch (error) {
          setFlash({
            kind: "err",
            text: error instanceof Error ? error.message : "CSV import failed.",
          });
        } finally {
          window.setTimeout(() => finishImportProgress(), 350);
        }
      })();
    };
    reader.readAsText(file, "utf-8");
  }

  function onExport() {
    const holdings = toExport.filter(
      (s) =>
        !s.symbol.startsWith("$") &&
        (s.quantity > 0 ||
          (lotsBySymbol[s.symbol]?.open.length ?? 0) > 0 ||
          (lotsBySymbol[s.symbol]?.sold.length ?? 0) > 0)
    );
    if (holdings.length === 0) {
      setFlash({ kind: "err", text: "No holdings to export yet." });
      return;
    }
    downloadCsv(exportFilename, exportPortfolioCsv(holdings, lotsBySymbol));
    setFlash({ kind: "ok", text: "Holdings CSV downloaded." });
  }

  function onExportWatchlist() {
    const watchlist = toExport.filter(
      (s) =>
        s.quantity === 0 &&
        (lotsBySymbol[s.symbol]?.open.length ?? 0) === 0 &&
        (lotsBySymbol[s.symbol]?.sold.length ?? 0) === 0
    );
    if (watchlist.length === 0) {
      setFlash({ kind: "err", text: "No watchlist-only symbols to export." });
      return;
    }
    const base = exportFilename.replace(/\.csv$/i, "");
    downloadCsv(`${base}_watchlist.csv`, exportWatchlistCsv(watchlist));
    setFlash({ kind: "ok", text: "Watchlist CSV downloaded." });
  }

  async function onDeleteHoldings() {
    clearAllHoldingsKeepingWatchlist();
    recalc({ shouldRecalculateLimits: false, recordMutation: false });
    const cleared = usePortfolioStore.getState();
    const snapshotError = await saveImportSnapshot(
      { allowEmptyHoldings: true },
      {
        cashBalance: cleared.cashBalance,
        fixedIncomeByAccount: cleared.fixedIncomeByAccount,
        stocks: cleared.stocks,
        lotsBySymbol: cleared.lotsBySymbol,
      }
    );
    setFlash({
      kind: snapshotError ? "err" : "ok",
      text: snapshotError
        ? `Deleted all holdings and credited each account, but the snapshot did not save. ${snapshotError}`
        : "Deleted all holdings and lot history. Each account was credited for those shares at the latest price, symbols stayed on your watchlist, and a snapshot was saved.",
    });
  }

  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
      <input
        ref={fileRef}
        type="file"
        accept=".csv,text/csv,text/plain"
        className="sr-only"
        aria-label={importLabel}
        onChange={onPickFile}
      />
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={importBusy}
          className={`ui-hover-pop rounded-lg border border-primary/40 bg-background font-medium text-foreground dark:border-primary/30 ${
            compact ? "px-2.5 py-1.5 text-xs" : "px-3 py-2 text-sm"
          } ${importBusy ? "cursor-wait opacity-60" : ""}`}
        >
          {importLabel}
        </button>
        {importMode === "portfolio" ? (
          <button
            type="button"
            onClick={onExport}
            disabled={importBusy}
            className={`ui-hover-pop rounded-lg border border-primary/40 bg-background font-medium text-foreground dark:border-primary/30 ${
              compact ? "px-2.5 py-1.5 text-xs" : "px-3 py-2 text-sm"
            } ${importBusy ? "cursor-wait opacity-60" : ""}`}
          >
            Export Holdings
          </button>
        ) : (
          <button
            type="button"
            onClick={onExportWatchlist}
            disabled={importBusy}
            className={`ui-hover-pop rounded-lg border border-border bg-background font-medium text-foreground dark:border-white/10 ${
              compact ? "px-2.5 py-1.5 text-xs" : "px-3 py-2 text-sm"
            } ${importBusy ? "cursor-wait opacity-60" : ""}`}
          >
            Export Watchlist
          </button>
        )}
        {importMode === "portfolio" ? (
          <button
            type="button"
            onClick={() => setDeleteHoldingsOpen(true)}
            disabled={importBusy || storeStocks.every((stock) => stock.quantity <= 0)}
            className={`ui-hover-pop rounded-lg border border-error/45 bg-background font-medium text-error dark:border-error/35 ${
              compact ? "px-2.5 py-1.5 text-xs" : "px-3 py-2 text-sm"
            } ${importBusy || storeStocks.every((stock) => stock.quantity <= 0) ? "cursor-not-allowed opacity-60" : ""}`}
          >
            Delete Holdings
          </button>
        ) : null}
      </div>
      {importBusy ? (
        <div className="min-w-[14rem] flex-1">
          <div className="h-2 overflow-hidden rounded-full bg-border/80 dark:bg-white/[0.08]">
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-300 ease-out"
              style={{ width: `${progress.value}%` }}
            />
          </div>
          <p className={`mt-1 ${compact ? "text-[11px]" : "text-xs"} text-subtle`} role="status" aria-live="polite">
            {progress.label}…
          </p>
        </div>
      ) : null}
      <AppModal
        open={pendingMappingImport != null}
        onClose={() => setPendingMappingImport(null)}
        size="lg"
        titleId="csv-mapping-title"
        describedById="csv-mapping-description"
      >
        <ModalSection className="border-b border-border px-5 pb-4 pt-5 dark:border-foreground/10">
          <h2 id="csv-mapping-title" className="text-lg font-semibold tracking-tight text-foreground">
            Map CSV columns
          </h2>
          <p id="csv-mapping-description" className="mt-2 text-sm leading-relaxed text-subtle">
            Match your file’s columns to the iOS import fields before importing. `Symbol` is required. For holdings, `Quantity` and `Price` must both be mapped. If both are left
            blank, the row imports as watchlist-only.
          </p>
        </ModalSection>
        <ModalSection className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <div className="space-y-3">
            {importMode === "portfolio" ? (
              <>
                <div className="rounded-2xl border border-border/80 bg-background/60 p-3">
                  <div className="flex flex-col gap-3">
                    <div>
                      <p className="text-sm font-medium text-foreground">* Mapping Profile</p>
                      <p className="mt-1 text-xs text-subtle">Apply a previously saved mapping profile, including profile name and account type defaults, before reviewing the column matches.</p>
                    </div>
                    {savedPresets.length > 0 ? (
                      <div className="space-y-2">
                        {savedPresets.map((preset) => {
                          const isActive = pendingMappingImport?.activePresetId === preset.id;
                          return (
                            <div
                              key={preset.id}
                              className={`flex flex-col gap-2 rounded-xl border p-3 sm:flex-row sm:items-center sm:justify-between ${isActive ? "border-primary/60 bg-primary/10" : "border-border/80 bg-elevated/60"}`}
                            >
                              <div className="min-w-0">
                                <p className="truncate text-sm font-medium text-foreground">{preset.name}</p>
                                <p className="mt-1 text-xs text-subtle">{describePreset(preset)}</p>
                              </div>
                              <div className="flex flex-wrap gap-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPendingMappingImport((current) =>
                                      current
                                        ? {
                                            ...current,
                                            mapping: preset.mapping,
                                            defaultAccountName: preset.defaultAccountName,
                                            defaultRetirementAccount: preset.defaultRetirementAccount,
                                            activePresetId: preset.id,
                                          }
                                        : current
                                    );
                                  }}
                                  className="ui-hover-spotlight rounded-lg border border-primary/40 bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground"
                                >
                                  Apply
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const next = removeSavedMappingPreset(preset.id);
                                    setSavedPresets(next);
                                    void saveCloudSavedPresets(next);
                                    setPendingMappingImport((current) =>
                                      current && current.activePresetId === preset.id
                                        ? { ...current, activePresetId: null }
                                        : current
                                    );
                                  }}
                                  className="ui-hover-pop rounded-lg border border-border px-3 py-2 text-sm text-foreground"
                                >
                                  Delete
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-xs text-subtle">No saved mappings yet.</p>
                    )}
                  </div>
                </div>
                <div className="grid gap-2 rounded-xl border border-border/80 bg-background/60 p-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
                  <div>
                    <p className="text-sm font-medium text-foreground">{pendingMappingImport?.accountsPopulated ? "Account Profile" : "* Account Profile"}</p>
                    <p className="mt-1 text-xs text-subtle">Choose an existing account profile or enter a new name. A name here is used for every imported lot.</p>
                  </div>
                  <input
                    value={pendingMappingImport?.defaultAccountName ?? ""}
                    onChange={(e) => {
                      const value = e.target.value;
                      setPendingMappingImport((current) => (current ? { ...current, defaultAccountName: value } : current));
                    }}
                    placeholder="Brokerage, IRA, Roth, Taxable…"
                    className={`${fieldInputClass} w-full rounded-lg px-3 py-2 text-sm`}
                  />
                </div>
                {!pendingMappingImport?.accountsPopulated ? (
                <div className="grid gap-2 rounded-xl border border-border/80 bg-background/60 p-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
                  <div>
                    <p className="text-sm font-medium text-foreground">* Taxable or Retirement?</p>
                    <p className="mt-1 text-xs text-subtle">Required. Saved with the profile and applied to holding lots when no account type column is mapped.</p>
                  </div>
                  <select
                    value={pendingMappingImport?.defaultRetirementAccount ?? ""}
                    onChange={(e) => {
                      const value = e.target.value as "no" | "yes" | "";
                      setPendingMappingImport((current) => (current ? { ...current, defaultRetirementAccount: value } : current));
                    }}
                    className={`${fieldInputClass} w-full rounded-lg px-3 py-2 text-sm`}
                  >
                    <option value="">Select...</option>
                    <option value="no">Taxable</option>
                    <option value="yes">Retirement</option>
                  </select>
                </div>
                ) : null}
              </>
            ) : null}

            <div className="rounded-xl border border-border/80 bg-background/60 p-3">
              <p className="text-sm font-medium text-foreground">Column Mapping</p>
              <p className="mt-1 text-xs text-subtle">
                {importMode === "portfolio"
                  ? "Map your CSV column headers to the iOS holdings import fields. Symbol, Qty, and Avg cost are required."
                  : "Map your CSV column headers to the iOS watchlist import fields. Symbol is required. Holding columns are ignored."}
              </p>
            </div>
            {mappingFields.filter((field) => !HIDDEN_MAPPING_FIELDS.has(field.key)).map((field) => {
              const fieldKey = field.key;
              return (
                <div key={fieldKey} className="grid gap-2 rounded-xl border border-border/80 bg-background/60 p-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
                  <div>
                    <p className="text-sm font-medium text-foreground">
                      {field.label}
                      {field.required && <span className="ml-1 text-xs text-[color:var(--status-loss)]">*</span>}
                    </p>
                    <p className="mt-1 text-xs text-subtle">{field.description}</p>
                  </div>
                  <select
                    value={
                      isBlankMappingValue(pendingMappingImport?.mapping[fieldKey])
                        ? "none"
                        : pendingMappingImport?.mapping[fieldKey] ?? "none"
                    }
                    onChange={(e) => {
                      const value = e.target.value;
                      setPendingMappingImport((current) =>
                        current
                          ? {
                              ...current,
                              mapping: {
                                ...current.mapping,
                                [fieldKey]: value,
                              },
                            }
                          : current
                      );
                    }}
                    className={`${fieldInputClass} w-full rounded-lg px-3 py-2 text-sm`}
                  >
                    <option value="none">None</option>
                    {(pendingMappingImport?.headers ?? [])
                      .filter((header) => !isBlankMappingValue(header))
                      .map((header) => (
                      <option key={`${fieldKey}:${header}`} value={header}>
                        {header}
                      </option>
                    ))}
                  </select>
                </div>
              );
            })}
          </div>
        </ModalSection>
        <ModalSection className="flex flex-wrap justify-end gap-2 border-t border-border px-4 py-4 dark:border-foreground/10">
          <button
            type="button"
            onClick={() => setPendingMappingImport(null)}
            disabled={progress.active}
            className="ui-hover-pop rounded-lg border border-border px-4 py-2 text-sm text-foreground"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              if (!pendingMappingImport) return;
              void (async () => {
                try {
                  beginImportProgress("Saving column mapping", 18);
                  saveMappingMemory(pendingMappingImport.mapping);
                  const presetName = pendingMappingImport.accountsPopulated
                    ? ""
                    : pendingMappingImport.defaultAccountName.trim();
                  if (presetName) {
                    const next = upsertSavedMappingPreset({
                      id: pendingMappingImport.activePresetId ?? undefined,
                      name: presetName,
                      mapping: pendingMappingImport.mapping,
                      defaultAccountName: pendingMappingImport.defaultAccountName,
                      defaultRetirementAccount: pendingMappingImport.defaultRetirementAccount === "yes" ? "yes" : "no",
                    });
                    setSavedPresets(next);
                    void saveCloudSavedPresets(next);
                    const savedPreset = next.find((preset) => preset.id === (pendingMappingImport.activePresetId ?? next[0]?.id));
                    if (savedPreset) {
                      setPendingMappingImport((current) => (current ? { ...current, activePresetId: savedPreset.id } : current));
                    }
                  }
                  updateImportProgress("Parsing CSV", 36);
                  const res = await parsePortfolioCsv(pendingMappingImport.text, {
                    columnMapping: pendingMappingImport.mapping,
                  });
                  if (!res.ok) {
                    setFlash({ kind: "err", text: res.error });
                    return;
                  }
                  await applyImport(
                    res.rows,
                    res.skipped,
                    {
                      defaultAccountName: pendingMappingImport.defaultAccountName,
                      defaultRetirementAccount:
                        pendingMappingImport.mapping.retirementAccount &&
                        pendingMappingImport.mapping.retirementAccount.toLowerCase() !== "none"
                          ? undefined
                          : pendingMappingImport.defaultRetirementAccount === "yes",
                    },
                    res.trades,
                    res.rowErrors,
                    res.cashAdjustments,
                    csvHasStatusColumn(pendingMappingImport.text)
                  );
                  updateImportProgress("Finishing import", 100);
                  setPendingMappingImport(null);
                } catch (error) {
                  setFlash({
                    kind: "err",
                    text: error instanceof Error ? error.message : "CSV import failed.",
                  });
                } finally {
                  window.setTimeout(() => finishImportProgress(), 350);
                }
              })();
            }}
            disabled={progress.active || !canSubmitMappingImport(pendingMappingImport)}
            className={`ui-hover-spotlight rounded-lg border border-primary/40 bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground ${
              progress.active || !canSubmitMappingImport(pendingMappingImport) ? "cursor-not-allowed opacity-70" : ""
            }`}
          >
            {progress.active ? "Importing…" : importLabel}
          </button>
        </ModalSection>
      </AppModal>

      <AppModal
        open={flash != null}
        onClose={() => setFlash(null)}
        size="sm"
        titleId="csv-import-status-title"
        describedById="csv-import-status-description"
      >
        <ModalSection className="border-b border-border px-5 pb-4 pt-5 dark:border-foreground/10">
          <h2 id="csv-import-status-title" className="text-lg font-semibold tracking-tight text-foreground">
            {flash?.kind === "err" ? "CSV error" : "CSV status"}
          </h2>
        </ModalSection>
        <ModalSection className="px-5 py-4">
          <p
            id="csv-import-status-description"
            className={`whitespace-pre-line text-sm leading-relaxed ${flash?.kind === "err" ? "text-error" : "text-subtle"}`}
            role="status"
          >
            {flash?.text}
          </p>
        </ModalSection>
        <ModalSection className="flex justify-end border-t border-border px-4 py-4 dark:border-foreground/10">
          <button
            type="button"
            onClick={() => setFlash(null)}
            className="ui-hover-spotlight rounded-lg border border-primary/40 bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
          >
            Close
          </button>
        </ModalSection>
      </AppModal>

      <AppModal
        open={presetPendingDelete != null}
        onClose={() => setPresetPendingDelete(null)}
        size="sm"
        titleId="csv-delete-preset-title"
        describedById="csv-delete-preset-description"
      >
        <ModalSection className="border-b border-border px-5 pb-4 pt-5 dark:border-foreground/10">
          <h2 id="csv-delete-preset-title" className="text-lg font-semibold tracking-tight text-foreground">
            Delete saved mapping?
          </h2>
        </ModalSection>
        <ModalSection className="px-5 py-4">
          <p id="csv-delete-preset-description" className="text-sm leading-relaxed text-subtle">
            {presetPendingDelete
              ? `This will permanently remove “${presetPendingDelete.name}”.`
              : "This will permanently remove the selected mapping preset."}
          </p>
        </ModalSection>
        <ModalSection className="flex justify-end gap-2 border-t border-border px-4 py-4 dark:border-foreground/10">
          <button
            type="button"
            onClick={() => setPresetPendingDelete(null)}
            className="ui-hover-pop rounded-lg border border-border px-4 py-2 text-sm text-foreground"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              if (!presetPendingDelete) return;
              const next = removeSavedMappingPreset(presetPendingDelete.id);
              setSavedPresets(next);
              void saveCloudSavedPresets(next);
              setPendingMappingImport((current) =>
                current && current.activePresetId === presetPendingDelete.id
                  ? {
                      ...current,
                      activePresetId: null,
                    }
                  : current
              );
              setPresetPendingDelete(null);
            }}
            className="ui-hover-spotlight rounded-lg border border-error/45 bg-error-bg px-4 py-2 text-sm font-semibold text-error"
          >
            Delete
          </button>
        </ModalSection>
      </AppModal>

      <ConfirmModal
        open={deleteHoldingsOpen}
        onClose={() => setDeleteHoldingsOpen(false)}
        onConfirm={() => {
          void onDeleteHoldings();
        }}
        title="Delete all holdings?"
        description="This clears every current holding and credits each account for those shares at the latest price. Open and closed lot history is deleted. Symbols stay on the watchlist. Fixed income is unchanged."
        confirmLabel="Delete Holdings"
        cancelLabel="Cancel"
        variant="danger"
      />
    </div>
  );
}
