/* The color tiers people know from before: green is strong, amber is middling, red is weak. */

export function analystRatingTone(value: string | null | undefined): string {
  const rating = typeof value === "string" ? Number.parseFloat(value) : Number.NaN;
  if (!Number.isFinite(rating)) return "text-foreground";
  if (rating >= 4.5) return "text-emerald-600 dark:text-emerald-400";
  if (rating >= 4.0) return "text-emerald-600/90 dark:text-emerald-300";
  if (rating >= 3.5) return "text-primary dark:text-primary";
  if (rating >= 3.0) return "text-amber-600 dark:text-amber-300";
  if (rating >= 2.5) return "text-[color:color-mix(in_srgb,var(--status-loss)_85%,transparent)]";
  return "text-[color:var(--status-loss)]";
}

export function scoreTone(score: number | null | undefined): string {
  if (score == null || !Number.isFinite(score)) return "text-foreground";
  if (score >= 90) return "text-emerald-600 dark:text-emerald-400";
  if (score >= 80) return "text-emerald-600/90 dark:text-emerald-300";
  if (score >= 70) return "text-primary dark:text-primary";
  if (score >= 60) return "text-amber-600 dark:text-amber-300";
  if (score >= 50) return "text-[color:color-mix(in_srgb,var(--status-loss)_85%,transparent)]";
  return "text-[color:var(--status-loss)]";
}

export function sentimentTone(score: number | null | undefined): string {
  if (score == null || !Number.isFinite(score)) return "text-foreground";
  if (score >= 70) return "text-emerald-600 dark:text-emerald-400";
  if (score >= 55) return "text-primary dark:text-primary";
  if (score >= 45) return "text-foreground";
  if (score >= 30) return "text-amber-600 dark:text-amber-300";
  return "text-[color:var(--status-loss)]";
}

export function sentimentFill(score: number | null | undefined): string {
  if (score == null || !Number.isFinite(score)) return "bg-border";
  if (score >= 70) return "bg-emerald-500";
  if (score >= 55) return "bg-primary";
  if (score >= 45) return "bg-slate-400 dark:bg-slate-500";
  if (score >= 30) return "bg-amber-500";
  return "bg-[color:var(--status-loss)]";
}
