/** Padded [min, max] so series use vertical space (avoids a misleading 0 baseline for large values). */
export function paddedValueDomain(values: number[], padRatio = 0.1): [number, number] {
  if (values.length === 0) return [0, 1];
  let minV = Infinity;
  let maxV = -Infinity;
  for (const v of values) {
    if (!Number.isFinite(v)) continue;
    minV = Math.min(minV, v);
    maxV = Math.max(maxV, v);
  }
  if (!Number.isFinite(minV) || !Number.isFinite(maxV)) return [0, 1];
  const center = (minV + maxV) / 2;
  const minSpan = Math.max(Math.abs(center) * 0.02, 0.1);
  const span = Math.max(maxV - minV, minSpan);
  const basePad = Math.max(span * padRatio, Math.abs(center) * 0.01, 0.05);
  return [center - span / 2 - basePad, center + span / 2 + basePad];
}
