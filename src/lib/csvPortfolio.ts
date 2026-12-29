import { collapseAccountLabels, collapsedAccount, displayAccount, preferredAccountLabel } from "./cash-accounts";

export type CsvExportStock = { symbol: string; quantity: number; averageCost: number };
export type CsvColumnStandard =
  | "symbol"
  | "qty"
  | "price"
  | "transaction"
  | "purchaseDate"
  | "account"
  | "retirementAccount"
  | "name";
export type CsvColumnMapping = Partial<Record<CsvColumnStandard, string>>;
export type CsvImportField = {
  key: CsvColumnStandard;
  label: string;
  required?: boolean;
  description: string;
};

export const CSV_IMPORT_FIELDS: CsvImportField[] = [
  { key: "symbol", label: "Symbol", required: true, description: "Required ticker column." },
  { key: "qty", label: "Quantity", description: "Optional. Use with Price for holdings." },
  { key: "price", label: "Price", description: "Optional. Use with Quantity for holdings." },
  { key: "transaction", label: "Transaction", description: "Optional. For each account and symbol, BUY/ADD opens a lot and SELL/SOLD/REDUCE closes open lots FIFO, oldest first, even if an open row for that lot is also in the file. A sell whose status is open is applied even when an earlier import stored that sale without reducing the lots. A sale credits qty × sale price once to that account. Closed lots already stored from an earlier import are left unchanged. Reimporting the same file does not apply a buy or sell twice. SPLIT restates qty and price with the same $ value and does not move cash. CREDIT/DEPOSIT/DIVIDEND credits cash and DEBIT/WITHDRAW debits cash on that row's account." },
  { key: "purchaseDate", label: "Transaction Date", description: "Optional transaction date (buy or sell)." },
  { key: "account", label: "Account", description: "Required for holdings, sells, and cash rows. Mapping can supply one account name when the file has none." },
  { key: "retirementAccount", label: "Retirement", description: "Optional tax-exempt yes/no column." },
  { key: "name", label: "Name", description: "Optional company name." },
];

const CSV_AUTO_DETECT_FIELDS = new Set<CsvColumnStandard>([
  "symbol",
  "qty",
  "price",
  "purchaseDate",
  "transaction",
  "account",
  "retirementAccount",
]);

const CSV_IMPORT_CANDIDATES: Record<CsvColumnStandard, string[]> = {
  symbol: ["symbol", "ticker", "code"],
  qty: ["qty", "quantity", "shares", "share quantity", "qty (quantity)", "qtyquantity"],
  price: [
    "cost/share",
    "cost per share",
    "average cost basis",
    "average cost",
    "averagecost",
    "avg cost",
    "purchase price",
    "price paid",
    "trade price",
    "price",
    "cost basis",
    "last price",
  ],
  transaction: ["transaction", "type", "side", "action"],
  purchaseDate: [
    "purchaseDate",
    "purchase date",
    "date purchased",
    "purchased",
    "tradeDate",
    "trade date",
    "transaction date",
    "execution date",
    "opening date",
    "opened",
    "date acquired",
    "acquired date",
    "acquired on",
    "date",
    "buy date",
  ],
  account: ["account", "acct", "profile", "profileName", "accountName", "portfolio"],
  retirementAccount: ["retirementAccount", "retirement account", "accountType", "account type", "tax exempt", "tax-exempt"],
  name: ["name", "company", "company name", "security", "description"],
};

/** One logical row after parsing (before merge). */
export type CsvImportRow = {
  symbol: string;
  qty: number;
  price: number;
  purchaseDate?: string;
  account?: string;
  isRetirementAccount?: boolean;
  shortSMA?: number;
  dynamicFactor?: number;
  stockLimit?: number;
  transactionLimit?: number;
  targetPrice?: number;
  name?: string;
};

export type CsvImportTrade = {
  symbol: string;
  qty: number;
  price: number;
  tradeDate: string;
  account?: string;
  isRetirementAccount?: boolean;
  sourceOrder?: number;
  /** True when this sale came from a closed-status export row. */
  closedStatus?: boolean;
};

export type CsvCashKind = "balance" | "transfer" | "income";
export type CsvCashAdjustment = {
  account: string;
  amount: number;
  kind?: CsvCashKind;
  /** Identifies a dated cash row so importing the same file again skips it. */
  key?: string;
};

function parseSymbolOnlyText(text: string): { ok: true; rows: CsvImportRow[]; skipped: string[] } | null {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return null;

  const parsedLines = lines.map((line) => line.split(",").map((cell) => cell.replace(/^"+|"+$/g, "").trim()));
  const hasExtraNonEmptyCells = parsedLines.some((cells) => cells.slice(1).some((cell) => cell.length > 0));
  if (hasExtraNonEmptyCells) return null;

  const skipped: string[] = [];
  const rows: CsvImportRow[] = [];
  const firstValue = parsedLines[0]?.[0]?.toLowerCase() ?? "";
  const body = firstValue === "symbol" || firstValue === "ticker" ? parsedLines.slice(1) : parsedLines;

  for (const cells of body) {
    const firstCell = cells[0]?.toUpperCase() ?? "";
    if (!firstCell) continue;
    if (!isImportableEquitySymbol(firstCell)) {
      skipped.push(firstCell);
      continue;
    }
    rows.push({ symbol: firstCell, qty: 0, price: 0 });
  }

  if (rows.length === 0) return null;
  return { ok: true, rows, skipped };
}

function normKey(s: string) {
  return s.trim().toLowerCase().replace(/[\s_]/g, "");
}

function compactHeaderKey(s: string) {
  return normKey(s).replace(/[^a-z0-9]/g, "");
}

export function isBlankMappingValue(raw: string | null | undefined): boolean {
  if (raw == null) return true;
  const trimmed = raw.trim();
  if (!trimmed) return true;
  const lowered = trimmed.toLowerCase();
  if (["none", "null", "n/a", "-", "\"\""].includes(lowered)) return true;
  return compactHeaderKey(trimmed).length === 0;
}

function isMarketOrQuotePriceHeader(header: string): boolean {
  const key = compactHeaderKey(header);
  if (["lastprice", "marketprice", "currentprice", "closingprice", "closeprice", "markprice"].includes(key)) {
    return true;
  }
  return (
    key.includes("lastprice") ||
    key.includes("marketprice") ||
    key.includes("currentprice") ||
    key.includes("closingprice")
  );
}

function isTotalCostHeader(header: string): boolean {
  const key = compactHeaderKey(header);
  if (key.includes("average") || key.includes("avg") || key.includes("pershare")) return false;
  if (key === "costpershare" || key === "costshare") return false;
  if (key.includes("total") && key.includes("cost")) return true;
  return key === "costbasis";
}

const PER_SHARE_COST_HEADER_PRIORITY = [
  "costpershare",
  "costshare",
  "costbasispershare",
  "persharecost",
  "persharecostbasis",
  "averagecostbasis",
  "avgcostbasis",
  "averagecost",
  "avgcost",
  "avgprice",
  "averageprice",
  "purchaseprice",
  "pricepaid",
  "tradeprice",
  "unitcost",
  "unitprice",
  "priceusd",
  "pricedollars",
];

const DATE_HEADER_PRIORITY = [
  "purchasedate",
  "datepurchased",
  "purchased",
  "tradedate",
  "transactiondate",
  "executiondate",
  "buydate",
  "openingdate",
  "opened",
  "dateacquired",
  "acquireddate",
  "acquiredon",
  "acquireddate",
  "opendate",
  "date",
];

function findPriceHeader(headers: string[]): string | null {
  for (const preferred of PER_SHARE_COST_HEADER_PRIORITY) {
    const hit = headers.find((header) => compactHeaderKey(header) === preferred);
    if (hit) return hit;
  }
  const total = headers.find((header) => isTotalCostHeader(header));
  if (total) return total;
  const generic = headers.find((header) => compactHeaderKey(header) === "price" && !isMarketOrQuotePriceHeader(header));
  if (generic) return generic;
  return headers.find((header) => isMarketOrQuotePriceHeader(header)) ?? null;
}

function isQuantityHeader(header: string): boolean {
  const key = compactHeaderKey(header);
  if (!key) return false;
  if (["qty", "quantity", "shares", "sharequantity", "qtyquantity", "qtyshares"].includes(key)) return true;
  return key.includes("quantity") && !key.includes("percent");
}

function findQuantityHeader(headers: string[]): string | null {
  return headers.find((header) => isQuantityHeader(header)) ?? null;
}

function findDateHeader(headers: string[]): string | null {
  for (const preferred of DATE_HEADER_PRIORITY) {
    const hit = headers.find((header) => compactHeaderKey(header) === preferred);
    if (hit) return hit;
  }
  const heuristic = headers.find((header) => {
    const key = compactHeaderKey(header);
    if (!key.includes("date")) return false;
    if (key.includes("updated") || key.includes("lastupdated") || key.includes("nextdate")) return false;
    return true;
  });
  if (heuristic) return heuristic;
  return null;
}

function perSharePriceFromCell(rawPrice: number, qty: number, priceHeader: string | null): number {
  if (priceHeader && isTotalCostHeader(priceHeader) && qty > 0) {
    return rawPrice / qty;
  }
  return rawPrice;
}

export function normalizeCsvHeader(s: string) {
  return normKey(s);
}

export function isValidTicker(symbol: string): boolean {
  const s = symbol.trim().toUpperCase();
  if (!s || s.length < 1 || s.length > 10) return false;
  if (s.includes(" ") || s.startsWith("^")) return false;
  if (!/^[A-Z0-9]+(?:[.-][A-Z0-9]+)*$/.test(s)) return false;
  if (s.includes("..") || s.includes("--") || s.includes(".-") || s.includes("-.")) return false;
  if (isLikelyBondOrCUSIP(s)) return false;
  return true;
}

/** Same rules as iOS `InvalidSymbolsFilter.isLikelyBondOrCUSIP`. */
export function isLikelyBondOrCUSIP(symbol: string): boolean {
  const s = symbol.trim().toUpperCase();
  if (!s) return false;
  if (s.startsWith("912") && s.length >= 8 && /^[A-Z0-9]+$/.test(s)) return true;
  if (s.length === 9 && /^[A-Z0-9]{9}$/.test(s)) {
    const digitCount = (s.match(/\d/g) ?? []).length;
    if (digitCount >= 2) return true;
  }
  if (s.length === 12 && /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(s)) return true;
  return false;
}

function isLikelyOptionContract(symbol: string): boolean {
  const s = symbol.trim().toUpperCase();
  if (!s) return false;
  return /^[A-Z]{1,5}\d{6}[CP]\d{8}$/.test(s) || /^[A-Z]{1,5}\d{2,6}[CP]\d{4,8}$/.test(s);
}

const FIXED_INCOME_ROW_KEYWORDS = [
  "treasury",
  "t-bill",
  "tbill",
  "bond",
  "cd",
  "certificate of deposit",
  "bill note",
];

/** CSV rows that are bonds, CUSIPs, ISINs, or option contracts — not US stock/ETF tickers. */
export function isImportableEquitySymbol(rawSymbol: string): boolean {
  const raw = rawSymbol.trim();
  if (!raw) return false;
  const lower = raw.toLowerCase();
  if (FIXED_INCOME_ROW_KEYWORDS.some((keyword) => lower.includes(keyword))) return false;
  if (/\b([A-Z0-9]{9}|[A-Z]{2}[A-Z0-9]{9}[0-9])\b/i.test(raw)) return false;
  if (isLikelyBondOrCUSIP(raw)) return false;
  if (!isValidTicker(raw)) return false;
  if (isLikelyOptionContract(raw)) return false;
  return true;
}

export function parseNumber(raw: string | undefined | null): number | null {
  if (raw == null) return null;
  let s = String(raw).trim();
  if (!s) return null;
  s = s.replace(/[$,]/g, "").replace(/USD/gi, "").trim();
  if (s.startsWith("(") && s.endsWith(")")) s = `-${s.slice(1, -1)}`;
  const n = Number.parseFloat(s);
  return Number.isFinite(n) ? n : null;
}

function validateImportedAccountName(symbol: string, account: string): string | null {
  const trimmed = account.trim();
  if (!trimmed) return null;
  if (!/^[A-Za-z0-9 _-]+$/.test(trimmed)) {
    return `Invalid account name '${account}' for ${symbol} (letters, numbers, spaces, hyphens, underscores only).`;
  }
  if (trimmed.length > 50) {
    return `Account name too long '${account}' for ${symbol} (max 50 characters).`;
  }
  return null;
}

function normalizeImportedAccountName(raw: string | undefined): string | undefined {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return undefined;
  const normalized = trimmed.replace(/[^A-Za-z0-9 _-]/g, "").trim();
  if (!normalized) return undefined;
  return normalized.slice(0, 50);
}

function validateImportedDate(symbol: string, raw: string | undefined, normalized: string | undefined): string | null {
  const original = raw?.trim();
  if (!original) return null;
  const value = normalized?.trim();
  if (!value) {
    return `Invalid date format '${original}' for ${symbol} (expected YYYY-MM-DD, MM/DD/YYYY, or 'Nov 6, 2024').`;
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return `Invalid date format '${value}' for ${symbol}.`;
  const tenYearsAgo = new Date();
  tenYearsAgo.setFullYear(tenYearsAgo.getFullYear() - 10);
  const oneYearAhead = new Date();
  oneYearAhead.setFullYear(oneYearAhead.getFullYear() + 1);
  if (ms > oneYearAhead.getTime()) return `Future purchase date '${value}' for ${symbol}.`;
  if (ms < tenYearsAgo.getTime()) return `Purchase date '${value}' too far in past for ${symbol} (over 10 years ago).`;
  return null;
}

function normalizeTradeDate(raw: string | undefined): string {
  const normalized = normalizeImportedDate(raw ?? "");
  if (normalized) return normalized;
  return new Date().toISOString().slice(0, 10);
}

function getCell(row: Record<string, unknown>, headerKey: string | null): string {
  if (!headerKey) return "";
  const v = row[headerKey];
  if (v == null) return "";
  return String(v).trim();
}

/** All recognised import column name candidates (lowercased, no spaces). */
const HEADER_CANDIDATES = new Set<string>([
  "symbol", "ticker", "code",
  "qty", "quantity", "shares", "qtyquantity",
  "price", "averagecost", "avgcost", "costbasis", "costpershare", "costshare", "averagecostbasis",
  "transaction", "type", "side", "action",
  "purchasedate", "tradedate", "date", "openingdate", "dateacquired",
  "account", "portfolio",
  "name", "company",
]);

/**
 * Returns the index in `lines` of the first line that looks like a CSV header
 * (contains at least one recognised import column name).
 * Falls back to 0 if nothing matches, so existing behaviour is preserved.
 */
function findHeaderLineIndex(lines: string[]): number {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const delim = detectDelimiter(line);
    const cols = splitCsvLine(line, delim).map((c) => c.replace(/^"+|"+$/g, ""));
    if (cols.some((c) => HEADER_CANDIDATES.has(compactHeaderKey(c)) || isQuantityHeader(c))) return i;
  }
  return 0;
}

function detectDelimiter(line: string): string {
  const comma = (line.match(/,/g) ?? []).length;
  const tab = (line.match(/\t/g) ?? []).length;
  const semi = (line.match(/;/g) ?? []).length;
  if (tab > comma && tab > semi) return "\t";
  if (semi > comma && semi > tab) return ";";
  return ",";
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      const next = line[i + 1];
      if (inQuotes && next === '"') {
        current += '"';
        i += 1;
        continue;
      }
      inQuotes = !inQuotes;
      continue;
    }
    if (char === delimiter && !inQuotes) {
      out.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }

  out.push(current.trim());
  return out;
}

function stripCsvCell(cell: string): string {
  return cell.replace(/^"+|"+$/g, "").trim();
}

function parseCsvRecordsFallback(text: string): Record<string, unknown>[] {
  const lines = text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length === 0) return [];

  const headerIdx = findHeaderLineIndex(lines);
  const headerLine = lines[headerIdx] ?? "";
  const delimiter = detectDelimiter(headerLine);
  const headers = splitCsvLine(headerLine, delimiter).map(stripCsvCell);
  if (headers.length === 0) return [];

  return lines.slice(headerIdx + 1).map((line) => {
    const cells = splitCsvLine(line, delimiter).map(stripCsvCell);
    const row: Record<string, unknown> = {};
    headers.forEach((header, index) => {
      row[header] = cells[index] ?? "";
    });
    return row;
  });
}

async function parseCsvRecords(text: string): Promise<{ data: Record<string, unknown>[]; error?: string }> {
  const normalizedText = text.replace(/^\uFEFF/, "");
  const allLines = normalizedText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const headerIdx = findHeaderLineIndex(allLines);
  // Rebuild text from the header row onwards so PapaParse sees a clean CSV
  const trimmedText = allLines.slice(headerIdx).join("\n");

  const firstLine = allLines[headerIdx] ?? "";
  const delimiter = detectDelimiter(firstLine);

  const { default: Papa } = await import("papaparse");
  const parsed = Papa.parse<Record<string, unknown>>(trimmedText, {
    header: true,
    delimiter,
    skipEmptyLines: "greedy",
    transformHeader: (h) => h.trim(),
  });

  if (parsed.errors.length === 0) {
    return { data: parsed.data };
  }

  const fieldMismatchOnly = parsed.errors.every((error) => error.code === "TooFewFields" || error.code === "TooManyFields");
  if (fieldMismatchOnly) {
    const fallbackData = parseCsvRecordsFallback(text);
    if (fallbackData.length > 0) {
      return { data: fallbackData };
    }
  }

  return { data: [], error: parsed.errors[0]?.message ?? "CSV parse error" };
}

function matchHeader(headers: string[], target: string): string | null {
  const normalizedTarget = normKey(target);
  for (const header of headers) {
    if (normKey(header) === normalizedTarget) return header;
  }
  const compactTarget = compactHeaderKey(target);
  if (!compactTarget) return null;
  for (const header of headers) {
    if (compactHeaderKey(header) === compactTarget) return header;
  }
  return null;
}

function resolveMappedHeaderKey(
  headers: string[],
  mapping: CsvColumnMapping | undefined,
  standard: CsvColumnStandard,
  fallback: string[]
): string | null {
  const mapped = mapping?.[standard];
  if (typeof mapped === "string") {
    if (isBlankMappingValue(mapped)) {
      if (standard === "price") return findPriceHeader(headers) ?? findHeaderKey(headers, fallback);
      if (standard === "purchaseDate") return findDateHeader(headers) ?? findHeaderKey(headers, fallback);
      if (standard === "qty") return findQuantityHeader(headers) ?? findHeaderKey(headers, fallback);
      if (standard === "symbol") return findHeaderKey(headers, fallback);
      return null;
    }
    return matchHeader(headers, mapped) ?? (standard === "price" ? findPriceHeader(headers) : standard === "purchaseDate" ? findDateHeader(headers) : standard === "qty" ? findQuantityHeader(headers) : findHeaderKey(headers, fallback));
  }
  if (standard === "price") return findPriceHeader(headers) ?? findHeaderKey(headers, fallback);
  if (standard === "purchaseDate") return findDateHeader(headers) ?? findHeaderKey(headers, fallback);
  if (standard === "qty") return findQuantityHeader(headers) ?? findHeaderKey(headers, fallback);
  return findHeaderKey(headers, fallback);
}

function findHeaderKey(headers: string[], candidates: string[]): string | null {
  const map = new Map(headers.map((h) => [normKey(h), h] as const));
  for (const c of candidates) {
    const k = normKey(c);
    const hit = map.get(k);
    if (hit) return hit;
  }
  const compactMap = new Map(headers.map((h) => [compactHeaderKey(h), h] as const));
  for (const c of candidates) {
    const k = compactHeaderKey(c);
    if (!k) continue;
    const hit = compactMap.get(k);
    if (hit) return hit;
  }
  return null;
}

export function csvHasStatusColumn(text: string): boolean {
  return extractCsvHeaders(text).some((header) => {
    const key = compactHeaderKey(header);
    return key === "status" || key === "lotstatus";
  });
}

export function extractCsvHeaders(text: string): string[] {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const headerIdx = findHeaderLineIndex(lines);
  const headerLine = lines[headerIdx];
  if (!headerLine) return [];
  const delimiter = detectDelimiter(headerLine);
  return splitCsvLine(headerLine, delimiter)
    .map((header) => header.replace(/^"+|"+$/g, "").trim())
    .filter((header) => !isBlankMappingValue(header));
}

export function parseWatchlistCsv(
  text: string
): { ok: true; rows: CsvImportRow[]; skipped: string[] } | { ok: false; error: string } {
  const symbolOnly = parseSymbolOnlyText(text);
  if (symbolOnly) return symbolOnly;

  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return { ok: false, error: "No data rows in CSV." };

  const headerIdx = findHeaderLineIndex(lines);
  const headerLine = lines[headerIdx] ?? "";
  const delimiter = detectDelimiter(headerLine);
  const headers = splitCsvLine(headerLine, delimiter).map((header) => header.replace(/^"+|"+$/g, "").trim());
  const symbolIndex = headers.findIndex((header) => CSV_IMPORT_CANDIDATES.symbol.some((candidate) => normKey(header) === normKey(candidate)));
  const nameIndex = headers.findIndex((header) => CSV_IMPORT_CANDIDATES.name.some((candidate) => normKey(header) === normKey(candidate)));

  if (symbolIndex < 0) {
    return { ok: false, error: "Could not find a symbol column for watchlist import." };
  }

  const skipped: string[] = [];
  const rows: CsvImportRow[] = [];

  for (const line of lines.slice(headerIdx + 1)) {
    const cells = splitCsvLine(line, delimiter).map((cell) => cell.replace(/^"+|"+$/g, "").trim());
    const symbol = (cells[symbolIndex] ?? "").toUpperCase();
    if (!symbol) continue;
    if (!isImportableEquitySymbol(symbol)) {
      skipped.push(symbol);
      continue;
    }
    const name = nameIndex >= 0 ? cells[nameIndex] ?? "" : "";
    rows.push({
      symbol,
      qty: 0,
      price: 0,
      name: name || undefined,
    });
  }

  if (rows.length === 0) {
    return { ok: false, error: skipped.length > 0 ? "No valid symbol rows found." : "No data rows in CSV." };
  }

  return { ok: true, rows, skipped };
}

export type HoldingsImportGate =
  | { kind: "import" }
  | { kind: "profile" }
  | { kind: "review"; issues: string[] };

function holdingsDateLooksValid(raw: string): boolean {
  const value = raw.trim();
  return /^\d{4}-\d{1,2}-\d{1,2}/.test(value) || /^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/.test(value);
}

function holdingsTransactionLooksValid(raw: string): boolean {
  const txn = raw.trim().toUpperCase();
  if (!txn) return false;
  return txn.includes("BUY") || txn.includes("BOUGHT") || txn.includes("ADD")
    || txn.includes("SELL") || txn.includes("SOLD") || txn.includes("REDUCE")
    || txn.includes("SPLIT");
}

/** Multi-account files whose holding rows already have the required fields skip the mapping screen. */
export function holdingsImportGate(text: string): HoldingsImportGate {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const headerIdx = findHeaderLineIndex(lines);
  const headerLine = lines[headerIdx];
  if (!headerLine) return { kind: "profile" };
  const delimiter = detectDelimiter(headerLine);
  const headers = splitCsvLine(headerLine, delimiter).map((header) => header.replace(/^"+|"+$/g, "").trim());
  const mapping = suggestCsvColumnMapping(headers);
  const indexFor = (field: CsvColumnStandard, fallback: string[]) => {
    const mapped = mapping[field];
    if (mapped) {
      const idx = headers.findIndex((header) => normKey(header) === normKey(mapped) || compactHeaderKey(header) === compactHeaderKey(mapped));
      if (idx >= 0) return idx;
    }
    if (field === "qty") {
      const qtyIdx = headers.findIndex((header) => isQuantityHeader(header));
      if (qtyIdx >= 0) return qtyIdx;
    }
    return headers.findIndex((header) =>
      fallback.some((candidate) => normKey(header) === normKey(candidate) || compactHeaderKey(header) === compactHeaderKey(candidate))
    );
  };
  const symbolIdx = indexFor("symbol", ["symbol", "ticker"]);
  const qtyIdx = indexFor("qty", ["qty", "quantity", "shares", "qty (quantity)"]);
  const priceIdx = indexFor("price", ["price", "avg cost", "average cost"]);
  const accountIdx = indexFor("account", ["account", "acct", "portfolio", "account name"]);
  const dateIdx = indexFor("purchaseDate", ["purchaseDate", "date"]);
  const txnIdx = indexFor("transaction", ["transaction", "type", "side", "action"]);
  const impliedAccount = csvImpliedAccountName(text);
  // Mapping/profile is the next step whenever auto-map cannot skip it. Do not block load.
  if (symbolIdx < 0 || qtyIdx < 0 || priceIdx < 0) return { kind: "profile" };
  const accountImplied = accountIdx < 0 && !!impliedAccount;
  if ((accountIdx < 0 && !accountImplied) || dateIdx < 0 || txnIdx < 0) return { kind: "profile" };

  const issues: string[] = [];
  const accounts = new Set<string>();
  let holdingRows = 0;
  lines.slice(headerIdx + 1).forEach((line) => {
    if (issues.length >= 12) return;
    const cols = splitCsvLine(line, delimiter).map((cell) => cell.replace(/^"+|"+$/g, "").trim());
    const cell = (idx: number) => (idx >= 0 && idx < cols.length ? cols[idx] : "");
    const symbol = cell(symbolIdx).toUpperCase();
    const qtyText = cell(qtyIdx);
    const priceText = cell(priceIdx);
    const account = cell(accountIdx);
    const dateText = cell(dateIdx);
    const txn = cell(txnIdx).toUpperCase();
    if (!symbol && !qtyText && !priceText && !account) return;
    if (symbol === "CASH" || symbol === "$CASH") return;
    if (txn.includes("CREDIT") || txn.includes("DEBIT") || txn.includes("DIVIDEND") || txn.includes("INTEREST")) return;
    holdingRows += 1;
    const bad: string[] = [];
    if (!/^[A-Z][A-Z0-9.\-]{0,9}$/.test(symbol)) bad.push("symbol");
    const qty = parseNumber(qtyText);
    const price = parseNumber(priceText);
    if (qty == null || qty <= 0) bad.push("quantity");
    if (price == null || price <= 0) bad.push("price");
    if (!account && !impliedAccount) bad.push("account");
    if (dateIdx >= 0 && !holdingsDateLooksValid(dateText)) bad.push("date");
    if (txnIdx >= 0 && !holdingsTransactionLooksValid(txn)) bad.push("transaction type");
    if (bad.length > 0) issues.push(bad.join(", "));
    else accounts.add((account || impliedAccount || "").trim().toLowerCase());
  });
  if (holdingRows === 0 || issues.length > 0) return { kind: "profile" };
  return accounts.size <= 1 ? { kind: "profile" } : { kind: "import" };
}

export function shouldShowCsvMapping(text: string): boolean {
  const headers = extractCsvHeaders(text);
  if (headers.length === 0) return false;
  if (headers.length > 1) return true;
  const only = normKey(headers[0] ?? "");
  return CSV_IMPORT_FIELDS.some((field) => field.key.toLowerCase() === only);
}

export function csvHasPopulatedAccountColumn(text: string): boolean {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const headerIdx = findHeaderLineIndex(lines);
  const headerLine = lines[headerIdx];
  if (!headerLine) return false;
  const delimiter = detectDelimiter(headerLine);
  const headers = splitCsvLine(headerLine, delimiter).map((header) => header.replace(/^"+|"+$/g, "").trim());
  const accountIndex = headers.findIndex((header) =>
    CSV_IMPORT_CANDIDATES.account.some((candidate) => normKey(header) === normKey(candidate))
  );
  if (accountIndex < 0) return false;
  for (const line of lines.slice(headerIdx + 1)) {
    const cells = splitCsvLine(line, delimiter).map((cell) => cell.replace(/^"+|"+$/g, "").trim());
    if ((cells[accountIndex] ?? "").length > 0) return true;
  }
  return false;
}

/** Account name implied by a title line such as `Positions for account IRA as of ...`. */
export function csvImpliedAccountName(text: string): string | null {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const headerIdx = findHeaderLineIndex(lines);
  const preamble = headerIdx > 0 ? lines.slice(0, headerIdx) : lines.slice(0, 1);
  for (const line of preamble) {
    const stripped = line.replace(/^"+|"+$/g, "").trim();
    const match = stripped.match(/positions for account\s+(.+?)\s+as of/i);
    const name = match?.[1]?.trim() ?? "";
    if (name) return name.slice(0, 50);
  }
  return null;
}

/** Distinct account names already present in the file, in first-seen order. */
export function csvDetectedAccountNames(text: string): string[] {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const headerIdx = findHeaderLineIndex(lines);
  const headerLine = lines[headerIdx];
  const names: string[] = [];
  const seen = new Set<string>();
  if (headerLine) {
    const delimiter = detectDelimiter(headerLine);
    const headers = splitCsvLine(headerLine, delimiter).map((header) => header.replace(/^"+|"+$/g, "").trim());
    const accountIndex = headers.findIndex((header) =>
      CSV_IMPORT_CANDIDATES.account.some((candidate) => normKey(header) === normKey(candidate) || compactHeaderKey(header) === compactHeaderKey(candidate))
    );
    if (accountIndex >= 0) {
      for (const line of lines.slice(headerIdx + 1)) {
        const cells = splitCsvLine(line, delimiter).map((cell) => cell.replace(/^"+|"+$/g, "").trim());
        const name = (cells[accountIndex] ?? "").trim();
        if (!name) continue;
        const key = normKey(name);
        if (seen.has(key)) continue;
        seen.add(key);
        names.push(name.slice(0, 50));
      }
    }
  }
  if (names.length === 0) {
    const implied = csvImpliedAccountName(text);
    if (implied) names.push(implied);
  }
  return names;
}

/** Exact holdings export header row used by iOS and web. Import auto-detects these names. */
export const PORTFOLIO_CSV_EXPORT_HEADERS = [
  "purchaseDate",
  "status",
  "transaction",
  "symbol",
  "qty",
  "price",
  "account",
  "retirementAccount",
] as const;

/** Columns required to recognize an older or current holdings export. Status is optional so prior files still match. */
export const PORTFOLIO_CSV_IDENTITY_HEADERS = [
  "purchaseDate",
  "transaction",
  "symbol",
  "qty",
  "price",
  "account",
  "retirementAccount",
] as const satisfies readonly CsvColumnStandard[];

export function csvMatchesPortfolioExportSchema(headers: string[]): boolean {
  const compact = new Set(headers.map((header) => compactHeaderKey(header)));
  return PORTFOLIO_CSV_IDENTITY_HEADERS.every((field) => compact.has(compactHeaderKey(field)));
}

export function portfolioCsvIdentityMapping(headers: string[]): CsvColumnMapping | null {
  if (!csvMatchesPortfolioExportSchema(headers)) return null;
  const mapping: CsvColumnMapping = {};
  for (const field of PORTFOLIO_CSV_IDENTITY_HEADERS) {
    const header = headers.find((item) => compactHeaderKey(item) === compactHeaderKey(field));
    if (!header) return null;
    mapping[field] = header;
  }
  return mapping;
}

export function isClosedLotStatus(raw: string): boolean {
  const value = compactHeaderKey(raw);
  return value === "closed" || value === "close" || value === "sold" || value === "fullysold";
}

export function canSkipCsvMapping(text: string): boolean {
  return csvHasPopulatedAccountColumn(text) && csvMatchesPortfolioExportSchema(extractCsvHeaders(text));
}

export function suggestCsvColumnMapping(
  headers: string[],
  saved?: Partial<Record<string, CsvColumnStandard>>
): CsvColumnMapping {
  const suggestions: CsvColumnMapping = {};
  const bestPrice = findPriceHeader(headers);
  for (const field of CSV_IMPORT_FIELDS) {
    if (!CSV_AUTO_DETECT_FIELDS.has(field.key)) continue;
    const remembered = headers.find(
      (header) => !isBlankMappingValue(header) && saved?.[normKey(header)] === field.key
    );
    const skipRememberedPrice =
      field.key === "price" &&
      !!remembered &&
      isMarketOrQuotePriceHeader(remembered) &&
      !!bestPrice &&
      !isMarketOrQuotePriceHeader(bestPrice);
    if (remembered && !skipRememberedPrice) {
      suggestions[field.key] = remembered;
      continue;
    }
    const fallback = resolveMappedHeaderKey(headers, undefined, field.key, CSV_IMPORT_CANDIDATES[field.key]);
    if (fallback) suggestions[field.key] = fallback;
  }
  return suggestions;
}

function isSellTransaction(text: string): boolean {
  const u = text.toUpperCase();
  return u.includes("SELL") || u.includes("SOLD") || u.includes("REDUCE");
}

function isBuyTransaction(text: string): boolean {
  const u = text.toUpperCase();
  if (!u || u === "NONE" || u === "NULL" || u === "N/A" || u === "-") return true;
  return u.includes("BUY") || u.includes("BOUGHT") || u.includes("ADD");
}

type CsvTxnKind = "buy" | "sell" | "split" | "cashCredit" | "cashDebit" | "cashPlaceholder" | "invalid";

function classifyCsvTransaction(raw: string, looksLikeCashPlaceholder: boolean): CsvTxnKind {
  const u = raw.trim().toUpperCase();
  if (!u || u === "NONE" || u === "NULL" || u === "N/A" || u === "-") return "buy";
  if (u.includes("SPLIT")) return "split";
  if (u.includes("SELL") || u.includes("SOLD") || u.includes("REDUCE")) return "sell";
  if (u.includes("BUY") || u.includes("BOUGHT") || u.includes("ADD")) return "buy";
  if (u === "CASH") return looksLikeCashPlaceholder ? "cashPlaceholder" : "buy";
  if (["CREDIT", "DEPOSIT", "DIVIDEND", "INTEREST", "TRANSFER IN", "XFER IN", "CASH IN"].some((hint) => u.includes(hint))) {
    return "cashCredit";
  }
  if (["DEBIT", "WITHDRAW", "WITHDRAWAL", "TRANSFER OUT", "XFER OUT", "CASH OUT", "FEE"].some((hint) => u.includes(hint))) {
    return "cashDebit";
  }
  return "invalid";
}

function parseCsvCashDollars(qtyText: string, priceText: string, amountText: string): number | null {
  const amount = parseNumber(amountText);
  if (amount != null && Math.abs(amount) > 1e-9) return Math.abs(amount);
  const qty = parseNumber(qtyText);
  const price = parseNumber(priceText);
  if (qty != null && price != null && Math.abs(qty) > 1e-9 && Math.abs(price) > 1e-9) {
    return Math.abs(qty) * Math.abs(price);
  }
  if (qty != null && Math.abs(qty) > 1e-9) return Math.abs(qty);
  if (price != null && Math.abs(price) > 1e-9) return Math.abs(price);
  return null;
}

function isCashPlaceholderRow(symbol: string, qtyText: string, priceText: string): boolean {
  const sym = symbol.trim().toUpperCase();
  return sym === "CASH" || sym === "$CASH" || (qtyText.trim() === "" && priceText.trim() === "");
}

function hasRecognizableTransactionValues(data: Record<string, unknown>[], headerKey: string | null): boolean {
  if (!headerKey) return false;
  return data.some((row) => {
    const value = getCell(row, headerKey);
    if (!value) return false;
    const kind = classifyCsvTransaction(value, false);
    return kind === "sell" || kind === "buy" || kind === "split" || kind === "cashCredit" || kind === "cashDebit";
  });
}

function normalizeImportedDate(raw: string): string | undefined {
  const value = raw.trim();
  if (!value) return undefined;

  const isoMatch = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2].padStart(2, "0")}-${isoMatch[3].padStart(2, "0")}`;
  }

  const slashMatch = value.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/) ?? value.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
  if (slashMatch) {
    const month = slashMatch[1].length === 4 ? slashMatch[2].padStart(2, "0") : slashMatch[1].padStart(2, "0");
    const day = slashMatch[1].length === 4 ? slashMatch[3].padStart(2, "0") : slashMatch[2].padStart(2, "0");
    const year = slashMatch[1].length === 4 ? slashMatch[1] : slashMatch[3].length === 2 ? `20${slashMatch[3]}` : slashMatch[3];
    return `${year}-${month}-${day}`;
  }

  const monthNameMatch = value.match(/^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})$/i);
  if (monthNameMatch) {
    const monthIndex = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].indexOf(monthNameMatch[1].toLowerCase());
    if (monthIndex >= 0) {
      const month = (monthIndex + 1).toString().padStart(2, "0");
      const day = monthNameMatch[2].padStart(2, "0");
      return `${monthNameMatch[3]}-${month}-${day}`;
    }
  }

  const isoWithTimeMatch = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})[T\s].*$/);
  if (isoWithTimeMatch) {
    return `${isoWithTimeMatch[1]}-${isoWithTimeMatch[2].padStart(2, "0")}-${isoWithTimeMatch[3].padStart(2, "0")}`;
  }

  return undefined;
}

function parseRetirementAccountFlag(raw: string): boolean | undefined {
  const value = raw.trim().toLowerCase();
  if (!value) return undefined;
  if (
    ["yes", "y", "true", "1", "retirement", "ira", "roth", "401k", "tax-exempt", "tax exempt"].includes(value) ||
    value.includes("ira") ||
    value.includes("roth") ||
    value.includes("401k") ||
    value.includes("retirement") ||
    value.includes("tax-exempt")
  ) {
    return true;
  }
  if (
    ["no", "n", "false", "0", "taxable", "brokerage"].includes(value) ||
    value.includes("taxable") ||
    value.includes("brokerage")
  ) {
    return false;
  }
  return undefined;
}

/**
 * Parse CSV from iOS-compatible formats:
 * - Extended: Symbol, Quantity, AverageCost, ShortSMA, DynamicFactor, …
 * - Lots: purchaseDate, status, transaction, symbol, qty, price [, account, retirementAccount]
 * - Simple: symbol + quantity/qty + price/average cost (flexible headers)
 */
export async function parsePortfolioCsv(
  text: string,
  options?: { columnMapping?: CsvColumnMapping }
): Promise<
  | {
      ok: true;
      rows: CsvImportRow[];
      trades: CsvImportTrade[];
      skipped: string[];
      rowErrors: string[];
      cashAdjustments: CsvCashAdjustment[];
    }
  | { ok: false; error: string }
> {
  const symbolOnly = parseSymbolOnlyText(text);
  if (symbolOnly) return { ...symbolOnly, trades: [], rowErrors: [], cashAdjustments: [] };
  const mapping = options?.columnMapping;

  const parsed = await parseCsvRecords(text);
  if (parsed.error) {
    const fallback = parseSymbolOnlyText(text);
    if (fallback) return { ...fallback, trades: [], rowErrors: [], cashAdjustments: [] };
    return { ok: false, error: parsed.error };
  }

  const data = parsed.data.filter((row) => Object.values(row).some((v) => v != null && String(v).trim() !== ""));
  if (data.length === 0) {
    return { ok: false, error: "No data rows in CSV." };
  }

  const headers = Object.keys(data[0] ?? {});
  const keySet = new Set(headers.map(normKey));

  const resolveExplicitOptionalHeader = (
    standard: CsvColumnStandard,
    fallback: string[]
  ): string | null => {
    const configured = mapping?.[standard];
    if (configured && configured.toLowerCase() !== "none") {
      return resolveMappedHeaderKey(headers, mapping, standard, fallback);
    }
    return resolveMappedHeaderKey(headers, mapping, standard, fallback);
  };

  const skipped: string[] = [];
  const out: CsvImportRow[] = [];
  const trades: CsvImportTrade[] = [];
  const validationErrors: string[] = [];
  const cashByAccount = new Map<string, { name: string; amount: number }>();
  let tradeSourceOrder = 0;

  const cashRows: CsvCashAdjustment[] = [];
  const addCashAdjustment = (account: string | undefined, signed: number, txn = "", day = "") => {
    if (Math.abs(signed) <= 1e-9) return;
    const name = displayAccount(account);
    const key = name.toLowerCase();
    cashByAccount.set(key, { name, amount: (cashByAccount.get(key)?.amount ?? 0) + signed });
    const label = txn.trim().toUpperCase();
    if (!label) {
      const existing = cashRows.find((row) => row.kind === "balance" && row.account.toLowerCase() === key);
      if (existing) {
        existing.account = preferredAccountLabel(existing.account, name);
        existing.amount += signed;
      } else cashRows.push({ account: name, amount: signed, kind: "balance" });
      return;
    }
    const income = ["DIVIDEND", "INTEREST", "FEE"].some((hint) => label.includes(hint));
    cashRows.push({
      account: name,
      amount: signed,
      kind: income ? "income" : "transfer",
      key: `${day || "none"}|${label}|${signed.toFixed(2)}`,
    });
  };
  const cashAdjustments = () => cashRows;

  const isExtended =
    keySet.has("symbol") &&
    keySet.has("quantity") &&
    keySet.has("averagecost") &&
    keySet.has("shortsma") &&
    keySet.has("dynamicfactor");

  if (isExtended) {
    const kSymbol = resolveMappedHeaderKey(headers, mapping, "symbol", ["Symbol", "symbol"]);
    const kQty = resolveMappedHeaderKey(headers, mapping, "qty", ["Quantity", "quantity"]);
    const kAvg = resolveMappedHeaderKey(headers, mapping, "price", ["AverageCost", "average cost"]);
    const kSma = findHeaderKey(headers, ["ShortSMA", "shortSMA"]);
    const kDyn = findHeaderKey(headers, ["DynamicFactor", "dynamic factor"]);
    const kSL = findHeaderKey(headers, ["StockLimit", "stock limit"]);
    const kTL = findHeaderKey(headers, ["TransactionLimit", "transaction limit"]);
    const kTp = findHeaderKey(headers, ["TargetPrice", "target price"]);
    const kName = resolveMappedHeaderKey(headers, mapping, "name", ["Name", "name"]);
    const kDate = resolveMappedHeaderKey(headers, mapping, "purchaseDate", CSV_IMPORT_CANDIDATES.purchaseDate);
    const kAccount = resolveExplicitOptionalHeader("account", ["account", "Account", "profile", "profileName", "accountName"]);
    const kRetirement = resolveExplicitOptionalHeader("retirementAccount", ["retirementAccount", "retirement account", "accountType", "account type"]);
    const kStatus = findHeaderKey(headers, ["status", "lot status", "lotStatus"]);
    if (!kSymbol || !kQty || !kAvg) {
      return { ok: false, error: "Extended CSV is missing Symbol, Quantity, or AverageCost." };
    }

    for (const row of data) {
      const sym = getCell(row, kSymbol).toUpperCase();
      if (!sym) continue;
      if (!isImportableEquitySymbol(sym)) {
        skipped.push(sym);
        continue;
      }
      const closedStatus = !!(kStatus && isClosedLotStatus(getCell(row, kStatus)));
      const qty = parseNumber(getCell(row, kQty)) ?? 0;
      const price = perSharePriceFromCell(parseNumber(getCell(row, kAvg)) ?? 0, Math.abs(qty), kAvg);
      const shortSMA = parseNumber(getCell(row, kSma ?? "")) ?? undefined;
      const dynamicFactor = parseNumber(getCell(row, kDyn ?? "")) ?? undefined;
      const stockLimit = parseNumber(getCell(row, kSL ?? "")) ?? undefined;
      const transactionLimit = parseNumber(getCell(row, kTL ?? "")) ?? undefined;
      const targetPrice = parseNumber(getCell(row, kTp ?? "")) ?? undefined;
      const nameRaw = getCell(row, kName ?? "");
      const rawDate = getCell(row, kDate ?? "");
      const purchaseDate = normalizeImportedDate(rawDate);
      const account = normalizeImportedAccountName(getCell(row, kAccount ?? ""));
      const isRetirementAccount = parseRetirementAccountFlag(getCell(row, kRetirement ?? ""));
      const accountError = account ? validateImportedAccountName(sym, account) : null;
      if (accountError) {
        validationErrors.push(accountError);
        continue;
      }
      const dateError = validateImportedDate(sym, rawDate, purchaseDate);
      if (dateError) {
        validationErrors.push(dateError);
        continue;
      }
      if (Math.abs(qty) > 1_000_000) {
        validationErrors.push(`Unreasonably large quantity ${Math.abs(qty)} for ${sym}.`);
        continue;
      }
      if (price < 0 || price > 10_000) {
        validationErrors.push(`Invalid price ${price} for ${sym}.`);
        continue;
      }
      if (closedStatus || qty < 0) {
        trades.push({
          symbol: sym,
          qty: Math.abs(qty),
          price: Math.max(0, price),
          tradeDate: normalizeTradeDate(purchaseDate),
          account,
          isRetirementAccount,
          sourceOrder: tradeSourceOrder++,
          closedStatus,
        });
        continue;
      }
      out.push({
        symbol: sym,
        qty: Math.max(0, qty),
        price: Math.max(0, price),
        purchaseDate,
        account,
        isRetirementAccount,
        shortSMA: shortSMA != null ? Math.round(shortSMA) : undefined,
        dynamicFactor: dynamicFactor ?? undefined,
        stockLimit: stockLimit ?? undefined,
        transactionLimit: transactionLimit ?? undefined,
        targetPrice: targetPrice ?? undefined,
        name: nameRaw || undefined,
      });
    }
    if (out.length === 0) {
      if (trades.length > 0 || cashByAccount.size > 0) {
        return { ok: true, rows: [], trades, skipped, rowErrors: validationErrors, cashAdjustments: cashAdjustments() };
      }
      if (validationErrors.length > 0) return { ok: false, error: validationErrors.join(" ") };
      return { ok: false, error: "No valid symbol rows in extended CSV." };
    }
    return { ok: true, rows: out, trades, skipped, rowErrors: validationErrors, cashAdjustments: cashAdjustments() };
  }

  const kSymLot = resolveMappedHeaderKey(headers, mapping, "symbol", ["symbol", "Symbol", "ticker"]);
  const kQtyLot = resolveMappedHeaderKey(headers, mapping, "qty", ["qty", "Qty", "quantity", "Quantity", "shares"]);
  const kTxnLot = resolveMappedHeaderKey(headers, mapping, "transaction", ["transaction", "Transaction", "side", "action"]);
  /* Lot-style rows (iOS export): symbol + qty + transaction/side. SELL/SOLD rows become trades. */
  const isLot = kSymLot != null && kQtyLot != null && hasRecognizableTransactionValues(data, kTxnLot);

  if (isLot) {
    const kSym = kSymLot;
    const kQty = kQtyLot;
    const kPrice = resolveMappedHeaderKey(headers, mapping, "price", ["price", "Price", "average cost", "AverageCost", "cost"]);
    const kTxn = kTxnLot;
    const kDate = resolveMappedHeaderKey(headers, mapping, "purchaseDate", CSV_IMPORT_CANDIDATES.purchaseDate);
    const kAccount = resolveExplicitOptionalHeader("account", ["account", "Account", "profile", "profileName", "accountName"]);
    const kRetirement = resolveExplicitOptionalHeader("retirementAccount", ["retirementAccount", "retirement account", "accountType", "account type"]);
    const kStatus = findHeaderKey(headers, ["status", "lot status", "lotStatus"]);
    const kAmount = findHeaderKey(headers, ["amount", "market value", "marketvalue", "value", "total value", "net amount"]);

    for (const row of data) {
      const sym = getCell(row, kSym).toUpperCase();
      const closedStatus = !!(kStatus && isClosedLotStatus(getCell(row, kStatus)));
      const txn = kTxn ? getCell(row, kTxn) : "";
      const rawQty = kQty ? getCell(row, kQty) : "";
      const rawPrice = kPrice ? getCell(row, kPrice) : "";
      const rawAmount = kAmount ? getCell(row, kAmount) : "";
      const isCashPlaceholder = isCashPlaceholderRow(sym, rawQty, rawPrice);
      const kind = classifyCsvTransaction(txn, isCashPlaceholder);
      const account = normalizeImportedAccountName(getCell(row, kAccount ?? ""));
      if (kind === "cashCredit" || kind === "cashDebit") {
        const dollars = parseCsvCashDollars(rawQty, rawPrice, rawAmount);
        if (dollars == null) {
          validationErrors.push(`Cash ${kind === "cashCredit" ? "CREDIT" : "DEBIT"} row needs an amount (or qty × price).`);
          continue;
        }
        addCashAdjustment(account, kind === "cashCredit" ? dollars : -dollars, txn, normalizeImportedDate(getCell(row, kDate ?? "")) ?? "");
        continue;
      }
      if (sym === "CASH" || sym === "$CASH") {
        if (kind === "cashPlaceholder" || (!rawQty && !rawPrice && !rawAmount)) continue;
        const dollars = parseCsvCashDollars(rawQty, rawPrice, rawAmount);
        if (dollars != null) addCashAdjustment(account, dollars);
        continue;
      }
      if (!sym) continue;
      if (!isImportableEquitySymbol(sym)) {
        skipped.push(sym);
        continue;
      }
      const isSell = kind === "sell" || closedStatus;
      if (txn && !closedStatus) {
        if (kind === "cashPlaceholder") continue;
        if (kind === "invalid") continue;
      }
      const hasQty = rawQty.length > 0;
      const hasPrice = rawPrice.length > 0;
      if (hasQty !== hasPrice) {
        validationErrors.push(
          `Row for ${sym} is missing ${hasQty ? "price" : "quantity"}. Leave both blank for watchlist-only, or provide both for holdings.`
        );
        continue;
      }

      const qty = hasQty ? parseNumber(rawQty) ?? 0 : 0;
      const price = hasPrice ? perSharePriceFromCell(parseNumber(rawPrice) ?? 0, Math.abs(qty), kPrice) : 0;
      const rawDate = getCell(row, kDate ?? "");
      const purchaseDate = normalizeImportedDate(rawDate);
      const isRetirementAccount = parseRetirementAccountFlag(getCell(row, kRetirement ?? ""));
      const accountError = account ? validateImportedAccountName(sym, account) : null;
      if (accountError) {
        validationErrors.push(accountError);
        continue;
      }
      const dateError = validateImportedDate(sym, rawDate, purchaseDate);
      if (dateError) {
        validationErrors.push(dateError);
        continue;
      }
      if (Math.abs(qty) > 1_000_000) {
        validationErrors.push(`Unreasonably large quantity ${Math.abs(qty)} for ${sym}.`);
        continue;
      }
      if (price < 0 || price > 10_000) {
        validationErrors.push(`Invalid price ${price} for ${sym}.`);
        continue;
      }
      if (isSell || qty < 0) {
        if (!(Math.abs(qty) > 0) || !(price > 0)) {
          validationErrors.push(`SELL for ${sym} requires both quantity and price.`);
          continue;
        }
        trades.push({
          symbol: sym,
          qty: Math.abs(qty),
          price: Math.max(0, price),
          tradeDate: normalizeTradeDate(purchaseDate),
          account,
          isRetirementAccount,
          sourceOrder: tradeSourceOrder++,
          closedStatus,
        });
        continue;
      }
      out.push({
        symbol: sym,
        qty: Math.max(0, qty),
        price: Math.max(0, price),
        purchaseDate,
        account,
        isRetirementAccount,
      });
    }
    if (out.length === 0) {
      if (trades.length > 0 || cashByAccount.size > 0) {
        return { ok: true, rows: [], trades, skipped, rowErrors: validationErrors, cashAdjustments: cashAdjustments() };
      }
      if (validationErrors.length > 0) return { ok: false, error: validationErrors.join(" ") };
      return { ok: false, error: "No importable rows (invalid symbols or empty)." };
    }
    return { ok: true, rows: out, trades, skipped, rowErrors: validationErrors, cashAdjustments: cashAdjustments() };
  }

  /* Simple / broker-style */
  const kSym = resolveMappedHeaderKey(headers, mapping, "symbol", ["symbol", "Symbol", "ticker", "Ticker", "code"]);
  if (!kSym) {
    return { ok: false, error: "Could not find a symbol column (expected Symbol, ticker, etc.)." };
  }
  const kQty = resolveMappedHeaderKey(headers, mapping, "qty", ["qty", "quantity", "Quantity", "shares", "Shares", "quantity."]);
  const kPrice = resolveMappedHeaderKey(headers, mapping, "price", CSV_IMPORT_CANDIDATES.price);
  const kTxn = resolveMappedHeaderKey(headers, mapping, "transaction", ["transaction", "Transaction", "side", "action"]);
  const kDate = resolveMappedHeaderKey(headers, mapping, "purchaseDate", CSV_IMPORT_CANDIDATES.purchaseDate);
  const kAccount = resolveExplicitOptionalHeader("account", ["account", "Account", "profile", "profileName", "accountName"]);
  const kRetirement = resolveExplicitOptionalHeader("retirementAccount", ["retirementAccount", "retirement account", "accountType", "account type"]);
  const kStatus = findHeaderKey(headers, ["status", "lot status", "lotStatus"]);
  const kAmount = findHeaderKey(headers, ["amount", "market value", "marketvalue", "value", "total value", "net amount"]);

  for (const row of data) {
    const sym = getCell(row, kSym).toUpperCase();
    const closedStatus = !!(kStatus && isClosedLotStatus(getCell(row, kStatus)));
    const txn = kTxn ? getCell(row, kTxn) : "";
    const rawQty = kQty ? getCell(row, kQty) : "";
    const rawPrice = kPrice ? getCell(row, kPrice) : "";
    const rawAmount = kAmount ? getCell(row, kAmount) : "";
    const isCashPlaceholder = isCashPlaceholderRow(sym, rawQty, rawPrice);
    const kind = classifyCsvTransaction(txn, isCashPlaceholder);
    const account = normalizeImportedAccountName(getCell(row, kAccount ?? ""));
    if (kind === "cashCredit" || kind === "cashDebit") {
      const dollars = parseCsvCashDollars(rawQty, rawPrice, rawAmount);
      if (dollars == null) {
        validationErrors.push(`Cash ${kind === "cashCredit" ? "CREDIT" : "DEBIT"} row needs an amount (or qty × price).`);
        continue;
      }
      addCashAdjustment(account, kind === "cashCredit" ? dollars : -dollars, txn, normalizeImportedDate(getCell(row, kDate ?? "")) ?? "");
      continue;
    }
    if (sym === "CASH" || sym === "$CASH") {
      if (kind === "cashPlaceholder" || (!rawQty && !rawPrice && !rawAmount)) continue;
      const dollars = parseCsvCashDollars(rawQty, rawPrice, rawAmount);
      if (dollars != null) addCashAdjustment(account, dollars);
      continue;
    }
    if (!sym) continue;
    if (!isImportableEquitySymbol(sym)) {
      skipped.push(sym);
      continue;
    }
    const isSell = kind === "sell" || closedStatus;
    if (txn && !closedStatus) {
      if (kind === "cashPlaceholder") continue;
      if (kind === "invalid") continue;
    }
    const hasQty = rawQty.length > 0;
    const hasPrice = rawPrice.length > 0;
    if (hasQty !== hasPrice) {
      validationErrors.push(
        `Row for ${sym} is missing ${hasQty ? "price" : "quantity"}. Leave both blank for watchlist-only, or provide both for holdings.`
      );
      continue;
    }

    const qty = hasQty ? parseNumber(rawQty) ?? 0 : 0;
    const price = hasPrice ? perSharePriceFromCell(parseNumber(rawPrice) ?? 0, Math.abs(qty), kPrice) : 0;
    const rawDate = getCell(row, kDate ?? "");
    const purchaseDate = normalizeImportedDate(rawDate);
    const isRetirementAccount = parseRetirementAccountFlag(getCell(row, kRetirement ?? ""));
    const accountError = account ? validateImportedAccountName(sym, account) : null;
    if (accountError) {
      validationErrors.push(accountError);
      continue;
    }
    const dateError = validateImportedDate(sym, rawDate, purchaseDate);
    if (dateError) {
      validationErrors.push(dateError);
      continue;
    }
    if (Math.abs(qty) > 1_000_000) {
      validationErrors.push(`Unreasonably large quantity ${Math.abs(qty)} for ${sym}.`);
      continue;
    }
    if (price < 0 || price > 10_000) {
      validationErrors.push(`Invalid price ${price} for ${sym}.`);
      continue;
    }
    if (isSell || qty < 0) {
      if (!(Math.abs(qty) > 0) || !(price > 0)) {
        validationErrors.push(`SELL for ${sym} requires both quantity and price.`);
        continue;
      }
      trades.push({
        symbol: sym,
        qty: Math.abs(qty),
        price: Math.max(0, price),
        tradeDate: normalizeTradeDate(purchaseDate),
        account,
        isRetirementAccount,
        sourceOrder: tradeSourceOrder++,
        closedStatus,
      });
      continue;
    }
    out.push({
      symbol: sym,
      qty: Math.max(0, qty),
      price: Math.max(0, price),
      purchaseDate,
      account,
      isRetirementAccount,
    });
  }

  if (out.length === 0) {
    if (trades.length > 0 || cashByAccount.size > 0) {
      return { ok: true, rows: [], trades, skipped, rowErrors: validationErrors, cashAdjustments: cashAdjustments() };
    }
    if (validationErrors.length > 0) return { ok: false, error: validationErrors.join(" ") };
    return { ok: false, error: "No valid symbol rows found." };
  }
  return { ok: true, rows: out, trades, skipped, rowErrors: validationErrors, cashAdjustments: cashAdjustments() };
}

/** Matches iOS `PortfolioPageView.generateCSV`, including account metadata. */
export function exportWatchlistCsv(stocks: CsvExportStock[]): string {
  const header = "symbol";
  const esc = (f: string) => {
    if (f.includes(",") || f.includes('"') || f.includes("\n")) return `"${f.replace(/"/g, '""')}"`;
    return f;
  };
  // Only export watchlist-only symbols (no holdings); or export all if caller passes filtered list
  const lines = [header];
  for (const s of stocks) {
    if (s.symbol.trim()) lines.push(esc(s.symbol.trim()));
  }
  return lines.join("\n");
}

export function exportPortfolioCsv(
  stocks: CsvExportStock[],
  lotsBySymbol?: Record<
    string,
    {
      open: Array<{ quantity: number; costBasis: number; purchaseDate: string; account?: string; isRetirementAccount?: boolean | null }>;
      sold: Array<{ quantity: number; saleDate?: string; salePrice: number; account?: string; isRetirementAccount?: boolean | null }>;
    }
  >
): string {
  const header = PORTFOLIO_CSV_EXPORT_HEADERS.join(",");
  const accountLabels = collapseAccountLabels(
    stocks.flatMap((stock) => {
      const bundle = lotsBySymbol?.[stock.symbol];
      return [
        ...(bundle?.open ?? []).map((lot) => lot.account),
        ...(bundle?.sold ?? []).map((lot) => lot.account),
      ];
    })
  );
  const esc = (f: string) => {
    if (f.includes(",") || f.includes('"') || f.includes("\n")) return `"${f.replace(/"/g, '""')}"`;
    return f;
  };
  const lines = [header];
  for (const s of stocks) {
    if (s.symbol === "$CASH" || s.symbol === "CASH") continue;
    const bundle = lotsBySymbol?.[s.symbol];
    const openLots = bundle?.open ?? [];
    const soldLots = bundle?.sold ?? [];

    if (openLots.length > 0 || soldLots.length > 0) {
      for (const lot of openLots) {
        const row = [
          lot.purchaseDate || "",
          "open",
          "BUY",
          s.symbol,
          String(lot.quantity),
          lot.costBasis.toFixed(2),
          collapsedAccount(lot.account, accountLabels),
          lot.isRetirementAccount == null ? "" : lot.isRetirementAccount ? "yes" : "no",
        ].map(esc);
        lines.push(row.join(","));
      }
      for (const lot of soldLots) {
        const saleDate = (lot.saleDate || "").slice(0, 10);
        const row = [
          saleDate,
          "closed",
          "SELL",
          s.symbol,
          String(lot.quantity),
          lot.salePrice.toFixed(2),
          collapsedAccount(lot.account, accountLabels),
          lot.isRetirementAccount == null ? "" : lot.isRetirementAccount ? "yes" : "no",
        ].map(esc);
        lines.push(row.join(","));
      }
    } else if (s.quantity > 0) {
      const row = ["", "open", "BUY", s.symbol, String(s.quantity), s.averageCost.toFixed(2), collapsedAccount("", accountLabels), ""].map(esc);
      lines.push(row.join(","));
    }
  }
  return lines.join("\n");
}

export function downloadCsv(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
