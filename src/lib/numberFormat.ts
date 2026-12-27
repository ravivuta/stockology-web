const EXACT_2 = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const MAX_2 = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 2,
});

const WHOLE = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 0,
});

export function formatDecimal(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return EXACT_2.format(value);
}

export function formatNumberMax2(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return MAX_2.format(value);
}

function truncateToPrecision(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.trunc(value * factor) / factor;
}

export function formatCurrency(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return `$${formatDecimal(value)}`;
}

export function formatCurrencyTruncated(value: number | null | undefined, decimals = 2): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return `$${new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimals,
  }).format(truncateToPrecision(value, decimals))}`;
}

export function formatWholeCurrency(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "—";
  const whole = Math.trunc(value);
  return `${whole < 0 ? "−" : ""}$${WHOLE.format(Math.abs(whole))}`;
}

export function formatSignedCurrency(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return `${value >= 0 ? "+" : "−"}$${formatDecimal(Math.abs(value))}`;
}

export function formatPercent(value: number | null | undefined, signed = false): string {
  if (value == null || !Number.isFinite(value)) return "—";
  const sign = signed && value >= 0 ? "+" : "";
  return `${sign}${formatDecimal(value)}%`;
}

export function formatWholePercent(value: number | null | undefined, signed = false): string {
  if (value == null || !Number.isFinite(value)) return "—";
  const sign = signed && value >= 0 ? "+" : value < 0 ? "−" : "";
  const oneDecimal = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  return `${sign}${oneDecimal.format(Math.abs(value))}%`;
}

export function formatAbsPercent(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return `${formatDecimal(Math.abs(value))}%`;
}

export function formatCompactCurrency(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value) || value <= 0) return "—";
  if (value >= 1e12) return `$${formatDecimal(value / 1e12)}T`;
  if (value >= 1e9) return `$${formatDecimal(value / 1e9)}B`;
  if (value >= 1e6) return `$${formatDecimal(value / 1e6)}M`;
  if (value >= 1e3) return `$${formatDecimal(value / 1e3)}K`;
  return formatCurrency(value);
}

export function formatCompactNumber(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value) || value <= 0) return "—";
  if (value >= 1e12) return `${formatDecimal(value / 1e12)}T`;
  if (value >= 1e9) return `${formatDecimal(value / 1e9)}B`;
  if (value >= 1e6) return `${formatDecimal(value / 1e6)}M`;
  if (value >= 1e3) return `${formatDecimal(value / 1e3)}K`;
  return formatDecimal(value);
}
