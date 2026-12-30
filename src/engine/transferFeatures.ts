/** Wider, shape-aware search on a single trace. No sample or method identity is used. */
import { candidates, type Candidate } from './targeted.ts';
import type { DataPoint } from '../types/curve.ts';

export function searchExtent(data: DataPoint[]) {
  return Math.max(0.5, Math.min(1.75, (data[data.length - 1][0] - data[0][0]) * 0.35));
}

export function expandedOptions(data: DataPoint[], center: number, normal: Candidate[]) {
  const extent = searchExtent(data);
  if (extent <= 0.5) return normal;
  const unique = new Map<number, Candidate>();
  for (const c of candidates(data, center, extent)) unique.set(c.apex, c);
  for (const c of normal) if (!unique.has(c.apex)) unique.set(c.apex, c);
  return [...unique.values()];
}

export function shapeFeatures(data: DataPoint[], center: number, options: Candidate[]) {
  let magnitude = 0,
    low = Infinity,
    high = -Infinity,
    empty = 0;
  const n = data.length;
  for (const [, v] of data) {
    low = Math.min(low, v);
    high = Math.max(high, v);
    magnitude += Math.abs(v);
    if (!v) empty++;
  }
  const span = high - low;
  const duration = data[n - 1][0] - data[0][0];
  const epsilon = span * 1e-12;
  return options.map((c) => {
    const p = c.apex;
    const f = c.features;
    const top = data[p][1];
    const width = Math.max(c.width, 1);
    const edge = Math.ceil(2 * width);
    const height = Math.max(epsilon, top - low);
    const lo = Math.max(p - edge, 0),
      hi = Math.min(p + edge, n - 1);
    let local = 0,
      roughness = 0,
      variations = 0,
      near = 0;
    for (let j = lo; j <= hi; j++) {
      const v = data[j][1];
      local += Math.abs(v);
      if (v > low + height * 0.15) near++;
      if (j > lo) variations += Math.abs(v - data[j - 1][1]);
      if (j > lo && j < hi) roughness += Math.abs(v * 2 - data[j - 1][1] - data[j + 1][1]);
    }
    const others = options.filter((q) => q !== c);
    const nearest = Math.min(duration, ...others.map((q) => Math.abs(q.rt - c.rt)));
    const rival = Math.max(epsilon, ...others.map((q) => q.prominence));
    const distance = Math.abs(c.rt - center);
    const share = local / Math.max(epsilon, magnitude);
    const coverage = near / width;
    const dominance = c.prominence / rival;
    const shape = roughness / height;
    return [
      ...f.slice(0, 31),
      ...f.slice(46, 66),
      f[81],
      n,
      duration,
      empty / n,
      share,
      coverage,
      shape,
      variations / height,
      local / (height * width),
      width / n,
      nearest,
      nearest / Math.max(f[17], 1e-8),
      dominance,
      distance / duration,
      distance / Math.max(0.01, f[17]),
      Math.log1p(c.signalToNoise),
      c.prominence / Math.max(epsilon, top),
      height / span,
      ...[0.25, 0.5, 1, 1.5].flatMap((fraction) => {
        const k = Math.max(1, Math.round(width * fraction));
        const l = (top - data[Math.max(0, p - k)][1]) / height;
        const r = (top - data[Math.min(n - 1, p + k)][1]) / height;
        return [l, r, Math.min(l, r), Math.abs(l - r)];
      }),
    ];
  });
}
