/** Lab durations are calendar spans: 1 year starts 365 days before today, 2 years 730, through 5 years. */
export function labWindowStart(years: number, now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  const today = `${get("year")}-${get("month")}-${get("day")}`;
  const [year, month, day] = today.split("-").map(Number);
  const span = Math.max(1, Math.trunc(years) || 1) * 365;
  return new Date(Date.UTC(year, (month ?? 1) - 1, (day ?? 1) - span)).toISOString().slice(0, 10);
}

/**
 * First replay index on or after the calendar start, and only after `warmup` earlier closes exist for the average.
 * Returns dates.length when no close falls inside the window.
 */
export function labReplayStartIndex(dates: string[], years: number, warmup: number, now = new Date()): number {
  const start = labWindowStart(years, now);
  let index = Math.max(0, Math.trunc(warmup));
  while (index < dates.length && dates[index].slice(0, 10) < start) index += 1;
  return index;
}

/** Recent closes to load so the calendar window and the moving-average warmup are both covered. */
export function labHistoryDays(years: number, warmup: number): number {
  const span = Math.max(1, Math.trunc(years) || 1) * 365;
  return Math.ceil((span * 5) / 7) + Math.max(0, Math.trunc(warmup)) + 40;
}
