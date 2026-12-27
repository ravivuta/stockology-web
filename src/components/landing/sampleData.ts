/** Sample numbers for the landing page. Seeded, so server and client render the same thing. */
function series(seed: number, end: number, n: number, vol: number): number[] {
  let x = seed;
  let v = 0;
  const walk = [0];
  for (let i = 1; i < n; i++) {
    x = (x * 16807) % 2147483647;
    v = v * 0.6 + (x / 2147483647 - 0.5) * vol;
    walk.push(walk[i - 1] + v);
  }
  const last = walk[n - 1];
  return walk.map((y, i) => y + ((end - last) * i) / (n - 1));
}

export const DAYS = 252;
export const SPY = series(2235, 11.6, DAYS, 1.05);
const lead = series(5021, 2.6, DAYS, 0.5);
export const YOU = SPY.map((v, i) => v + lead[i]);

export const MSFT = series(13272, -73.8, DAYS, 9.5).map((v) => 465 + v);
export const MSFT_RULES = { target: 560, average: 428, addUnder: 406.6, perTrade: 3200, minUpside: 25 };

export const SIM_RULES = series(31337, 24, DAYS, 1.5);
export const SIM_SPY = series(9917, 13, DAYS, 1.1);

const dateFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});
export const dateBetween = (from: number, to: number) => (i: number) =>
  dateFormat.format(from + ((to - from) * i) / (DAYS - 1));
export const day2026 = dateBetween(Date.UTC(2026, 0, 2), Date.UTC(2026, 11, 24));

export const percent = (n: number) => `${n < 0 ? "−" : "+"}${Math.abs(n).toFixed(1)}%`;
export const dollars = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
export const price = (n: number) => `$${n.toFixed(2)}`;

/** SVG path in a 1000 by 1000 box. `total` leaves room on the right for days not drawn yet. */
export function linePath(values: number[], lo: number, hi: number, total = values.length): string {
  return values
    .map(
      (v, i) =>
        `${i ? "L" : "M"}${((i / (total - 1)) * 1000).toFixed(1)} ${((1 - (v - lo) / (hi - lo)) * 1000).toFixed(1)}`
    )
    .join("");
}
