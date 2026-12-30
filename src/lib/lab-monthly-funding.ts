/**
 * Monthly Lab cash. A full run splits the starting amount into chosen years × 12 shares.
 * If the replay covers fewer calendar months, it splits into one share per covered month.
 * The first share is released on the first replay day, then on the first trading day of each later month.
 * Releases stop once every share has been paid, even if the replay continues into later months.
 */
export type LabFunding = { monthly: boolean; years: number };

export function monthlyReleaseCount(dates: string[], years: number): number {
  const months = new Set(dates.map((date) => date.slice(0, 7))).size;
  const planned = Math.max(1, Math.trunc(years) || 1) * 12;
  return Math.max(1, Math.min(planned, months || 1));
}

export function monthlyReleasesByDate(dates: string[], capital: number, years: number): Map<string, number> {
  const unique = [...new Set(dates.map((date) => date.slice(0, 10)))].sort();
  const count = monthlyReleaseCount(unique, years);
  const slice = capital / count;
  const releases = new Map<string, number>();
  let paid = 0;
  let released = 0;
  let lastMonth = "";
  for (const date of unique) {
    if (released >= count) break;
    const month = date.slice(0, 7);
    if (released > 0 && month === lastMonth) continue;
    const amount = released === count - 1 ? capital - paid : slice;
    releases.set(date, amount);
    paid += amount;
    released += 1;
    lastMonth = month;
  }
  return releases;
}
