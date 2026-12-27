import { upsertProfile } from "@/lib/account-profiles";
import { activeHoldingAccountNames } from "@/lib/cash-accounts";
import { normalizeCsvHeader, type CsvColumnMapping, type CsvColumnStandard } from "@/lib/csvPortfolio";
import { usePortfolioStore } from "@/store/portfolioStore";

const CSV_MAPPING_MEMORY_KEY = "stocks-pm-csv-mapping-memory:v1";
const CSV_MAPPING_PRESETS_KEY = "stocks-pm-csv-mapping-presets:v1";

export type SavedCsvMappingPreset = {
  id: string;
  name: string;
  mapping: CsvColumnMapping;
  defaultAccountName: string;
  defaultRetirementAccount: "no" | "yes";
  updatedAt: string;
};

export type CloudCsvMappingPresetRow = {
  id?: string;
  name?: string;
  mapping?: unknown;
  defaultAccountName?: string;
  defaultRetirementAccount?: "no" | "yes";
  retirementAccountSelection?: "no" | "yes";
  updatedAt?: string;
};

export type CsvMappingsFunctionResponse = {
  success?: boolean;
  mappings?: CloudCsvMappingPresetRow[];
};

export function loadSavedMappingMemory(): Partial<Record<string, CsvColumnStandard>> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(CSV_MAPPING_MEMORY_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Partial<Record<string, CsvColumnStandard>>;
  } catch {
    return {};
  }
}

export function saveMappingMemory(mapping: CsvColumnMapping) {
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

export function loadSavedMappingPresets(): SavedCsvMappingPreset[] {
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

export function persistSavedMappingPresets(presets: SavedCsvMappingPreset[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CSV_MAPPING_PRESETS_KEY, JSON.stringify(presets));
  } catch {
    // ignore storage failures
  }
}

export function upsertSavedMappingPreset(preset: Omit<SavedCsvMappingPreset, "id" | "updatedAt"> & { id?: string }): SavedCsvMappingPreset[] {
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

export function removeSavedMappingPreset(id: string): SavedCsvMappingPreset[] {
  const next = loadSavedMappingPresets().filter((item) => item.id !== id);
  persistSavedMappingPresets(next);
  return next;
}

export function normalizeCloudPreset(item: CloudCsvMappingPresetRow): SavedCsvMappingPreset | null {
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
