/** The Stocks PM app icon's two zigzags, in the landing page's gold and lime. */
export function BrandMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="48 47 160 160" fill="none" strokeWidth="17" aria-hidden="true">
      <path d="M59 148 109 97l30 32 58-67" stroke="var(--chart-you)" />
      <path d="M59 193l50-51 30 32 58-67" stroke="var(--chart-market)" />
    </svg>
  );
}
