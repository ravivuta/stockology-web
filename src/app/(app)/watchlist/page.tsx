"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowDown, ChevronDown, Search, SlidersHorizontal, X } from "lucide-react";
import { ActionableFilterIcon, ShortlistFilterHeartIcon } from "@/components/stock/FilterBarIcons";
import { ShortlistHeart, shortlistHeartAppearance, type ShortlistHeartAppearance } from "@/components/stock/ShortlistHeart";
import { usePortfolioStore } from "@/store/portfolioStore";
import {
  preferredSymbolsForShortlistIndicator,
  shortlistCapacityDiagnostics,
  shortlistCapacityAlertCopy,
  shortlistSectorMixLine,
} from "@/lib/ios-recommendation";
import { useOneYearChangePercents } from "@/hooks/useOneYearChangePercents";
import { CsvImportExportBar } from "@/components/portfolio/CsvImportExportBar";
import { AddAssetButton } from "@/components/portfolio/AddAssetForm";
import { StockDetailModal } from "@/components/stock/StockDetailModal";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import type { SortDirection } from "@/components/ui/SortableHeaderCell";
import { Button, Chevron, EmptyState, IconButton, PageHeader, Segmented } from "@/components/ui/kit";
import { cn } from "@/lib/utils";
import {
  flushCurrentPortfolioSnapshotNow,
  patchCurrentPortfolioSnapshotHoldings,
} from "@/lib/portfolio-snapshot-client";
import { CandidatePicker, type CandidatePickerMode } from "./CandidatePicker";
import { ReadyToBuy } from "./ReadyToBuy";
import { WatchlistTable, type WatchView } from "./WatchlistTable";
import { compareRecommendationOrder } from "@/lib/recommendation-list-sort";
import { SORTS, buyRange, compareRows, isActionable, targetUpside, type SortKey, type WatchRow } from "./watchlistRows";

type AssetFilter = "all" | "etfs" | "companies";
type ShortlistFilter = "" | "in" | "out";
type HoldingsFilter = "" | "held" | "unheld";

const OUTLINE_BUTTON =
  "ui-press inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-full border border-border-strong px-4 text-[15px] font-medium text-foreground md:px-5 hover:border-subtle hover:bg-muted";

/** A native select drawn as a quiet pill. It fills in once it narrows the list. */
function PillSelect<T extends string>({
  label,
  value,
  options,
  active,
  onChange,
  className,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  active?: boolean;
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <span className={cn("relative inline-flex", className)}>
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value as T)}
        className={cn(
          "min-h-11 w-full cursor-pointer appearance-none rounded-full bg-transparent pl-3.5 pr-7 text-sm hover:text-foreground md:min-h-9 [&>option]:bg-elevated [&>option]:text-foreground",
          active ? "bg-emerald-500/90 font-medium text-black hover:text-black" : "text-subtle"
        )}
      >
        {options.map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </select>
      <ChevronDown aria-hidden className={cn("pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2", active ? "text-black" : "text-subtle")} strokeWidth={2} />
    </span>
  );
}

function HeartLabel({ on, off = false, children }: { on: boolean; off?: boolean; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <ShortlistFilterHeartIcon active={on} notShortlisted={off} />
      {children}
    </span>
  );
}

const HEART_KEY: [ShortlistHeartAppearance, string][] = [
  ["automatic", "Shortlisted by risk and score"],
  ["manual", "Pinned by you"],
  ["removedAuto", "Taken off by you"],
  ["outside", "Not shortlisted"],
];

/** What the heart will do for a row, with the consequences spelled out before it happens. */
function heartChange({ stock, heart }: WatchRow) {
  const { symbol } = stock;
  const held = stock.quantity > 0;
  switch (heart) {
    case "manual":
      return {
        title: `Unpin ${symbol}?`,
        message: `You pinned ${symbol} to the shortlist. Without the pin, risk and score decide whether it stays on.`,
        confirmLabel: "Unpin",
        patch: { includeInShortlist: false },
      };
    case "removedAuto":
      return {
        title: `Put ${symbol} back on the shortlist?`,
        message: `Risk and score picked ${symbol}, and you took it off. This lets it back on.`,
        confirmLabel: "Put back",
        patch: { excludeFromShortlist: false },
      };
    case "automatic":
      return {
        title: `Take ${symbol} off the shortlist?`,
        message: `Risk and score picked ${symbol}. It stays off until you allow it again.${
          held ? " You own it, and its recommendations will stop too, including sell and trim." : ""
        } This is saved with your portfolio.`,
        confirmLabel: "Take off",
        patch: { excludeFromShortlist: true, includeInShortlist: false },
      };
    case "outside":
      return {
        title: `Pin ${symbol} to the shortlist?`,
        message: `${symbol} stays on the shortlist until you unpin it. It uses one stock slot when the shortlist has a size limit.`,
        confirmLabel: "Pin",
        patch: { includeInShortlist: true, excludeFromShortlist: false },
      };
  }
}

/** Every tracked symbol, owned or not, placed between its buy price and its target. */
export default function WatchlistPage() {
  const stocks = usePortfolioStore((s) => s.stocks);
  const portfolioSize = usePortfolioStore((s) => s.portfolioSize);
  const limitWatchlistSize = usePortfolioStore((s) => s.limitWatchlistSize);
  const diversifyShortlistBySector = usePortfolioStore((s) => s.diversifyShortlistBySector);
  const guideEtfShareByRisk = usePortfolioStore((s) => s.guideEtfShareByRisk);
  const etfShareMinPctLow = usePortfolioStore((s) => s.etfShareMinPctLow);
  const etfShareMaxPctLow = usePortfolioStore((s) => s.etfShareMaxPctLow);
  const etfShareMinPctMedium = usePortfolioStore((s) => s.etfShareMinPctMedium);
  const etfShareMaxPctMedium = usePortfolioStore((s) => s.etfShareMaxPctMedium);
  const etfShareMinPctHigh = usePortfolioStore((s) => s.etfShareMinPctHigh);
  const etfShareMaxPctHigh = usePortfolioStore((s) => s.etfShareMaxPctHigh);
  const etfProfitTarget = usePortfolioStore((s) => s.etfProfitTarget);
  const stockProfitTarget = usePortfolioStore((s) => s.stockProfitTarget);
  const enableRiskFilter = usePortfolioStore((s) => s.enableRiskFilter);
  const riskAppetite = usePortfolioStore((s) => s.riskAppetite);
  const removeStock = usePortfolioStore((s) => s.removeStock);
  const updateStock = usePortfolioStore((s) => s.updateStock);
  const [query, setQuery] = useState("");
  const [assetFilter, setAssetFilter] = useState<AssetFilter>("all");
  const [showActionable, setShowActionable] = useState(false);
  const [shortlistFilter, setShortlistFilter] = useState<ShortlistFilter>("in");
  const [holdingsFilter, setHoldingsFilter] = useState<HoldingsFilter>("");
  const [csvOpen, setCsvOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [view, setView] = useState<WatchView>("range");
  const [sort, setSort] = useState<SortKey>("score");
  const [sortDirection, setSortDirection] = useState<SortDirection>(SORTS.score.first);
  const [removeTarget, setRemoveTarget] = useState<string | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [heartTarget, setHeartTarget] = useState<WatchRow | null>(null);
  const [detailSymbol, setDetailSymbol] = useState<string | null>(null);
  const [expandedSymbols, setExpandedSymbols] = useState<Set<string>>(() => new Set());
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerMode, setPickerMode] = useState<CandidatePickerMode>("stocks");

  // "Not shortlisted" only means something while the shortlist has a size limit.
  useEffect(() => {
    if (!limitWatchlistSize && shortlistFilter === "out") {
      setShortlistFilter("");
    }
  }, [shortlistFilter, limitWatchlistSize]);

  const watchlistStocks = useMemo(
    () => stocks.filter((s) => s.symbol !== "$CASH" && s.symbol !== "$SETTINGS"),
    [stocks]
  );
  const yearChangeBySymbol = useOneYearChangePercents(watchlistStocks);
  const shortlistedSymbols = useMemo(
    () =>
      preferredSymbolsForShortlistIndicator(stocks, {
        limitWatchlistSize,
        enableRiskFilter,
        riskAppetite,
        portfolioSize,
        diversifyShortlistBySector,
        guideEtfShareByRisk,
        etfShareMinPctLow,
        etfShareMaxPctLow,
        etfShareMinPctMedium,
        etfShareMaxPctMedium,
        etfShareMinPctHigh,
        etfShareMaxPctHigh,
      }),
    [diversifyShortlistBySector, enableRiskFilter, etfShareMaxPctHigh, etfShareMaxPctLow, etfShareMaxPctMedium, etfShareMinPctHigh, etfShareMinPctLow, etfShareMinPctMedium, guideEtfShareByRisk, limitWatchlistSize, portfolioSize, riskAppetite, stocks]
  );
  const autoShortlistedSymbols = useMemo(
    () =>
      preferredSymbolsForShortlistIndicator(
        stocks.map((stock) => ({ ...stock, includeInShortlist: false, excludeFromShortlist: false })),
        {
          limitWatchlistSize,
          enableRiskFilter,
          riskAppetite,
          portfolioSize,
          diversifyShortlistBySector,
          guideEtfShareByRisk,
          etfShareMinPctLow,
          etfShareMaxPctLow,
          etfShareMinPctMedium,
          etfShareMaxPctMedium,
          etfShareMinPctHigh,
          etfShareMaxPctHigh,
        }
      ),
    [diversifyShortlistBySector, enableRiskFilter, etfShareMaxPctHigh, etfShareMaxPctLow, etfShareMaxPctMedium, etfShareMinPctHigh, etfShareMinPctLow, etfShareMinPctMedium, guideEtfShareByRisk, limitWatchlistSize, portfolioSize, riskAppetite, stocks]
  );
  const shortlistCapacity = useMemo(
    () =>
      shortlistCapacityDiagnostics(stocks, {
        limitWatchlistSize,
        enableRiskFilter,
        riskAppetite,
        portfolioSize,
        diversifyShortlistBySector,
        guideEtfShareByRisk,
        etfShareMinPctLow,
        etfShareMaxPctLow,
        etfShareMinPctMedium,
        etfShareMaxPctMedium,
        etfShareMinPctHigh,
        etfShareMaxPctHigh,
      }),
    [diversifyShortlistBySector, enableRiskFilter, etfShareMaxPctHigh, etfShareMaxPctLow, etfShareMaxPctMedium, etfShareMinPctHigh, etfShareMinPctLow, etfShareMinPctMedium, guideEtfShareByRisk, limitWatchlistSize, portfolioSize, riskAppetite, stocks]
  );
  const shouldShowShortlistCapacityAlert = limitWatchlistSize && (
    shortlistCapacity.alertLevel !== "none" ||
    shortlistCapacity.isUnderfilled ||
    shortlistCapacity.isBelowETFMinimumRange ||
    shortlistCapacity.isAboveETFMaximumRange
  );

  const allRows = useMemo<WatchRow[]>(
    () =>
      watchlistStocks.map((s) => ({
        stock: s,
        heart: shortlistHeartAppearance({
          pinned: s.includeInShortlist === true,
          excluded: s.excludeFromShortlist === true,
          autoShortlisted: autoShortlistedSymbols.has(s.symbol),
          shortlisted: s.excludeFromShortlist !== true && shortlistedSymbols.has(s.symbol),
        }),
        yearPct: yearChangeBySymbol[s.symbol] ?? null,
        upside: targetUpside(s),
        range: buyRange(s, { etfProfitTarget, stockProfitTarget }),
      })),
    [autoShortlistedSymbols, etfProfitTarget, shortlistedSymbols, stockProfitTarget, watchlistStocks, yearChangeBySymbol]
  );

  const rows = useMemo(() => {
    const q = query.trim().toUpperCase();
    return allRows
      .filter(({ stock: s }) => {
        if (assetFilter === "etfs" && s.isETF !== true) return false;
        if (assetFilter === "companies" && s.isETF === true) return false;
        const shortlisted = s.excludeFromShortlist !== true && (s.includeInShortlist === true || shortlistedSymbols.has(s.symbol));
        if (shortlistFilter === "in" && !shortlisted) return false;
        if (shortlistFilter === "out" && shortlisted) return false;
        if (holdingsFilter === "held" && !(s.quantity > 0)) return false;
        if (holdingsFilter === "unheld" && s.quantity > 0) return false;
        if (showActionable && !isActionable(s.recommendation?.action)) return false;
        return !q || s.symbol.includes(q) || (s.name ?? "").toUpperCase().includes(q);
      })
      .sort((a, b) => (showActionable ? compareRecommendationOrder(a.stock, b.stock) : compareRows(a, b, sort, sortDirection)));
  }, [allRows, assetFilter, holdingsFilter, query, shortlistFilter, shortlistedSymbols, showActionable, sort, sortDirection]);

  /** Sector shares of the rows on screen. */
  const sectorMixLine = useMemo(() => {
    return shortlistSectorMixLine(stocks, new Set(rows.map((row) => row.stock.symbol)));
  }, [rows, stocks]);

  async function persistWatchlistRemoval(symbol: string) {
    setRemoveError(null);
    const saved = await flushCurrentPortfolioSnapshotNow(true, { allowEmptyHoldings: true });
    if (!saved.error && !saved.skipped) return;
    const patched = await patchCurrentPortfolioSnapshotHoldings([symbol]);
    if (!patched.error && patched.patched) return;
    setRemoveError(
      saved.error?.message ??
        patched.error?.message ??
        `${symbol} was removed on this device, but the snapshot was not updated.`
    );
  }

  function toggleSort(next: SortKey) {
    if (sort === next) {
      setSortDirection((dir) => (dir === "asc" ? "desc" : "asc"));
      return;
    }
    setSort(next);
    setSortDirection(SORTS[next].first);
  }

  function showAll(search = "") {
    setShortlistFilter("");
    setHoldingsFilter("");
    setAssetFilter("all");
    setShowActionable(false);
    setQuery(search);
  }

  function applyHeart(row: WatchRow) {
    updateStock(row.stock.symbol, heartChange(row).patch);
    void flushCurrentPortfolioSnapshotNow(true);
  }

  const total = watchlistStocks.length;
  const hasActiveFilters = assetFilter !== "all" || showActionable || shortlistFilter !== "" || holdingsFilter !== "" || query.trim().length > 0;
  const hiddenFilters = [holdingsFilter !== "", assetFilter !== "all", showActionable].filter(Boolean).length;
  const capacity = shouldShowShortlistCapacityAlert
    ? shortlistCapacityAlertCopy(shortlistCapacity, { enableRiskFilter, riskAppetite })
    : null;
  const heartCopy = heartTarget ? heartChange(heartTarget) : null;

  function openPicker(mode: CandidatePickerMode) {
    setPickerMode(mode);
    setPickerOpen(true);
  }

  return (
    <>
      <PageHeader title="Watchlist">
        {/* Hidden, not unmounted, on phones: an import keeps running while this is folded. */}
        <div className={cn("flex flex-wrap items-center gap-2 max-md:order-last max-md:w-full", !csvOpen && "max-md:hidden")}>
          <CsvImportExportBar exportFilename="stocks-pm-watchlist.csv" importMode="watchlist" />
          <Button look="quiet" href="/csv-help" className="md:order-first">
            CSV help
          </Button>
        </div>
        <AddAssetButton idPrefix="watchlist-add" label="Add symbol" className={OUTLINE_BUTTON} mode="stockOnly" onAdded={showAll} />
        <Button look="quiet" className="px-3 md:hidden" aria-expanded={csvOpen} onClick={() => setCsvOpen(!csvOpen)}>
          CSV
          <Chevron open={csvOpen} />
        </Button>
      </PageHeader>

      {removeError ? (
        <p role="alert" className="mb-6 text-[15px] text-error">
          {removeError}
        </p>
      ) : null}

      <ReadyToBuy rows={allRows} onOpen={setDetailSymbol} />

      {capacity ? (
        <section className="flex flex-wrap items-center gap-x-8 gap-y-4 border-t border-border py-6">
          <div className="min-w-0 flex-1 basis-80">
            <h2 className="text-base font-semibold">{capacity.title}</h2>
            <p className="mt-1 max-w-[72ch] text-[15px] text-subtle">
              {capacity.body} {capacity.recommendation}
            </p>
          </div>
          {capacity.showPickEtfs ? <Button onClick={() => openPicker("etfs")}>Pick ETFs</Button> : null}
          {capacity.showPickStocks ? <Button onClick={() => openPicker("stocks")}>Pick stocks</Button> : null}
        </section>
      ) : null}

      {total === 0 ? (
        <EmptyState title="Nothing on your watchlist yet" action={<Button look="outline" href="/help">How it works</Button>}>
          Add a symbol or import a watchlist CSV with the buttons above. Each one gets a score, a buy price and a target.
        </EmptyState>
      ) : (
        <section aria-label="Symbols" className="border-t border-border pt-6">
          <div className="flex flex-wrap items-center gap-x-1 gap-y-2 md:mb-2">
            <Segmented
              label="Shortlist"
              className={cn(
                "mr-auto min-w-0 max-md:flex-1",
                // Green means this filter is narrowing the list, as on the other filters.
                shortlistFilter !== "" && "[&_[aria-pressed=true]>span:first-child]:bg-emerald-500/90 [&_[aria-pressed=true]]:text-black"
              )}
              value={shortlistFilter}
              onChange={setShortlistFilter}
              options={[
                { value: "", label: "All" },
                { value: "in", label: <HeartLabel on={shortlistFilter === "in"}>Shortlisted</HeartLabel>, title: "Shortlisted names, including pins" },
                ...(limitWatchlistSize ? [{ value: "out" as const, label: <HeartLabel off on={shortlistFilter === "out"}>Others</HeartLabel>, title: "Not shortlisted" }] : []),
              ]}
            />
            <Button
              look="quiet"
              small
              className="min-h-11 px-3 md:hidden"
              aria-expanded={filtersOpen}
              onClick={() => setFiltersOpen(!filtersOpen)}
            >
              {hiddenFilters > 0 ? <span className="text-foreground">Filter ({hiddenFilters})</span> : "Filter"}
              <Chevron open={filtersOpen} />
            </Button>
            <div className={cn("-ml-3.5 flex items-center md:ml-0 md:gap-1", !filtersOpen && "max-md:hidden")}>
            <PillSelect
              label="Owned or not"
              value={holdingsFilter}
              active={holdingsFilter !== ""}
              onChange={setHoldingsFilter}
              options={[
                ["", "Owned or not"],
                ["held", "Owned"],
                ["unheld", "Not owned"],
              ]}
            />
            <PillSelect
              label="Stocks or ETFs"
              value={assetFilter}
              active={assetFilter !== "all"}
              onChange={setAssetFilter}
              options={[
                ["all", "Stocks, ETFs"],
                ["companies", "Stocks"],
                ["etfs", "ETFs"],
              ]}
            />
            <button
              type="button"
              aria-pressed={showActionable}
              title="Only symbols with a buy, add, trim or sell step"
              onClick={() => setShowActionable((value) => !value)}
              className={cn(
                "inline-flex min-h-11 items-center gap-1.5 rounded-full px-2 text-sm md:min-h-9 md:px-3.5",
                showActionable ? "bg-emerald-500/90 font-medium text-black" : "text-subtle hover:text-foreground"
              )}
            >
              <ActionableFilterIcon active={showActionable} />
              Actionable
            </button>
            </div>
            <span className="relative w-full xl:ml-2 xl:w-48">
              <Search aria-hidden className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle" strokeWidth={1.75} />
              <input
                type="text"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") setQuery("");
                }}
                placeholder="Find in this list"
                aria-label="Find in this list"
                className="field-input w-full !rounded-full !pl-10 !pr-10 text-sm"
              />
              {query ? (
                <IconButton label="Clear" className="absolute right-0 top-0" onClick={() => setQuery("")}>
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </IconButton>
              ) : null}
            </span>
          </div>

          <div className="mb-1 mt-3 flex flex-wrap items-center gap-x-1 md:mt-5">
            <PillSelect
              label="Sort by"
              value={sort}
              onChange={(next) => {
                setSort(next);
                setSortDirection(SORTS[next].first);
              }}
              options={(Object.keys(SORTS) as SortKey[]).filter((key) => key !== "buy").map((key) => [key, SORTS[key].label] as const)}
              className="-ml-3.5 [&>select]:text-base [&>select]:font-semibold [&>select]:text-foreground"
            />
            <IconButton
              label={sortDirection === "asc" ? "Sorted low to high. Reverse" : "Sorted high to low. Reverse"}
              className="md:h-9 md:w-9"
              onClick={() => setSortDirection((dir) => (dir === "asc" ? "desc" : "asc"))}
            >
              <ArrowDown className={cn("h-4 w-4 transition-transform duration-300 ease-out", sortDirection === "asc" && "rotate-180")} strokeWidth={1.75} />
            </IconButton>
            <p role="status" className="ml-1 text-sm text-subtle">
              {hasActiveFilters ? `${rows.length} of ${total}` : `All ${total}`}
            </p>
            {hasActiveFilters ? (
              <Button look="quiet" small className="px-3" onClick={() => showAll()}>
                Show all
              </Button>
            ) : null}
            <Segmented
              label="Columns"
              className="ml-auto max-md:hidden"
              value={view}
              onChange={setView}
              options={[
                { value: "range", label: "Buy and target" },
                { value: "numbers", label: "All numbers" },
              ]}
            />
            <IconButton
              label={view === "range" ? "Switch to all-numbers view" : "Switch to buy-and-target view"}
              className="h-9 w-9"
              onClick={() => setView((current) => (current === "range" ? "numbers" : "range"))}
            >
              <SlidersHorizontal className="h-4 w-4" strokeWidth={1.75} />
            </IconButton>
          </div>

          {rows.length === 0 ? (
            <div className="flex flex-col items-start gap-4 border-t border-border py-12">
              <p className="text-[15px] text-subtle">
                {query.trim()
                  ? `Nothing here matches “${query.trim()}”.`
                  : assetFilter !== "all" && !showActionable && shortlistFilter === "" && holdingsFilter === ""
                    ? assetFilter === "etfs"
                      ? "No ETFs on your watchlist."
                      : "No companies on your watchlist."
                    : "Nothing matches these filters."}
              </p>
              <Button onClick={() => showAll()}>Show all {total}</Button>
            </div>
          ) : (
            <WatchlistTable
              shortlist={{ shortlisted: shortlistedSymbols, autoShortlisted: autoShortlistedSymbols, limited: limitWatchlistSize }}
              rows={rows}
              view={view}
              sort={sort}
              direction={sortDirection}
              expanded={expandedSymbols}
              onSort={toggleSort}
              onToggle={(symbol) =>
                setExpandedSymbols((current) => {
                  const next = new Set(current);
                  if (!next.delete(symbol)) next.add(symbol);
                  return next;
                })
              }
              onOpen={setDetailSymbol}
              onHeart={setHeartTarget}
              onRemove={setRemoveTarget}
            />
          )}
          {rows.length > 0 ? (
            <div className="space-y-3 border-t border-border pt-4 text-sm text-subtle">
              {sectorMixLine ? <p>Sectors in this list: {sectorMixLine.replaceAll(" · ", ", ")}</p> : null}
              <ul aria-label="What the hearts mean" className="flex flex-wrap gap-x-6 gap-y-2">
                {HEART_KEY.map(([appearance, meaning]) => (
                  <li key={appearance} className="flex items-center gap-2">
                    <ShortlistHeart held={false} appearance={appearance} className="h-4 w-4" />
                    {meaning}
                  </li>
                ))}
                <li className="flex items-center gap-2">
                  <ShortlistHeart held appearance="outside" className="h-4 w-4" />
                  Filled: you own it
                </li>
              </ul>
            </div>
          ) : null}
        </section>
      )}

      <ConfirmModal
        open={heartTarget != null}
        onClose={() => setHeartTarget(null)}
        onConfirm={() => {
          if (heartTarget) applyHeart(heartTarget);
        }}
        title={heartCopy?.title ?? ""}
        description={heartCopy?.message}
        confirmLabel={heartCopy?.confirmLabel}
      />

      <ConfirmModal
        open={removeTarget != null}
        onClose={() => setRemoveTarget(null)}
        onConfirm={() => {
          if (!removeTarget) return;
          const sym = removeTarget.toUpperCase();
          removeStock(sym);
          void persistWatchlistRemoval(sym);
        }}
        title={removeTarget ? `Remove ${removeTarget}?` : ""}
        description="You stop tracking it. Its holdings and history leave the web app until you add it again."
        confirmLabel="Remove"
        cancelLabel="Keep"
        variant="danger"
      />

      <CandidatePicker open={pickerOpen} mode={pickerMode} shortlistedSymbols={shortlistedSymbols} onClose={() => setPickerOpen(false)} />

      <StockDetailModal symbol={detailSymbol} onClose={() => setDetailSymbol(null)} />
    </>
  );
}
