/** The color code for each per-stock number: strong is green, middling is amber or orange, weak is red. */
export function scoreTextClass(score: number | null | undefined): string {
  if (score == null || !Number.isFinite(score)) return "text-subtle";
  if (score >= 90) return "text-emerald-600 dark:text-emerald-400";
  if (score >= 80) return "text-emerald-600/90 dark:text-emerald-300";
  if (score >= 70) return "text-primary";
  if (score >= 60) return "text-amber-600 dark:text-amber-300";
  return "text-[color:var(--status-loss)]";
}

export function upsideTextClass(upside: number | null | undefined): string {
  if (upside == null || !Number.isFinite(upside)) return "text-subtle";
  if (upside > 50) return "text-emerald-600 dark:text-emerald-400";
  if (upside >= 25) return "text-orange-600 dark:text-orange-400";
  return "text-[color:var(--status-loss)]";
}

export function pegTextClass(peg: number | null | undefined): string {
  if (peg == null || !Number.isFinite(peg) || peg <= 0) return "text-subtle";
  if (peg <= 1) return "text-emerald-700 dark:text-emerald-400";
  if (peg > 2) return "text-[color:var(--status-loss)]";
  return "text-foreground";
}

export function debtRatioTextClass(raw: number | null | undefined): string {
  if (raw == null || !Number.isFinite(raw) || raw < 0) return "text-subtle";
  const ratio = raw > 1 ? raw / 100 : raw;
  if (ratio < 0.5) return "text-emerald-700 dark:text-emerald-400";
  if (ratio > 1) return "text-[color:var(--status-loss)]";
  return "text-foreground";
}

export function analystRatingTextClass(value: string | null | undefined): string {
  const rating = typeof value === "string" ? Number.parseFloat(value) : Number.NaN;
  if (!Number.isFinite(rating)) return "text-subtle";
  if (rating >= 4.5) return "text-emerald-600 dark:text-emerald-400";
  if (rating >= 4.0) return "text-emerald-600/90 dark:text-emerald-300";
  if (rating >= 3.5) return "text-primary";
  if (rating >= 3.0) return "text-amber-600 dark:text-amber-300";
  return "text-[color:var(--status-loss)]";
}
