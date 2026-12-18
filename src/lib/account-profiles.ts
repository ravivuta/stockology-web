import {
  accountKey,
  canonicalAccount,
  collapseAccountLabels,
  displayAccount,
  preferredAccountLabel,
} from "@/lib/cash-accounts";

export type AccountProfile = {
  name: string;
  isRetirementAccount: boolean | null;
};

const UNIFIED_PROFILES_KEY = "stocks-pm-account-profiles:v1";
const CSV_MAPPING_PRESETS_KEY = "stocks-pm-csv-mapping-presets:v1";

type PersistedProfile = {
  name: string;
  isRetirementAccount?: boolean | null;
};

function readJsonArray(raw: string | null): unknown[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadUnifiedProfilesMap(): Map<string, AccountProfile> {
  const byKey = new Map<string, AccountProfile>();
  if (typeof window === "undefined") return byKey;

  const merge = (nameRaw: string, isRetirementAccount: boolean | null) => {
    const trimmed = nameRaw.trim();
    if (!trimmed) return;
    const displayed = displayAccount(trimmed);
    const key = accountKey(displayed);
    if (!key) return;
    const existing = byKey.get(key);
    if (existing) {
      byKey.set(key, {
        name: preferredAccountLabel(existing.name, displayed),
        isRetirementAccount: existing.isRetirementAccount ?? isRetirementAccount,
      });
      return;
    }
    byKey.set(key, { name: displayed, isRetirementAccount });
  };

  for (const item of readJsonArray(window.localStorage.getItem(UNIFIED_PROFILES_KEY))) {
    if (!item || typeof item !== "object") continue;
    const row = item as PersistedProfile;
    if (typeof row.name !== "string") continue;
    merge(row.name, typeof row.isRetirementAccount === "boolean" ? row.isRetirementAccount : null);
  }

  // Fold CSV mapping preset account names into the same case-insensitive map.
  for (const item of readJsonArray(window.localStorage.getItem(CSV_MAPPING_PRESETS_KEY))) {
    if (!item || typeof item !== "object") continue;
    const row = item as {
      defaultAccountName?: string;
      defaultRetirementAccount?: string;
    };
    const name = typeof row.defaultAccountName === "string" ? row.defaultAccountName.trim() : "";
    if (!name) continue;
    const selection =
      typeof row.defaultRetirementAccount === "string" ? row.defaultRetirementAccount.toLowerCase() : "";
    const isRetirementAccount = selection === "yes" ? true : selection === "no" ? false : null;
    merge(name, isRetirementAccount);
  }

  return byKey;
}

function persistUnifiedProfiles(byKey: Map<string, AccountProfile>) {
  if (typeof window === "undefined") return;
  const collapsed = deduplicatedProfiles([...byKey.values()]);
  const payload: PersistedProfile[] = collapsed.map((profile) => ({
    name: profile.name,
    isRetirementAccount: profile.isRetirementAccount,
  }));
  try {
    window.localStorage.setItem(UNIFIED_PROFILES_KEY, JSON.stringify(payload));
  } catch {
    // ignore quota / private-mode failures
  }
}

/** Known profile/account labels used for case-insensitive reuse. */
export function knownAccountNames(options?: {
  saved?: AccountProfile[];
  extra?: Iterable<string | null | undefined>;
}): string[] {
  const saved = options?.saved ?? loadSavedProfiles();
  const labels = collapseAccountLabels([...saved.map((profile) => profile.name), ...(options?.extra ?? [])]);
  return [...labels.values()];
}

/** Canonical casing for an account name against saved profiles + extras (cash/FI/live). */
export function canonicalProfileName(name: string, extraKnown: Iterable<string> = []): string {
  return canonicalAccount(name, knownAccountNames({ extra: extraKnown }));
}

/** Merge profile/account labels into one list per case-insensitive key. */
export function deduplicatedProfiles(
  profiles: AccountProfile[],
  extraNames: Iterable<string> = []
): AccountProfile[] {
  const byKey = new Map<string, AccountProfile>();

  const merge = (raw: string, isRetirementAccount: boolean | null) => {
    const displayed = displayAccount(raw);
    const key = accountKey(displayed);
    if (!key) return;
    const existing = byKey.get(key);
    if (existing) {
      byKey.set(key, {
        name: preferredAccountLabel(existing.name, displayed),
        isRetirementAccount: existing.isRetirementAccount ?? isRetirementAccount,
      });
      return;
    }
    byKey.set(key, { name: displayed, isRetirementAccount });
  };

  for (const profile of profiles) {
    merge(profile.name, profile.isRetirementAccount);
  }
  for (const name of extraNames) {
    if (typeof name !== "string") continue;
    merge(name, null);
  }

  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

/**
 * Upsert by case-insensitive key; returns the canonical stored name.
 * Reuses existing casing when a profile already matches ignoring case.
 */
export function upsertProfile(
  name: string,
  isRetirementAccount?: boolean | null,
  extraKnown: Iterable<string> = []
): string {
  const trimmed = name.trim();
  if (!trimmed) return "";

  const byKey = loadUnifiedProfilesMap();
  for (const extra of extraKnown) {
    if (typeof extra !== "string") continue;
    const displayed = displayAccount(extra);
    const key = accountKey(displayed);
    if (!key || byKey.has(key)) continue;
    byKey.set(key, { name: displayed, isRetirementAccount: null });
  }

  const key = accountKey(trimmed);
  if (!key) return "";

  const existing = byKey.get(key);
  if (existing) {
    const canonical = existing.name;
    const resolvedType = isRetirementAccount ?? existing.isRetirementAccount;
    byKey.set(key, { name: canonical, isRetirementAccount: resolvedType ?? null });
    persistUnifiedProfiles(byKey);
    return canonical;
  }

  const displayed = displayAccount(trimmed);
  byKey.set(key, {
    name: displayed,
    isRetirementAccount: isRetirementAccount ?? null,
  });
  persistUnifiedProfiles(byKey);
  return displayed;
}

export function loadSavedProfiles(): AccountProfile[] {
  return deduplicatedProfiles([...loadUnifiedProfilesMap().values()]);
}
