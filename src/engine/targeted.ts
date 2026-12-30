/** Numerical candidates for a single predeclared target. RT is in minutes;
 * reported areas are response x seconds. Never pass annotations to this module. */
import type { DataPoint } from '../types/curve.ts';
import { detectPeaks, validateData, type Peak } from './peaks.ts';

export const scales: readonly number[] = [0.8, 1.4, 2, 2.8, 3.6];
const primary = 2;

export function percentile(sorted: number[], p: number) {
  const at = (sorted.length - 1) * p;
  const i = Math.floor(at);
  return sorted[i] + (sorted[Math.ceil(at)] - sorted[i]) * (at - i);
}

export function gaussian(data: DataPoint[], sigma: number): DataPoint[] {
  const n = Math.round(4 * sigma);
  const weights = Array.from({ length: n * 2 + 1 }, (_, i) => Math.exp(-0.5 * ((i - n) / sigma) ** 2));
  const sum = weights.reduce((acc, x) => acc + x, 0);
  return data.map(([x], i) => {
    let y = 0;
    for (let k = -n; k <= n; k++) y += data[Math.min(data.length - 1, Math.max(0, i + k))][1] * weights[k + n];
    return [x, y / sum];
  });
}

interface Section {
  points: DataPoint[];
  peaks: Peak[];
}

export function halfWidth(points: DataPoint[], p: Peak) {
  const top = points[p.apex][1];
  const cutoff = top - p.prominence / 2;
  let lo = p.apex,
    hi = p.apex;
  while (lo > 0 && points[lo][1] > cutoff) lo--;
  while (hi < points.length - 1 && points[hi][1] > cutoff) hi++;
  const side = (j: number, dir: number) => {
    const d = points[j + dir][1] - points[j][1];
    const offset = d > 0 ? Math.max(0, Math.min(1, (cutoff - points[j][1]) / d)) : 0;
    return { position: j + dir * offset, rt: points[j][0] + (points[j + dir][0] - points[j][0]) * offset };
  };
  const l = side(lo, 1),
    r = side(hi, -1);
  return {
    width: r.position - l.position,
    minutes: r.rt - l.rt,
    left: p.apex - l.position,
    right: r.position - p.apex,
  };
}

export interface IntegrationWindow {
  left: number;
  right: number;
  start: number;
  end: number;
  leftY: number;
  rightY: number;
  area: number;
  scale: number;
  baseline: 'raw' | 'smoothed' | 'lower';
  touchesEdge: boolean;
}

/** Smooth only to place the edges and estimate the background. Integrate the
 * original signal on its own sampling grid, without filling missing scans. */
function integrate(
  raw: DataPoint[],
  p: Peak,
  scale: number,
  smooth: DataPoint[],
  baseline: IntegrationWindow['baseline'],
): IntegrationWindow {
  const { left, right } = p;
  const start = raw[left][0],
    end = raw[right][0];
  const floor = Math.min(raw[left][1], raw[right][1]);
  const level = (j: number) => (baseline === 'lower' ? floor : baseline === 'raw' ? raw[j][1] : smooth[j][1]);
  const leftY = level(left),
    rightY = level(right);
  let area = 0,
    prev = Math.max(0, raw[left][1] - leftY);
  for (let i = left + 1; i <= right; i++) {
    const bg = leftY + (rightY - leftY) * ((raw[i][0] - start) / (end - start));
    const now = Math.max(0, raw[i][1] - bg);
    area += (prev + now) * 30 * (raw[i][0] - raw[i - 1][0]);
    prev = now;
  }
  return {
    left,
    right,
    start,
    end,
    leftY,
    rightY,
    area,
    scale,
    baseline,
    touchesEdge: left === 0 || right === raw.length - 1,
  };
}

export interface Candidate {
  apex: number;
  rt: number;
  prominence: number;
  signalToNoise: number;
  width: number;
  contrast: number;
  anchor: number;
  features: number[];
  windows: IntegrationWindow[];
}

export function candidates(data: DataPoint[], center: number, searchRadius = 0.5): Candidate[] {
  validateData(data);
  if (
    !Number.isFinite(center) ||
    center < 0 ||
    data.length < 5 ||
    center < data[0][0] ||
    center > data[data.length - 1][0]
  ) {
    throw new Error('请提供位于采集范围内的预期峰顶时间，至少需要五个点。');
  }
  const sorted = data.map((p) => p[1]).sort((a, b) => a - b);
  const n = data.length;
  const span = sorted[n - 1] - sorted[0];
  if (!span) return [];
  if (!Number.isFinite(span)) throw new Error('采样数值跨度过大');
  const epsilon = span * 1e-9;
  const curvature = data
    .slice(1, -1)
    .map((a, i) => Math.abs(data[i][1] + data[i + 2][1] - 2 * a[1]))
    .sort((a, b) => a - b);
  const noise = Math.max(epsilon, percentile(curvature, 0.5));
  const low = percentile(sorted, 0.1),
    med = percentile(sorted, 0.5);
  const high = percentile(sorted, 0.9);
  const pos = (v: number) => Math.max(epsilon, v);
  const levels: Section[] = scales.map((sigma) => {
    const points = gaussian(data, sigma);
    return { points, peaks: detectPeaks(points, { minProminencePct: 0, minDistance: 0 }) };
  });
  const peaks = levels[primary].peaks;
  const score = (peak: Peak) => peak.prominence / (1 + ((data[peak.apex][0] - center) / 0.3) ** 2);
  const seeds = peaks
    .filter((p) => Math.abs(data[p.apex][0] - center) <= searchRadius && p.prominence > epsilon)
    .sort((a, b) => score(b) - score(a) || a.apex - b.apex)
    .slice(0, 6);
  const result: Candidate[] = [];
  for (const [rank, p] of seeds.entries()) {
    const { apex, prominence: prom, left, right } = p;
    const q = levels[primary].points;
    const rt = q[apex][0],
      top = q[apex][1];
    const near = halfWidth(q, p);
    const sn = prom / noise,
      contrast = prom / pos(top);
    const features = [
      Math.abs(rt - center),
      rt - center,
      Math.abs(rt - center) / pos(near.minutes),
      rank,
      score(p) / score(seeds[0]),
      score(p) / pos(score(seeds[rank ? 0 : 1] ?? p)),
      prom / span,
      p.height / prom,
      sn,
      contrast,
      (top - med) / span,
      (top - low) / noise,
      (top - med) / pos(high - low),
      (med - low) / noise,
      (high - low) / span,
      noise / span,
      near.width,
      near.minutes,
      near.left / pos(near.width),
      apex - left,
      right - apex,
      rt - q[left][0],
      q[right][0] - rt,
      (top - q[left][1]) / prom,
      (top - q[right][1]) / prom,
      data[apex][1] / pos(top),
      (top - (q[apex - 1][1] + q[apex + 1][1]) / 2) / prom,
      (rt - data[0][0]) / near.minutes,
      (data[n - 1][0] - rt) / near.minutes,
      peaks.length / n,
      (data[n - 1][0] - data[0][0]) / (n - 1),
    ];
    for (const j of [1, 2, 4, 8, 16]) {
      const l = (top - data[Math.max(0, apex - j)][1]) / prom;
      const r = (top - data[Math.min(n - 1, apex + j)][1]) / prom;
      features.push(l, r, Math.abs(l - r));
    }
    const windows: IntegrationWindow[] = [];
    for (const [k, level] of levels.entries()) {
      // A neighbouring, unrelated maximum is never substituted for the candidate.
      const alt = level.peaks
        .filter(
          (b) => Math.abs(b.apex - apex) <= Math.max(2, near.width / 3) && b.left < apex && b.right > apex,
        )
        .sort((a, b) => Math.abs(a.apex - apex) - Math.abs(b.apex - apex) || b.prominence - a.prominence)[0];
      const edge = alt ?? p;
      const modes: IntegrationWindow['baseline'][] = ['raw', 'smoothed', 'lower'];
      for (const mode of modes) {
        windows.push(integrate(data, edge, scales[k], level.points, mode));
      }
      features.push(
        (alt?.prominence ?? 0) / prom,
        (level.points[apex][1] - top) / prom,
        (apex - edge.left) / near.width,
        (edge.right - apex) / near.width,
      );
    }
    const areas = windows.map((w) => w.area);
    const middle = pos(
      percentile(
        [...areas].sort((a, b) => a - b),
        0.5,
      ),
    );
    features.push(...areas.map((a) => a / middle), middle / pos(60 * prom * near.minutes));
    if (!features.every(Number.isFinite) || areas.some((a) => !Number.isFinite(a)))
      throw new Error('候选峰参数超出范围。');
    result.push({
      apex,
      rt,
      prominence: prom,
      signalToNoise: sn,
      width: near.width,
      contrast,
      anchor: primary * 3 + 1,
      features,
      windows,
    });
  }
  return result;
}

/** The offline trainer emits only small numeric trees, never raw samples. */
export interface TreeModel {
  initial: number;
  features: number;
  trees: number[][][];
}

export interface TargetModel {
  version: number;
  threshold: number;
  peak: TreeModel;
  window: TreeModel;
  report?: { threshold: number; model: TreeModel };
}

export interface TargetPeak {
  rt: number;
  apex: number;
  index: number;
  integral: IntegrationWindow;
  strength: number;
  signalToNoise: number;
}

export type TargetWarning = 'uncertain' | 'competing' | 'sensitive' | 'boundary' | 'marginal';

export interface TargetDecision {
  peak: TargetPeak | null;
  candidates: number;
  reason: 'none' | 'weak' | 'accepted';
  score?: number;
  runnerUp?: number;
  /** Maximum relative deviation among all physical integration alternatives. */
  spread?: number;
  warnings?: TargetWarning[];
  quality?: { score: number; recommend: boolean };
}

export function estimate(model: TreeModel, features: number[]) {
  if (model.features !== features.length) throw new Error('峰特征与当前模型版本不匹配');
  let output = model.initial;
  for (const nodes of model.trees) {
    let i = 0;
    // Comparisons match the float32 input precision of the offline estimator.
    for (let count = 0; count < nodes.length; count++) {
      const node = nodes[i];
      if (node.length === 1) {
        output += node[0];
        break;
      }
      i = Math.fround(features[node[0]]) <= node[1] ? node[2] : node[3];
    }
  }
  return output;
}

export function windowFeatures(c: Candidate, index: number) {
  const w = c.windows[index],
    ref = c.windows[c.anchor];
  const area = Math.max(1e-15, ref.area);
  const span = ref.end - ref.start,
    p = c.prominence;
  return [
    ...c.features,
    Math.floor(index / 3),
    index % 3,
    w.area / area,
    (w.end - w.start) / span,
    (c.rt - w.start) / span,
    (w.end - c.rt) / span,
    (w.leftY - w.rightY) / p,
    (w.leftY - ref.leftY) / p,
    (w.rightY - ref.rightY) / p,
    ...c.windows.map((v) => Math.min(20, w.area / Math.max(v.area, area * 1e-9))),
  ];
}

function identified(c: Candidate, index: number): TargetPeak {
  return {
    rt: c.rt,
    apex: c.apex,
    index,
    integral: c.windows[index],
    strength: c.prominence,
    signalToNoise: c.signalToNoise,
  };
}

/** Fixed screening comparator; explicitly abstain when morphology is insufficient. */
export function screen(peaks: Candidate[]): TargetDecision {
  const c = peaks[0];
  if (!c) return { peak: null, reason: 'none', candidates: 0 };
  if (c.width < 5 || c.signalToNoise < 15 || c.contrast < 0.4) {
    return { peak: null, reason: 'weak', candidates: peaks.length };
  }
  return { peak: identified(c, 10), reason: 'accepted', candidates: peaks.length };
}

/** A model can choose an existing measured window but cannot supply an area. */
export function selectTarget(peaks: Candidate[], model: TargetModel): TargetDecision {
  if (model.version !== 1) throw new Error('不支持该靶向模型版本');
  if (!peaks.length) return { peak: null, reason: 'none', candidates: 0 };
  const ranked = peaks
    .map((c) => ({ c, score: 1 / (1 + Math.exp(-estimate(model.peak, c.features))) }))
    .sort((a, b) => b.score - a.score);
  const { c, score } = ranked[0];
  const base = { score, runnerUp: ranked[1]?.score, candidates: peaks.length };
  if (score < model.threshold) {
    return { ...base, peak: null, reason: 'weak', warnings: score >= 0.1 ? ['marginal'] : [] };
  }
  let best = -Infinity,
    index = c.anchor;
  for (const [k, w] of c.windows.entries()) {
    const value = estimate(model.window, windowFeatures(c, k));
    if (w.area > 0 && value > best) {
      index = k;
      best = value;
    }
  }
  if (!Number.isFinite(best)) return { ...base, peak: null, reason: 'weak' };
  const peak = identified(c, index);
  const spread = Math.max(...c.windows.map((w) => Math.abs(w.area / peak.integral.area - 1)));
  if (!Number.isFinite(spread)) throw new Error('积分区间差异超出范围。');
  const warnings: TargetWarning[] = [];
  if (score < 0.9) warnings.push('uncertain');
  if ((base.runnerUp ?? 0) >= 0.3) warnings.push('competing');
  if (spread > 0.1) warnings.push('sensitive');
  if (peak.integral.touchesEdge) warnings.push('boundary');
  // Quality annotations concern reportability. They must never change a measured
  // time, baseline or integral, even when the report recommendation is negative.
  const qualityScore = model.report ? 1 / (1 + Math.exp(-estimate(model.report.model, c.features))) : null;
  const quality =
    model.report && qualityScore !== null
      ? { score: qualityScore, recommend: qualityScore >= model.report.threshold }
      : undefined;
  return { ...base, peak, reason: 'accepted', spread, warnings, quality };
}
