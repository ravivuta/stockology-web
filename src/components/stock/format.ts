import { formatCurrency, formatNumberMax2, formatPercent, formatSignedCurrency } from "@/lib/numberFormat";

const minus = (text: string) => text.replace("-", "−");

/** $1,234.56 with a real minus sign in front of the dollar sign. */
export const money = (n: number | null | undefined) => (n != null && n < 0 ? `−${formatCurrency(-n)}` : formatCurrency(n));
export const signedMoney = (n: number | null | undefined) => (n != null && Math.abs(n) < 0.005 ? "$0.00" : formatSignedCurrency(n));
export const signedPercent = (n: number | null | undefined) => minus(formatPercent(n, true));
export const percent = (n: number | null | undefined) => minus(formatPercent(n));
export const shares = (n: number) => `${formatNumberMax2(n)} ${Math.abs(n - 1) < 1e-9 ? "share" : "shares"}`;

/** "Dec 9, 2026". Plain dates stay on their day; timestamps use the New York market day. */
export function dayLabel(value: string | undefined, style: "full" | "month" | "day" = "full"): string {
  // The cloud stores a plain date as midnight UTC. Read it back as that same day.
  const text = value?.trim().replace(/T00:00:00(\.000)?Z$/, "");
  if (!text) return "Unknown";
  const plain = /^\d{4}-\d{1,2}-\d{1,2}$/.test(text);
  const ms = plain ? Date.UTC(...(text.split("-").map((n, i) => Number(n) - (i === 1 ? 1 : 0)) as [number, number, number])) : Date.parse(text);
  if (!Number.isFinite(ms)) return text;
  return new Date(ms).toLocaleDateString("en-US", {
    timeZone: plain ? "UTC" : "America/New_York",
    month: "short",
    ...(style === "month" ? {} : { day: "numeric" }),
    ...(style === "day" ? {} : { year: "numeric" }),
  });
}

/** The engine's note without the words the page already shows, dashes and shouting. */
export function plainComment(comment: string | undefined): string {
  const text = (comment ?? "")
    .replace(
      /^Position at 2× Stock Limit cap.*$/,
      "You have put in twice your limit for this stock, so it stops adding. It trims once your gain is larger than the amount over your limit."
    )
    .replace(
      /^Outside shortlist\/risk gates\. Unrealized gain is ([\d.]+%) vs leftover upside ([-\d.]+%), and cash is ([\d.]+%) of invested amount \(under (\d+%)\).*$/,
      "It is off your shortlist. It gained $1 with $2 left to its target, and your cash is $3 of what you have invested, under the $4 floor. Sell all of it."
    )
    .replace(
      /^Outside shortlist\/risk gates\. Unrealized gain is ([\d.]+%) vs leftover upside ([-\d.]+%) .*SELL to offload the entire position\.$/,
      "It is off your shortlist. It gained $1 with $2 left to its target. Sell all of it."
    )
    .replace(/^Position is above stock limit([.;])/, "Your holding is over its limit$1")
    .replace(/Waiting to REDUCE when triggers align: /, "It is waiting to trim because ")
    .replace(/ADD can still trigger on deeper pullbacks while (position remains )?below 2× stock limit\./, "It can still add if the price falls much lower, up to twice your limit.")
    .replace(/monitoring for REDUCE trigger now/, "it is watching for a time to trim")
    .replace(/ Next buy trigger: /, " It adds or buys under ")
    .replace(/^Price above target sell price /, "The price is above your target of ")
    .replace(/Outside shortlist\/risk gates\./, "It is off your shortlist.")
    .replace(/unrealized gain/gi, (m) => (m[0] === "U" ? "Gain" : "gain"))
    .replace(/leftover upside/g, "what is left to the target")
    .replace(/^(Add|Buy) \d+(\.\d+)? stocks\. /, "")
    .replace(/^WAIT (to ADD )?due to: /, "Waiting because ")
    .replace(/Current price is below next target buy price/, "The price is under the level where you add,")
    .replace(/Current price is below (\d+) day moving avg/, "The price is under its $1-day average,")
    .replace(/\s+[—–-]\s+/g, ", ")
    .replace(/\bSELL\b/g, "sell")
    .replace(/\bREDUCE\b/g, "trim")
    .replace(/\bADD\b/g, "add")
    .replace(/\bBUY\b/g, "buy")
    .replace(/some stocks\b/g, "some shares")
    .trim();
  const capital = text.replace(/(^|[.!?] )([a-z])/g, (m) => m.toUpperCase());
  return /[.!?…]$/.test(capital) || !capital ? capital : `${capital}.`;
}

/** Which analyst number is in use, in plain words. */
export const targetSource = (label: string) => (label === "Legacy Analyst Target" ? "Analyst target" : label.charAt(0) + label.slice(1).toLowerCase());
