"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { motion, useReducedMotion } from "framer-motion";
import Papa from "papaparse";
import { FileText, Trash2, Upload } from "lucide-react";
import { AppModal } from "@/components/ui/AppModal";
import { Button, Disclosure, Field, IconButton, Stat } from "@/components/ui/kit";
import type { SavedCsvMappingPreset } from "@/components/portfolio/csvMappingPresets";
import { accountKey, displayAccount, isCashSymbol } from "@/lib/cash-accounts";
import {
  CSV_IMPORT_FIELDS,
  isBlankMappingValue,
  type CsvCashAdjustment,
  type CsvColumnMapping,
  type CsvColumnStandard,
  type CsvImportRow,
  type CsvImportTrade,
} from "@/lib/csvPortfolio";
import { isFixedIncomeSymbol } from "@/lib/fixed-income-accounts";
import { formatCurrency, formatNumberMax2, formatSignedCurrency, formatWholeCurrency } from "@/lib/numberFormat";
import { recommendationTextClass } from "@/lib/recommendation";
import { cn } from "@/lib/utils";

export type ImportCashChoice = {
  mode: "snapshot" | "trades";
  change: number;
  onMode: (mode: "snapshot" | "trades") => void;
};

export type ImportStep = "file" | "columns" | "account" | "check" | "working" | "done";

export type PendingImport = {
  fileName: string;
  text: string;
  /** False when the file already says everything and the matching steps are skipped. */
  needsMapping: boolean;
  headers: string[];
  mapping: CsvColumnMapping;
  defaultAccountName: string;
  defaultRetirementAccount: "no" | "yes" | "";
  activePresetId: string | null;
  accountsPopulated: boolean;
  detectedAccounts: string[];
};

export type ParsedImport = {
  rows: CsvImportRow[];
  trades: CsvImportTrade[];
  skipped: string[];
  rowErrors: string[];
  cashAdjustments: CsvCashAdjustment[];
};

export type ImportResult = {
  title: string;
  groups: { label: string; side: "BUY" | "SELL"; updates: { symbol: string; qty: number; account?: string }[] }[];
  notes: string[];
  warnings: string[];
};

const EASE = [0.22, 1, 0.36, 1] as const;

const MATCHED_COLUMNS: { key: CsvColumnStandard; label: string; note: string }[] = [
  { key: "symbol", label: "Symbol", note: "Required" },
  { key: "qty", label: "Shares", note: "Needed for holdings" },
  { key: "price", label: "Average cost", note: "Needed for holdings" },
  { key: "transaction", label: "Buy or sell", note: "Optional" },
  { key: "purchaseDate", label: "Date", note: "Optional" },
];

const TRANSACTION_RULES = CSV_IMPORT_FIELDS.find((field) => field.key === "transaction")?.description.replace(/^Optional\. /, "");

const STEP_NAMES: Partial<Record<ImportStep, string>> = { columns: "Columns", account: "Account", check: "Check" };

/** The first two values under each header, so a match can be checked at a glance. */
function sampleValues(text: string, headers: string[]): Record<string, string> {
  const rows = Papa.parse<string[]>(text.replace(/^\uFEFF/, ""), { skipEmptyLines: "greedy", preview: 60 }).data.map((row) =>
    row.map((cell) => cell.trim())
  );
  const at = rows.findIndex((row) => headers.every((header) => row.includes(header)));
  const out: Record<string, string> = {};
  if (at < 0) return out;
  for (const header of headers) {
    const column = rows[at].indexOf(header);
    out[header] = rows
      .slice(at + 1)
      .map((row) => row[column])
      .filter(Boolean)
      .slice(0, 2)
      .join(", ");
  }
  return out;
}

export function CsvImportDialog({
  open,
  onClose,
  importMode,
  step,
  onStep,
  pending,
  onChange,
  parsed,
  result,
  error,
  progress,
  presets,
  onDeletePreset,
  accounts,
  lotsBySymbol,
  onFile,
  onReject,
  onCheck,
  onConfirm,
  onRestart,
  cashChoice,
}: {
  open: boolean;
  onClose: () => void;
  importMode: "portfolio" | "watchlist";
  step: ImportStep;
  onStep: (step: ImportStep) => void;
  pending: PendingImport | null;
  onChange: (patch: Partial<PendingImport>) => void;
  parsed: ParsedImport | null;
  result: ImportResult | null;
  error: string | null;
  progress: { label: string; value: number };
  presets: SavedCsvMappingPreset[];
  onDeletePreset: (id: string) => void;
  accounts: string[];
  lotsBySymbol: Record<string, { open: { account?: string; quantity: number }[] }>;
  onFile: (file: File) => void;
  onReject: (message: string) => void;
  onCheck: () => void;
  onConfirm: () => void;
  onRestart: () => void;
  cashChoice?: ImportCashChoice | null;
}) {
  const reduce = useReducedMotion();
  const body = useRef<HTMLDivElement>(null);
  const steps: ImportStep[] = pending?.needsMapping ? ["columns", "account", "check"] : [];
  const stepIndex = steps.indexOf(step);

  // The button that was pressed is gone on the next step, so focus follows the content.
  useEffect(() => {
    if (open) body.current?.focus({ preventScroll: true });
  }, [open, step]);

  return (
    <AppModal
      open={open}
      onClose={onClose}
      size="lg"
      stagger={false}
      title={importMode === "watchlist" ? "Import a watchlist" : "Import holdings"}
      panelClassName="h-[92dvh] sm:h-[min(88dvh,680px)]"
    >
      {stepIndex >= 0 ? (
        <ol className="flex shrink-0 gap-2 px-6 pt-4 text-sm" aria-label="Import steps">
          {steps.map((name, i) => (
            <li key={name} aria-current={i === stepIndex ? "step" : undefined} className="flex-1">
              <span className={cn("block pb-2", i === stepIndex ? "font-medium text-foreground" : "text-subtle")}>{STEP_NAMES[name]}</span>
              <span className="block h-0.5 rounded-full bg-border">
                <span
                  className="block h-full origin-left rounded-full bg-foreground transition-transform duration-300 ease-out"
                  style={{ transform: `scaleX(${i <= stepIndex ? 1 : 0})` }}
                />
              </span>
            </li>
          ))}
        </ol>
      ) : null}

      <motion.div
        key={step}
        ref={body}
        tabIndex={-1}
        initial={reduce ? false : { opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, ease: EASE }}
        className="flex min-h-0 flex-1 flex-col outline-none"
      >
        {step === "file" ? <FileStep importMode={importMode} error={error} onFile={onFile} onReject={onReject} /> : null}
        {step === "columns" && pending ? (
          <ColumnsStep pending={pending} onChange={onChange} presets={presets} onDeletePreset={onDeletePreset} onBack={onRestart} onNext={() => onStep("account")} />
        ) : null}
        {step === "account" && pending ? (
          <AccountStep pending={pending} onChange={onChange} accounts={accounts} error={error} onBack={() => onStep("columns")} onNext={onCheck} />
        ) : null}
        {step === "check" && pending && parsed ? (
          <CheckStep
            importMode={importMode}
            pending={pending}
            parsed={parsed}
            lotsBySymbol={lotsBySymbol}
            error={error}
            onBack={pending.needsMapping ? () => onStep("account") : onRestart}
            onConfirm={onConfirm}
            cashChoice={cashChoice}
          />
        ) : null}
        {step === "working" ? (
          <div className="flex flex-1 flex-col justify-center px-6 pb-16" role="status" aria-live="polite">
            <p className="text-2xl tracking-[-0.02em]">{progress.label}…</p>
            <div className="mt-5 h-1.5 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full origin-left rounded-full bg-lime transition-transform duration-500 ease-out"
                style={{ transform: `scaleX(${progress.value / 100})` }}
              />
            </div>
            <p className="mt-4 text-sm text-subtle">You can close this. It will open again when the import is done.</p>
          </div>
        ) : null}
        {step === "done" && result ? <DoneStep result={result} onRestart={onRestart} onClose={onClose} /> : null}
      </motion.div>
    </AppModal>
  );
}

function StepBody({ children }: { children: ReactNode }) {
  return <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">{children}</div>;
}

function StepFooter({ children }: { children: ReactNode }) {
  return <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border px-6 py-4 [&>:first-child]:-ml-5">{children}</div>;
}

function ErrorLine({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="text-[15px] text-error">
      {children}
    </p>
  );
}

function FileStep({
  importMode,
  error,
  onFile,
  onReject,
}: {
  importMode: "portfolio" | "watchlist";
  error: string | null;
  onFile: (file: File) => void;
  onReject: (message: string) => void;
}) {
  const [over, setOver] = useState(false);

  function take(file: File | undefined) {
    if (!file) return;
    if (!/\.(csv|txt|tsv)$/i.test(file.name) && !file.type.startsWith("text/")) {
      onReject(`${file.name} is not a CSV file. In your spreadsheet or broker’s site, save or download it as CSV first.`);
      return;
    }
    onFile(file);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-6 py-6">
      <label
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          take(e.dataTransfer.files[0]);
        }}
        className={cn(
          "flex min-h-56 flex-1 cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed px-6 text-center transition-colors duration-200 focus-within:border-primary",
          over ? "border-primary bg-primary/10" : "border-border-strong hover:border-subtle hover:bg-row-hover"
        )}
      >
        <input
          type="file"
          accept=".csv,text/csv,text/plain"
          className="sr-only"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            take(file);
          }}
        />
        <Upload
          className={cn("h-7 w-7 transition-transform duration-300 ease-out", over ? "-translate-y-1 text-primary" : "text-subtle")}
          strokeWidth={1.5}
          aria-hidden="true"
        />
        <span className="mt-4 text-xl tracking-[-0.015em]">{over ? "Drop it here" : "Drop a CSV file here"}</span>
        <span className="mt-1 text-[15px] text-subtle">
          or <span className="text-primary underline underline-offset-4">choose one from your device</span>
        </span>
      </label>
      {error ? <ErrorLine>{error}</ErrorLine> : null}
      <p className="text-sm text-subtle">
        {importMode === "watchlist"
          ? "Only the symbols are used. Share counts and prices are ignored."
          : "Use a positions or trades export from your broker, or a file from Stocks PM. You see every row before anything changes."}{" "}
        <Link href="/csv-help" className="text-foreground underline decoration-border-strong underline-offset-4 hover:decoration-current">
          What the file needs
        </Link>
      </p>
    </div>
  );
}

function ColumnsStep({
  pending,
  onChange,
  presets,
  onDeletePreset,
  onBack,
  onNext,
}: {
  pending: PendingImport;
  onChange: (patch: Partial<PendingImport>) => void;
  presets: SavedCsvMappingPreset[];
  onDeletePreset: (id: string) => void;
  onBack: () => void;
  onNext: () => void;
}) {
  const [deleting, setDeleting] = useState<string | null>(null);
  const samples = useMemo(() => sampleValues(pending.text, pending.headers), [pending.text, pending.headers]);
  const mapped = (key: CsvColumnStandard) => {
    const source = pending.mapping[key];
    return isBlankMappingValue(source) || source?.toLowerCase() === "none" ? "none" : source!;
  };
  const oneOfTwo = (mapped("qty") === "none") !== (mapped("price") === "none");

  return (
    <>
      <StepBody>
        <FileName name={pending.fileName} />
        <h3 className="mt-4 text-xl tracking-[-0.015em]">Which column is which?</h3>

        {presets.length > 0 ? (
          <section className="mt-5">
            <h4 className="text-sm text-subtle">Use a saved match</h4>
            <ul className="mt-1">
              {presets.map((preset) => (
                <li key={preset.id} className="flex min-h-14 items-center gap-2 border-b border-border-subtle">
                  {deleting === preset.id ? (
                    <>
                      <p className="min-w-0 flex-1 truncate text-[15px]">Delete “{preset.name}” for good?</p>
                      <Button small look="quiet" onClick={() => setDeleting(null)}>
                        Keep
                      </Button>
                      <Button
                        small
                        look="danger"
                        onClick={() => {
                          onDeletePreset(preset.id);
                          setDeleting(null);
                        }}
                      >
                        Delete
                      </Button>
                    </>
                  ) : (
                    <>
                      <p className="min-w-0 flex-1 truncate text-[15px]">
                        {preset.name}{" "}
                        <span className="text-subtle">
                          {preset.defaultAccountName.trim() && preset.defaultAccountName !== preset.name ? `${preset.defaultAccountName}, ` : ""}
                          {preset.defaultRetirementAccount === "yes" ? "retirement" : "taxable"}
                        </span>
                      </p>
                      <Button
                        small
                        look={pending.activePresetId === preset.id ? "quiet" : "outline"}
                        disabled={pending.activePresetId === preset.id}
                        onClick={() =>
                          onChange({
                            mapping: preset.mapping,
                            defaultAccountName: preset.defaultAccountName,
                            defaultRetirementAccount: preset.defaultRetirementAccount,
                            activePresetId: preset.id,
                          })
                        }
                      >
                        {pending.activePresetId === preset.id ? "In use" : "Use"}
                      </Button>
                      <IconButton label={`Delete saved match ${preset.name}`} onClick={() => setDeleting(preset.id)}>
                        <Trash2 className="h-[18px] w-[18px]" strokeWidth={1.75} />
                      </IconButton>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <div className="mt-4">
          {MATCHED_COLUMNS.map(({ key, label, note }) => {
            const source = mapped(key);
            return (
              <div
                key={key}
                className="grid grid-cols-[7.5rem_minmax(0,1fr)] items-center gap-x-4 gap-y-1 border-b border-border-subtle py-3 sm:grid-cols-[9rem_minmax(0,1fr)_minmax(0,1fr)]"
              >
                <label htmlFor={`csv-map-${key}`}>
                  <span className="block text-[15px] font-medium">{label}</span>
                  <span className="block text-xs text-subtle">{note}</span>
                </label>
                <select
                  id={`csv-map-${key}`}
                  value={source}
                  onChange={(e) => onChange({ mapping: { ...pending.mapping, [key]: e.target.value } })}
                  className="field-input w-full text-[15px]"
                >
                  <option value="none">Not in my file</option>
                  {pending.headers
                    .filter((header) => !isBlankMappingValue(header))
                    .map((header) => (
                      <option key={header} value={header}>
                        {header}
                      </option>
                    ))}
                </select>
                <p className="col-start-2 truncate empty:hidden text-xs text-subtle sm:col-start-auto sm:text-sm sm:empty:block">
                  {source !== "none" ? samples[source] : null}
                </p>
              </div>
            );
          })}
        </div>
        {oneOfTwo ? (
          <p className="mt-4 text-sm text-gold">
            Match both shares and average cost to import holdings. With neither, the symbols go on your watchlist.
          </p>
        ) : null}
        {TRANSACTION_RULES ? (
          <div className="mt-2 [&>div]:border-b-0">
            <Disclosure title="How buys, sells and cash rows are read">{TRANSACTION_RULES}</Disclosure>
          </div>
        ) : null}
      </StepBody>
      <StepFooter>
        <Button look="quiet" onClick={onBack}>
          Choose another file
        </Button>
        <Button look="primary" disabled={mapped("symbol") === "none"} onClick={onNext}>
          Next
        </Button>
      </StepFooter>
    </>
  );
}

function AccountStep({
  pending,
  onChange,
  accounts,
  error,
  onBack,
  onNext,
}: {
  pending: PendingImport;
  onChange: (patch: Partial<PendingImport>) => void;
  accounts: string[];
  error: string | null;
  onBack: () => void;
  onNext: () => void;
}) {
  const named = pending.accountsPopulated;
  const ready = named || (pending.defaultAccountName.trim() !== "" && pending.defaultRetirementAccount !== "");
  return (
    <>
      <StepBody>
        <FileName name={pending.fileName} />
        <h3 className="mt-4 text-xl tracking-[-0.015em]">Which account is this?</h3>
        {named ? (
          <p className="mt-2 max-w-[56ch] text-[15px] text-subtle">
            The file names {pending.detectedAccounts.length === 1 ? "one account" : `${pending.detectedAccounts.length} accounts`}:{" "}
            {pending.detectedAccounts.slice(0, 6).join(", ")}
            {pending.detectedAccounts.length > 6 ? " and more" : ""}. Leave the name empty to keep {pending.detectedAccounts.length === 1 ? "it" : "them"}.
          </p>
        ) : null}
        <Field
          className="mt-5"
          label={named ? "Put every row in one account (optional)" : "Account name"}
          value={pending.defaultAccountName}
          onChange={(e) => onChange({ defaultAccountName: e.target.value })}
          placeholder="Brokerage, IRA, Roth"
          autoComplete="off"
          maxLength={50}
        />
        {accounts.length > 0 ? (
          <div className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Your accounts">
            {accounts.map((account) => {
              const chosen = accountKey(account) === accountKey(pending.defaultAccountName) && pending.defaultAccountName.trim() !== "";
              return (
                <button
                  key={account}
                  type="button"
                  aria-pressed={chosen}
                  onClick={() => onChange({ defaultAccountName: chosen ? "" : account })}
                  className={cn("min-h-11 rounded-full px-3.5 text-sm sm:min-h-9", chosen ? "bg-muted font-medium" : "text-subtle hover:text-foreground")}
                >
                  {account}
                </button>
              );
            })}
          </div>
        ) : null}
        {!named ? (
          <fieldset className="mt-6">
            <legend className="mb-2 text-sm text-subtle">Type of account</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {(
                [
                  ["no", "Taxable", "Gains are taxed when you sell"],
                  ["yes", "Retirement", "IRA, Roth or 401(k)"],
                ] as const
              ).map(([value, label, note]) => (
                <label
                  key={value}
                  className="flex min-h-16 cursor-pointer items-center gap-3 rounded-xl border border-border-strong px-4 transition-colors hover:border-subtle has-[:checked]:border-primary has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary"
                >
                  <input
                    type="radio"
                    name="csv-account-type"
                    className="h-[18px] w-[18px] accent-primary outline-none"
                    checked={pending.defaultRetirementAccount === value}
                    onChange={() => onChange({ defaultRetirementAccount: value })}
                  />
                  <span>
                    <span className="block text-[15px]">{label}</span>
                    <span className="block text-xs text-subtle">{note}</span>
                  </span>
                </label>
              ))}
            </div>
            <p className="mt-4 text-sm text-subtle">Your column match is saved under this account name for next time.</p>
          </fieldset>
        ) : null}
        {error ? (
          <div className="mt-5">
            <ErrorLine>{error}</ErrorLine>
          </div>
        ) : null}
      </StepBody>
      <StepFooter>
        <Button look="quiet" onClick={onBack}>
          Back
        </Button>
        <Button look="primary" disabled={!ready} onClick={onNext}>
          Check the rows
        </Button>
      </StepFooter>
    </>
  );
}

const PREVIEW_LIMIT = 200;

function CheckStep({
  importMode,
  pending,
  parsed,
  lotsBySymbol,
  error,
  onBack,
  onConfirm,
  cashChoice,
}: {
  cashChoice?: ImportCashChoice | null;
  importMode: "portfolio" | "watchlist";
  pending: PendingImport;
  parsed: ParsedImport;
  lotsBySymbol: Record<string, { open: { account?: string; quantity: number }[] }>;
  error: string | null;
  onBack: () => void;
  onConfirm: () => void;
}) {
  const accountOf = (raw: string | undefined) => displayAccount((pending.needsMapping && pending.defaultAccountName.trim()) || raw);
  const watchlist = importMode === "watchlist";
  const holdings = parsed.rows.filter((row) => row.qty > 0);
  const symbolsOnly = parsed.rows.filter((row) => !(row.qty > 0));
  const symbolCount = new Set(holdings.map((row) => row.symbol.toUpperCase())).size;
  const paid = holdings.reduce((sum, row) => sum + row.qty * row.price, 0);

  // The store treats a file as the full list for each account it holds rows for.
  const missing = useMemo(() => {
    if (watchlist) return [];
    const inFile = new Map<string, Set<string>>();
    for (const row of parsed.rows) {
      if (!(row.qty > 0)) continue;
      const key = accountKey((pending.needsMapping && pending.defaultAccountName.trim()) || row.account);
      inFile.set(key, (inFile.get(key) ?? new Set()).add(row.symbol.toUpperCase()));
    }
    const byAccount = new Map<string, Set<string>>();
    for (const [symbol, lots] of Object.entries(lotsBySymbol)) {
      if (symbol.startsWith("$") || isCashSymbol(symbol) || isFixedIncomeSymbol(symbol)) continue;
      for (const lot of lots.open) {
        const symbols = inFile.get(accountKey(lot.account));
        if (!(lot.quantity > 0) || !symbols || symbols.has(symbol.toUpperCase())) continue;
        const account = displayAccount(lot.account);
        byAccount.set(account, (byAccount.get(account) ?? new Set()).add(symbol));
      }
    }
    return [...byAccount].map(([account, symbols]) => ({ account, symbols: [...symbols].sort().join(", ") }));
  }, [watchlist, parsed.rows, pending.needsMapping, pending.defaultAccountName, lotsBySymbol]);

  const lines = [
    ...holdings.map((row) => ({ kind: "hold" as const, symbol: row.symbol, qty: row.qty, price: row.price, note: [accountOf(row.account), row.purchaseDate?.slice(0, 10)] })),
    ...parsed.trades.map((row) => ({ kind: "sell" as const, symbol: row.symbol, qty: row.qty, price: row.price, note: [accountOf(row.account), row.tradeDate.slice(0, 10)] })),
    ...symbolsOnly.map((row) => ({ kind: "watch" as const, symbol: row.symbol, qty: 0, price: 0, note: [row.name] })),
  ];
  const problems = [
    ...parsed.rowErrors,
    ...(parsed.skipped.length > 0 ? [`Not valid tickers: ${parsed.skipped.join(", ")}.`] : []),
  ];

  return (
    <>
      <StepBody>
        <FileName name={pending.fileName} />
        <h3 className="mt-4 text-xl tracking-[-0.015em]">
          {watchlist || symbolCount === 0
            ? `${lines.length} ${lines.length === 1 ? "row" : "rows"} ready`
            : `${symbolCount} ${symbolCount === 1 ? "holding" : "holdings"} ready`}
        </h3>
        {!watchlist ? (
          <dl className="mt-4 flex flex-wrap gap-x-10 gap-y-3">
            {holdings.length > 0 ? <Stat label="Paid in total">{formatWholeCurrency(paid)}</Stat> : null}
            {parsed.trades.length > 0 ? <Stat label="Sales">{parsed.trades.length}</Stat> : null}
            {symbolsOnly.length > 0 ? <Stat label="Watchlist only">{symbolsOnly.length}</Stat> : null}
          </dl>
        ) : null}

        {!watchlist && cashChoice ? (
          <fieldset className="mt-5">
            <legend className="text-[15px] font-medium">What is in this file?</legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {(
                [
                  ["snapshot", "Holdings snapshot", "Updates holdings. Cash stays as it is."],
                  ["trades", "New trades", "Buys and sales move cash at the file’s prices."],
                ] as const
              ).map(([value, label, note]) => (
                <label
                  key={value}
                  className="flex min-h-16 cursor-pointer items-center gap-3 rounded-xl border border-border-strong px-4 py-2 transition-colors hover:border-subtle has-[:checked]:border-primary has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary"
                >
                  <input
                    type="radio"
                    name="csv-cash-mode"
                    className="h-[18px] w-[18px] accent-primary outline-none"
                    checked={cashChoice.mode === value}
                    onChange={() => cashChoice.onMode(value)}
                  />
                  <span>
                    <span className="block text-[15px]">{label}</span>
                    <span className="block text-xs text-subtle">{note}</span>
                  </span>
                </label>
              ))}
            </div>
            <p className="mt-3 text-[15px]" role="status">
              {Math.abs(cashChoice.change) >= 0.005 ? `Cash will change by ${formatSignedCurrency(cashChoice.change)}.` : "Cash will not change."}
            </p>
            {cashChoice.mode === "trades" ? (
              <p className="mt-1 text-xs text-subtle">
                Shares removed without a sale price in the file are credited at their latest price.
              </p>
            ) : null}
          </fieldset>
        ) : null}

        {error ? (
          <div className="mt-4">
            <ErrorLine>{error}</ErrorLine>
          </div>
        ) : null}

        {problems.length > 0 ? (
          <section className="mt-5 border-y border-border py-4">
            <h4 className="text-[15px] font-medium text-error">
              {problems.length === 1 ? "One thing" : `${problems.length} things`} will be left out
            </h4>
            <ul className="mt-2 max-h-40 space-y-1.5 overflow-y-auto text-sm text-subtle">
              {problems.map((problem, i) => (
                <li key={i} className="break-words">{problem}</li>
              ))}
            </ul>
            <p className="mt-3 text-sm">To include them, fix the file and choose it again.</p>
          </section>
        ) : null}

        {missing.length > 0 ? (
          <div className="mt-5 text-sm">
            <p className="font-medium text-gold">Not in this file, so they will be marked as sold</p>
            {missing.map(({ account, symbols }) => (
              <p key={account} className="mt-1.5 text-subtle">
                <span className="text-foreground">{account}</span>: {symbols}
              </p>
            ))}
          </div>
        ) : null}

        <ul className="mt-5 border-t border-border">
          {lines.slice(0, PREVIEW_LIMIT).map((line, i) => (
            <li
              key={i}
              className="rise flex min-h-14 items-center gap-4 border-b border-border-subtle py-2"
              style={{ "--i": i } as React.CSSProperties}
            >
              <div className="min-w-0 flex-1">
                <p className="text-[15px] font-semibold">
                  {line.symbol}
                  {line.kind === "sell" ? <span className={cn("ml-2 font-medium", recommendationTextClass("SELL"))}>Sell</span> : null}
                </p>
                {line.note.some(Boolean) ? <p className="truncate text-xs text-subtle">{line.note.filter(Boolean).join(", ")}</p> : null}
              </div>
              {line.kind === "watch" ? (
                <p className="text-sm text-subtle">Watchlist</p>
              ) : (
                <div className="text-right">
                  <p className="text-[15px]">{formatWholeCurrency(line.qty * line.price)}</p>
                  <p className="text-xs text-subtle">
                    {formatNumberMax2(line.qty)} at {formatCurrency(line.price)}
                  </p>
                </div>
              )}
            </li>
          ))}
        </ul>
        {lines.length > PREVIEW_LIMIT ? <p className="pt-3 text-sm text-subtle">and {lines.length - PREVIEW_LIMIT} more rows</p> : null}
      </StepBody>
      <StepFooter>
        <Button look="quiet" onClick={onBack}>
          {pending.needsMapping ? "Back" : "Choose another file"}
        </Button>
        <Button look="primary" onClick={onConfirm}>
          Import {lines.length} {lines.length === 1 ? "row" : "rows"}
        </Button>
      </StepFooter>
    </>
  );
}

function DoneStep({ result, onRestart, onClose }: { result: ImportResult; onRestart: () => void; onClose: () => void }) {
  const reduce = useReducedMotion();
  return (
    <>
      <StepBody>
        <svg viewBox="0 0 48 48" className="mt-2 h-12 w-12" fill="none" aria-hidden="true">
          <motion.path
            d="M8 25.5 19 36.5 40 12"
            stroke="var(--chart-you)"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={reduce ? false : { pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 0.55, delay: 0.1, ease: EASE }}
          />
        </svg>
        <div role="status">
          <h3 className="mt-4 text-2xl tracking-[-0.02em]">{result.title}</h3>
          {result.notes.map((note) => (
            <p key={note} className="mt-2 text-[15px] text-subtle">
              {note}
            </p>
          ))}
        </div>
        {result.warnings.length > 0 ? (
          <section className="mt-6 border-y border-border py-4">
            <h4 className="text-[15px] font-medium text-error">Needs a look</h4>
            <ul className="mt-2 max-h-40 space-y-1.5 overflow-y-auto text-sm text-subtle">
              {result.warnings.map((warning, i) => (
                <li key={i} className="break-words">{warning}</li>
              ))}
            </ul>
          </section>
        ) : null}
        {result.groups.map((group) => (
          <section key={group.label} className="mt-6">
            <h4 className="border-b border-border pb-2 text-sm text-subtle">
              {group.label} <span className="ml-1">{group.updates.length}</span>
            </h4>
            <ul>
              {group.updates.map((update, i) => (
                <li
                  key={`${update.symbol}-${update.account ?? ""}`}
                  className="rise flex min-h-11 items-center gap-3 border-b border-border-subtle text-[15px]"
                  style={{ "--i": i + 6 } as React.CSSProperties}
                >
                  <span className="w-16 font-semibold">{update.symbol}</span>
                  <span className="min-w-0 flex-1 truncate text-subtle">{update.account}</span>
                  <span className={recommendationTextClass(group.side)}>
                    {group.side === "SELL" ? "−" : "+"}
                    {formatNumberMax2(update.qty)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </StepBody>
      <StepFooter>
        <Button look="quiet" onClick={onRestart}>
          Import another file
        </Button>
        <Button look="primary" onClick={onClose}>
          Done
        </Button>
      </StepFooter>
    </>
  );
}

function FileName({ name }: { name: string }) {
  return (
    <p className="flex items-center gap-2 text-sm text-subtle">
      <FileText className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
      <span className="truncate">{name}</span>
    </p>
  );
}
