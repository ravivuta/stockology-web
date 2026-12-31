"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Check, CircleHelp, Download, Ellipsis, Trash2 } from "lucide-react";
import { createClient, hasSupabaseConfig } from "@/lib/supabase/client";
import { ACTIVE_DATA_USER_KEY } from "@/lib/clear-portfolio-client-state";
import { resolveStocksPmDataUserId } from "@/lib/resolve-stocks-pm-data-user-id";
import { globalSettingsFromStore, snapshotSaveBlockReason, type PortfolioSlice } from "@/lib/portfolio-cloud-sync";
import { syncStocksPmAuthUser } from "@/lib/stocks-pm-account";
import { pushPortfolioSnapshotSlice } from "@/lib/portfolio-snapshot-client";
import { fetchTickerHydrationFromTables, supplementalFetchEtDay, type TickerHydrationPriceRow } from "@/lib/ticker-direct-hydration";
import { recordIndexQuotes, recordSupplementalSuccess, recordTickerSuccess } from "@/lib/ticker-day-pull";
import { reimportDetectedSplitHistory } from "@/lib/supabase-stock-history";
import { recordLiveHistoricalPrice } from "@/lib/historical-price-cache";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { recordImportCorrection, usePortfolioStore, type CsvCashMode, type StockHolding } from "@/store/portfolioStore";
import { useSubscriptionGate } from "@/hooks/useSubscriptionGate";
import { trackedStockLimit, trackedStockLimitMessage } from "@/lib/subscription-limits";
import {
  parsePortfolioCsv,
  parseWatchlistCsv,
  shouldShowCsvMapping,
  holdingsImportGate,
  csvHasPopulatedAccountColumn,
  csvDetectedAccountNames,
  suggestCsvColumnMapping,
  extractCsvHeaders,
  csvHasStatusColumn,
  exportPortfolioCsv,
  exportWatchlistCsv,
  downloadCsv,
  type CsvExportStock,
  type CsvImportTrade,
  type CsvImportRow,
  type CsvCashAdjustment,
} from "@/lib/csvPortfolio";
import { AppModal } from "@/components/ui/AppModal";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { Button, IconButton } from "@/components/ui/kit";
import { CsvImportDialog, type ImportResult, type ImportStep, type ParsedImport, type PendingImport } from "@/components/portfolio/CsvImportDialog";
import {
  loadSavedMappingMemory,
  loadSavedMappingPresets,
  normalizeCloudPreset,
  persistSavedMappingPresets,
  removeSavedMappingPreset,
  saveMappingMemory,
  upsertSavedMappingPreset,
  type CsvMappingsFunctionResponse,
  type SavedCsvMappingPreset,
} from "@/components/portfolio/csvMappingPresets";
import { parseStockPeg } from "@/lib/stock-metric-parse";
import { formatCurrency } from "@/lib/numberFormat";
import { activeHoldingAccountNames } from "@/lib/cash-accounts";
import { upsertProfile } from "@/lib/account-profiles";
import { cn } from "@/lib/utils";

type Props = {
  exportFilename: string;
  /** Defaults to all symbols in the store (same as iOS: full tracked list). */
  exportStocks?: CsvExportStock[];
  compact?: boolean;
  importMode?: "portfolio" | "watchlist";
};

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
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


/** Import, export and delete. Opening `/portfolio?import=1` starts the holdings import. */
export function CsvImportExportBar({
  exportFilename,
  exportStocks,
  compact = false,
  importMode = "portfolio",
}: Props) {
  const importCsvRows = usePortfolioStore((s) => s.importCsvRows);
  const clearAllHoldingsKeepingWatchlist = usePortfolioStore((s) => s.clearAllHoldingsKeepingWatchlist);
  const recalc = usePortfolioStore((s) => s.recalcMetrics);
  const updateStock = usePortfolioStore((s) => s.updateStock);
  const storeStocks = usePortfolioStore((s) => s.stocks);
  const [userId, setUserId] = useState<string | undefined>();
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const { row } = useSubscriptionGate(userId);
  const lotsBySymbol = usePortfolioStore((s) => s.lotsBySymbol);
  const fixedIncomeByAccount = usePortfolioStore((s) => s.fixedIncomeByAccount);
  const toExport = exportStocks ?? storeStocks;

  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<ImportStep>("file");
  const [pending, setPending] = useState<PendingImport | null>(null);
  const [parsed, setParsed] = useState<ParsedImport | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [cashMode, setCashMode] = useState<CsvCashMode>("snapshot");
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState({ label: "", value: 0 });
  const [savedPresets, setSavedPresets] = useState<SavedCsvMappingPreset[]>([]);

  const [message, setMessage] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [exported, setExported] = useState(false);
  const [deleteHoldingsOpen, setDeleteHoldingsOpen] = useState(false);
  // Only the import's own work locks the buttons. importCsvRows already cancels background optimization.
  const importBusy = step === "working";

  const startImport = useCallback(() => {
    setOpen(true);
    if (importBusy) return;
    setStep("file");
    setPending(null);
    setParsed(null);
    setResult(null);
    setError(null);
  }, [importBusy]);

  const importRequested = useSearchParams().get("import") === "1" && importMode === "portfolio";
  useEffect(() => {
    if (!importRequested) return;
    startImport();
    window.history.replaceState(null, "", window.location.pathname);
  }, [importRequested, startImport]);

  useEffect(() => {
    if (!exported) return;
    const timer = window.setTimeout(() => setExported(false), 2400);
    return () => window.clearTimeout(timer);
  }, [exported]);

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
          recordIndexQuotes({ [sym]: priceRow });
          if (supplementalFetched.includes(sym)) recordTickerSuccess([sym]);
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
          recordSupplementalSuccess([sym]);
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
  ): Promise<ImportResult> {
    const importedSymbols = [...new Set(rows.map((row) => row.symbol.toUpperCase()))];
    const currentSymbols = new Set(storeStocks.map((stock) => stock.symbol.toUpperCase()));
    const newSymbols = importedSymbols.filter((symbol) => !currentSymbols.has(symbol));
    const stockCap = trackedStockLimit(row ?? null, accountEmail);
    if (currentSymbols.size + newSymbols.length > stockCap) {
      throw new Error(trackedStockLimitMessage(currentSymbols.size, row ?? null, accountEmail));
    }

    setProgress({ label: "Applying import", value: 58 });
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
    if (importMode === "portfolio") {
      const missingAccount =
        normalizedWithDefaults.some((row) => row.qty > 0 && !row.account?.trim()) ||
        tradesWithDefaults.some((trade) => !trade.account?.trim()) ||
        cashWithDefaults.some((adj) => Math.abs(adj.amount) > 1e-6 && !adj.account?.trim());
      if (missingAccount) {
        throw new Error("Account is required for every holding, trade, and cash row.");
      }
    }
    const outcome = importCsvRows(
      importMode === "watchlist" ? importRows : normalizedWithDefaults,
      importMode,
      tradesWithDefaults,
      cashWithDefaults,
      { hasStatusColumn, cashMode }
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

    try {
      if (outcome.importedSymbols.length > 0) {
        setProgress({ label: "Loading market data", value: 76 });
        await hydrateImportedSymbols(outcome.importedSymbols);
      }
    } finally {
      if (importMode === "portfolio") {
        recordImportCorrection(outcome.corrections ?? [], outcome.cashFlow ?? 0, usePortfolioStore.getState().stocks);
      }
    }

    if (importMutatedPortfolio) {
      recalc();
      usePortfolioStore.setState({ lastRefreshAt: new Date().toISOString() });
      setProgress({ label: "Saving snapshot", value: 92 });
      snapshotWarning = await saveImportSnapshot();
    }

    const warnings = [
      snapshotWarning ?? "",
      skipped.length > 0 ? `Not valid tickers, so left out: ${skipped.join(", ")}.` : "",
      ...rowErrors,
    ].filter(Boolean);

    if (importMode === "watchlist") {
      const alreadyTracked = normalizedRows.length - outcome.addedCount;
      const preservedHoldings = normalizedRows.filter((row) =>
        hasExistingPositionData(row.symbol, storeStocks, lotsBySymbol)
      ).length;
      return {
        title:
          outcome.addedCount > 0
            ? `${plural(outcome.addedCount, "symbol")} added to your watchlist`
            : "No new symbols to add",
        groups: [],
        notes: [
          alreadyTracked > 0 ? `${alreadyTracked} already on your list.` : "",
          preservedHoldings > 0 ? `${plural(preservedHoldings, "holding")} you own kept as ${preservedHoldings === 1 ? "it was" : "they were"}.` : "",
        ].filter(Boolean),
        warnings,
      };
    }

    const heldBefore = new Set(storeStocks.filter((stock) => stock.quantity > 0).map((stock) => stock.symbol.toUpperCase()));
    // The store sells holdings the file leaves out, but does not list them in netUpdates.
    const reported = new Set(outcome.netUpdates.map((update) => update.symbol.toUpperCase()));
    const quantityNow = new Map(usePortfolioStore.getState().stocks.map((stock) => [stock.symbol, stock.quantity]));
    const leftOut = storeStocks
      .filter((stock) => !stock.symbol.startsWith("$") && !reported.has(stock.symbol.toUpperCase()))
      .filter((stock) => (quantityNow.get(stock.symbol) ?? 0) < stock.quantity - 1e-6)
      .map((stock) => stock.symbol);
    const groups: ImportResult["groups"] = [
      {
        label: "New holdings",
        side: "BUY" as const,
        updates: outcome.netUpdates.filter((update) => update.action === "BUY" && !heldBefore.has(update.symbol)),
      },
      {
        label: "Added to",
        side: "BUY" as const,
        updates: outcome.netUpdates.filter((update) => update.action === "BUY" && heldBefore.has(update.symbol)),
      },
      { label: "Sold", side: "SELL" as const, updates: outcome.netUpdates.filter((update) => update.action === "SELL") },
    ].filter((group) => group.updates.length > 0);
    const lotsOnly = groups.length === 0 && outcome.lotDetailUpdates.length > 0;

    return {
      title: groups.length > 0 ? "Your portfolio is up to date" : lotsOnly ? "Lot details updated" : leftOut.length > 0 ? "Your portfolio is up to date" : "Nothing changed",
      groups,
      notes: [
        leftOut.length > 0 ? `Marked as sold where the file leaves them out: ${leftOut.join(", ")}.` : "",
        groups.length === 0 && !lotsOnly && leftOut.length === 0 ? "Everything in this file was already in your portfolio." : "",
        lotsOnly ? `Updated lots: ${outcome.lotDetailUpdates.join(", ")}.` : "",
        Math.abs(outcome.cashAdjustedBy) > 1e-6
          ? `Cash ${outcome.cashAdjustedBy > 0 ? "went up" : "went down"} by ${formatCurrency(Math.abs(outcome.cashAdjustedBy))}.`
          : "",
        outcome.prunedWatchlistCount > 0 ? `Removed ${plural(outcome.prunedWatchlistCount, "old watchlist symbol")}.` : "",
      ].filter(Boolean),
      warnings,
    };
  }

  function readFile(file: File) {
    setError(null);
    const reader = new FileReader();
    reader.onerror = () => setError("That file could not be read. Try choosing it again.");
    reader.onload = () => {
      void (async () => {
        try {
          const text = String(reader.result ?? "");
          const base: PendingImport = {
            fileName: file.name,
            text,
            needsMapping: false,
            headers: [],
            mapping: {},
            defaultAccountName: "",
            defaultRetirementAccount: "",
            activePresetId: null,
            accountsPopulated: false,
            detectedAccounts: [],
          };
          if (importMode === "portfolio" && shouldShowCsvMapping(text)) {
            const headers = extractCsvHeaders(text);
            const mapping = suggestCsvColumnMapping(headers, loadSavedMappingMemory());
            const detectedAccounts = csvDetectedAccountNames(text);
            // Files that already say everything skip the matching steps.
            if (holdingsImportGate(text).kind === "import") {
              await check({ ...base, headers, mapping, detectedAccounts });
              return;
            }
            setSavedPresets((current) => (current.length > 0 ? current : loadSavedMappingPresets()));
            const knownForDetected = activeHoldingAccountNames(
              usePortfolioStore.getState().lotsBySymbol,
              usePortfolioStore.getState().fixedIncomeByAccount
            );
            setPending({
              ...base,
              needsMapping: true,
              headers,
              mapping,
              detectedAccounts,
              defaultAccountName:
                detectedAccounts.length === 1 ? upsertProfile(detectedAccounts[0], null, knownForDetected) : "",
              accountsPopulated: csvHasPopulatedAccountColumn(text),
            });
            setStep("columns");
            return;
          }
          await check(base);
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : "CSV import failed.");
        }
      })();
    };
    reader.readAsText(file, "utf-8");
  }

  /** Reads the rows without changing anything, then shows them. */
  async function check(next: PendingImport) {
    setError(null);
    const mapped = next.headers.length > 0;
    const res =
      importMode === "watchlist"
        ? parseWatchlistCsv(next.text)
        : await parsePortfolioCsv(next.text, mapped ? { columnMapping: next.mapping } : undefined);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setPending(next);
    setParsed({ trades: [], rowErrors: [], cashAdjustments: [], ...res });
    const ownsHoldings = usePortfolioStore.getState().stocks.some((stock) => !stock.symbol.startsWith("$") && stock.quantity > 0);
    setCashMode(ownsHoldings ? "trades" : "snapshot");
    setStep("check");
  }

  async function confirmImport() {
    if (!pending || !parsed) return;
    setError(null);
    setProgress({ label: "Reading rows", value: 18 });
    setStep("working");
    try {
      if (pending.needsMapping) {
        saveMappingMemory(pending.mapping);
        const presetName = pending.accountsPopulated ? "" : pending.defaultAccountName.trim();
        if (presetName) {
          const next = upsertSavedMappingPreset({
            id: pending.activePresetId ?? undefined,
            name: presetName,
            mapping: pending.mapping,
            defaultAccountName: pending.defaultAccountName,
            defaultRetirementAccount: pending.defaultRetirementAccount === "yes" ? "yes" : "no",
          });
          setSavedPresets(next);
          void saveCloudSavedPresets(next);
        }
      }
      const outcome = await applyImport(
        parsed.rows,
        parsed.skipped,
        pending.needsMapping
          ? {
              defaultAccountName: pending.defaultAccountName,
              defaultRetirementAccount:
                pending.mapping.retirementAccount && pending.mapping.retirementAccount.toLowerCase() !== "none"
                  ? undefined
                  : pending.defaultRetirementAccount === "yes",
            }
          : undefined,
        parsed.trades,
        parsed.rowErrors,
        parsed.cashAdjustments,
        importMode === "portfolio" && csvHasStatusColumn(pending.text)
      );
      setResult(outcome);
      setStep("done");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "CSV import failed.");
      setStep("check");
    }
    // The dialog may have been closed while this ran: bring the outcome back.
    setOpen(true);
  }

  function deletePreset(id: string) {
    const next = removeSavedMappingPreset(id);
    setSavedPresets(next);
    void saveCloudSavedPresets(next);
    setPending((current) => (current && current.activePresetId === id ? { ...current, activePresetId: null } : current));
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
      setMessage({ kind: "err", text: "You have no holdings to export yet." });
      return;
    }
    downloadCsv(exportFilename, exportPortfolioCsv(holdings, lotsBySymbol));
    setExported(true);
  }

  function onExportWatchlist() {
    const watchlist = toExport.filter(
      (s) =>
        s.quantity === 0 &&
        (lotsBySymbol[s.symbol]?.open.length ?? 0) === 0 &&
        (lotsBySymbol[s.symbol]?.sold.length ?? 0) === 0
    );
    if (watchlist.length === 0) {
      setMessage({ kind: "err", text: "Every symbol you follow is also a holding, so there is nothing to export here." });
      return;
    }
    const base = exportFilename.replace(/\.csv$/i, "");
    downloadCsv(`${base}_watchlist.csv`, exportWatchlistCsv(watchlist));
    setExported(true);
  }

  async function onDeleteHoldings() {
    clearAllHoldingsKeepingWatchlist();
    recalc({ shouldRecalculateLimits: false });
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
    setMessage({
      kind: snapshotError ? "err" : "ok",
      text: snapshotError
        ? `All holdings were deleted and each account was credited, but the change was not saved to your account. ${snapshotError}`
        : "All holdings and their lot history are gone. Each account was credited for its shares at the latest price, and the symbols are still on your watchlist.",
    });
  }

  const expectedCashChange = useMemo(() => {
    if (importMode !== "portfolio" || step !== "check" || !pending || !parsed) return null;
    const holdsAnything =
      parsed.rows.some((r) => r.qty > 0) || parsed.trades.length > 0 || parsed.cashAdjustments.length > 0;
    if (!holdsAnything) return null;
    const fallback = pending.needsMapping ? pending.defaultAccountName.trim() : "";
    const withAccount = <T extends { account?: string }>(list: T[]): T[] =>
      fallback ? list.map((item) => ({ ...item, account: fallback })) : list;
    return importCsvRows(
      fallback ? parsed.rows.map((r) => (r.qty > 0 ? { ...r, account: fallback } : r)) : parsed.rows,
      "portfolio",
      withAccount(parsed.trades),
      withAccount(parsed.cashAdjustments),
      { hasStatusColumn: csvHasStatusColumn(pending.text), cashMode, dryRun: true }
    ).cashAdjustedBy;
  }, [importMode, step, pending, parsed, cashMode, importCsvRows]);

  const exportLabel = exported ? "Downloaded" : "Export CSV";
  const exportAction = importMode === "portfolio" ? onExport : onExportWatchlist;
  const isPortfolio = importMode === "portfolio";

  return (
    <>
      {/* On wide screens the portfolio's import button is in the top bar. */}
      <Button onClick={startImport} small={compact} className={cn("px-3 sm:px-5", isPortfolio && "lg:hidden")}>
        {importBusy ? "Importing…" : "Import CSV"}
      </Button>
      <Button
        onClick={exportAction}
        disabled={importBusy}
        small={compact}
        className={cn("min-w-[8.5rem]", isPortfolio && "max-sm:hidden")}
      >
        {exported ? <Check className="h-[18px] w-[18px] text-primary" strokeWidth={2} aria-hidden="true" /> : null}
        <span aria-live="polite">{exportLabel}</span>
      </Button>
      {isPortfolio ? (
        <MoreMenu>
          <button type="button" role="menuitem" disabled={importBusy} onClick={exportAction} className={cn(MENU_ITEM, "sm:hidden")}>
            <Download {...MENU_ICON} /> Export CSV
          </button>
          <Link role="menuitem" href="/csv-help" className={MENU_ITEM}>
            <CircleHelp {...MENU_ICON} /> CSV help
          </Link>
          <button
            type="button"
            role="menuitem"
            disabled={importBusy || storeStocks.every((stock) => stock.quantity <= 0)}
            onClick={() => setDeleteHoldingsOpen(true)}
            className={cn(MENU_ITEM, "text-error")}
          >
            <Trash2 {...MENU_ICON} /> Delete all holdings
          </button>
        </MoreMenu>
      ) : null}

      <CsvImportDialog
        open={open}
        onClose={() => setOpen(false)}
        importMode={importMode}
        step={step}
        onStep={(next) => {
          setError(null);
          setStep(next);
        }}
        pending={pending}
        onChange={(patch) => setPending((current) => (current ? { ...current, ...patch } : current))}
        parsed={parsed}
        result={result}
        error={error}
        progress={progress}
        presets={savedPresets}
        onDeletePreset={deletePreset}
        accounts={activeHoldingAccountNames(lotsBySymbol, fixedIncomeByAccount)}
        lotsBySymbol={lotsBySymbol}
        onFile={readFile}
        onReject={setError}
        onCheck={() => {
          if (pending) void check(pending).catch((cause) => setError(cause instanceof Error ? cause.message : "CSV import failed."));
        }}
        onConfirm={() => void confirmImport()}
        cashChoice={expectedCashChange == null ? null : { mode: cashMode, change: expectedCashChange, onMode: setCashMode }}
        onRestart={startImport}
      />

      <AppModal
        open={message != null}
        onClose={() => setMessage(null)}
        size="sm"
        stagger={false}
        title={message?.kind === "err" ? "That did not finish" : "Holdings deleted"}
      >
        <p role="status" className={cn("px-6 pt-5 text-[15px]", message?.kind === "err" ? "text-error" : "text-subtle")}>
          {message?.text}
        </p>
        <div className="flex justify-end px-6 py-5">
          <Button onClick={() => setMessage(null)}>Done</Button>
        </div>
      </AppModal>

      <ConfirmModal
        open={deleteHoldingsOpen}
        onClose={() => setDeleteHoldingsOpen(false)}
        onConfirm={() => {
          void onDeleteHoldings();
        }}
        title="Delete all holdings?"
        description="This clears every current holding and credits each account for those shares at the latest price. Open and closed lot history is deleted. Symbols stay on the watchlist. Bonds are unchanged."
        confirmLabel="Delete holdings"
        cancelLabel="Keep them"
        variant="danger"
      />
    </>
  );
}

const MENU_ITEM =
  "no-press flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-[15px] hover:bg-muted focus-visible:-outline-offset-2 disabled:opacity-40";
const MENU_ICON = { className: "h-[18px] w-[18px]", strokeWidth: 1.75, "aria-hidden": true } as const;

function MoreMenu({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const items = () => [...(root.current?.querySelectorAll<HTMLElement>("[role=menuitem]:not(:disabled)") ?? [])].filter((el) => el.offsetParent);
    items()[0]?.focus({ focusVisible: false } as FocusOptions);
    const onPointer = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        root.current?.querySelector("button")?.focus();
      }
      if (e.key === "Tab") setOpen(false);
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      const all = items();
      const at = all.indexOf(document.activeElement as HTMLElement);
      all[(at + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length]?.focus();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={root} className="relative">
      <IconButton
        label="More portfolio actions"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="border border-border-strong hover:border-subtle"
      >
        <Ellipsis className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
      </IconButton>
      {open ? (
        <div
          role="menu"
          onClick={() => setOpen(false)}
          className="page-in absolute right-0 top-full z-20 mt-2 w-60 rounded-xl border border-border-strong bg-surface p-1.5 shadow-pop"
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}
