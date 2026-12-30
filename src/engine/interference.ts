/** Signal-only comparison against an already completed, immutable standard measurement.
 * RT is in minutes. A proposed integral is computed on original observations in seconds.
 * No model is called and no review approval is implied by this proposal. */
import type { DataPoint } from '../types/curve.ts';
import { detectPeaks, type Peak } from './peaks.ts';
import {
  gaussian,
  halfWidth,
  percentile,
  type IntegrationWindow,
  type TargetDecision,
  type TargetPeak,
} from './targeted.ts';

export type EdgeKind = 'valley' | 'shoulder' | 'tail';
export interface ProposedPeak extends Omit<TargetPeak, 'index' | 'integral'> {
  integral: Omit<IntegrationWindow, 'baseline'> & { baseline: 'lower' | 'localFloor' };
}

export interface AdjustmentEvidence {
  deviation: number;
  widthScans: number;
  localContrast: number;
  leftEdge: EdgeKind;
  rightEdge: EdgeKind;
}

export type InterferenceResult =
  | { action: 'unchanged' | 'no-signal' }
  | {
      action: 'replace' | 'recover' | 'split';
      peak: ProposedPeak;
      evidence: AdjustmentEvidence;
      reviewRequired: true;
    };

interface Level {
  points: DataPoint[];
  peaks: Peak[];
}

/** Constant local baseline with vertical drops. The floor cannot exceed either endpoint. */
export function vertical(
  data: DataPoint[],
  left: number,
  apex: number,
  right: number,
  floor: number,
  scale: number,
  baseline: ProposedPeak['integral']['baseline'],
): ProposedPeak['integral'] | undefined {
  if (!(0 <= left && left < apex && apex < right && right < data.length)) return;
  const level = Math.min(floor, data[left][1], data[right][1]);
  if (!(data[apex][1] > level)) return;
  let previous = Math.max(0, data[left][1] - level),
    area = 0;
  for (let i = left + 1; i <= right; i++) {
    const h = Math.max(0, data[i][1] - level);
    area += (previous + h) * 30 * (data[i][0] - data[i - 1][0]);
    previous = h;
  }
  if (!Number.isFinite(area) || area <= 0) return;
  return {
    left,
    right,
    start: data[left][0],
    end: data[right][0],
    area,
    leftY: level,
    rightY: level,
    scale,
    baseline,
    touchesEdge: left === 0 || right === data.length - 1,
  };
}

function level(data: DataPoint[], sigma: number): Level {
  const points = gaussian(data, sigma);
  return { points, peaks: detectPeaks(points, { minProminencePct: 0, minDistance: 0 }) };
}

function localProfile({ points }: Level, p: Peak, noise: number) {
  const j = p.apex,
    top = points[j][1];
  const { width, minutes } = halfWidth(points, p);
  const radius = Math.max(4, Math.round(width * 1.35));
  let lo = top,
    hi = top,
    neighbour = top;
  for (let i = Math.max(0, j - radius * 2); i <= Math.min(points.length - 1, j + radius * 2); i++) {
    const v = points[i][1];
    if (i >= j - radius && i < j) lo = Math.min(lo, v);
    if (i <= j + radius && i > j) hi = Math.min(hi, v);
    neighbour = Math.max(neighbour, v);
  }
  const prominence = Math.min(p.prominence, top - Math.max(lo, hi));
  return {
    width,
    minutes,
    sn: prominence / noise,
    contrast: prominence / Math.max(top, noise),
    neighbour: (neighbour - top) / Math.max(prominence, noise),
    prominence,
  };
}

/** A weak maximum can disappear at the standard two-scan smoothing scale.
 * Require persistence across two finer scales AND a narrow independent RT prior. */
function nearTarget(
  data: DataPoint[],
  center: number,
  noise: number,
  replace: boolean,
  maximum: number,
): InterferenceResult | undefined {
  const fine = level(data, 0.65);
  const middle = level(data, 1.25);
  const step = percentile(
    data
      .slice(1)
      .map(([x], i) => x - data[i][0])
      .sort((a, b) => a - b),
    0.5,
  );
  const tolerance = Math.min(0.02, 1.25 * step);
  const support = new Map(middle.peaks.map((p) => [p.apex, p]));
  let priority = 0,
    choice: InterferenceResult | undefined;
  for (const p of fine.peaks) {
    const j = p.apex,
      rt = data[j][0],
      error = Math.abs(rt - center);
    if (error > tolerance || maximum >= 100 * data[j][1]) continue;
    const alt = support.get(j) ?? support.get(j - 1) ?? support.get(j + 1);
    if (!alt) continue;
    const narrow = localProfile(fine, p, noise),
      wider = localProfile(middle, alt, noise);
    if (error > 0.35 * narrow.minutes) continue;
    if (replace) {
      if (
        narrow.width < 3.5 ||
        wider.width < 2.8 ||
        narrow.sn < 8 ||
        wider.sn < 4.5 ||
        narrow.contrast < 0.16 ||
        narrow.neighbour < 1
      )
        continue;
    } else if (narrow.width < 4.5 || wider.width < 4 || wider.sn < 20 || narrow.contrast < 0.45) continue;
    const score = narrow.sn / (1 + (error / tolerance) ** 2);
    if (score <= priority) continue;
    const integral = vertical(
      data,
      p.left,
      j,
      p.right,
      Math.min(data[p.left][1], data[p.right][1]),
      0.65,
      'lower',
    );
    if (!integral || integral.touchesEdge) continue;
    priority = score;
    choice = {
      action: replace ? 'replace' : 'recover',
      reviewRequired: true,
      peak: { apex: j, rt, strength: narrow.prominence, signalToNoise: narrow.sn, integral },
      evidence: {
        deviation: error,
        widthScans: narrow.width,
        localContrast: narrow.contrast,
        leftEdge: 'valley',
        rightEdge: 'valley',
      },
    };
  }
  return choice;
}
/** Characterize an outward-facing flank in units of the local full width. */
function halfSpan(y: number[]) {
  for (let j = 1; j < y.length - 1; j++) {
    if (y[j] <= 0.5) return j - 1 + (y[j - 1] - 0.5) / Math.max(1e-12, y[j - 1] - y[j]);
    if (y[j + 1] >= y[j]) return j;
  }
  return y.length - 1;
}

function flank(y: number[], width: number) {
  const cap = Math.min(y.length - 1, Math.ceil(width * 2.35));
  let valley = 1;
  while (valley < cap && y[valley + 1] <= y[valley]) valley++;
  const drop = (j: number) => y[j] - y[j + 1];
  let steep = 0;
  for (let j = 1; j < Math.min(valley, Math.max(2, Math.ceil(width * 0.87))); j++) {
    if (drop(j) > drop(steep)) steep = j;
  }
  const slope = Math.max(1e-9, drop(steep));
  let shoulder = steep + 1;
  while (shoulder < cap && drop(shoulder) >= 0.12 * slope) shoulder++;
  let rise = 0;
  for (let j = valley; j < Math.min(y.length, valley + Math.max(4, Math.round(width * 1.5))); j++) {
    rise = Math.max(rise, y[j] - y[valley]);
  }
  let edge: EdgeKind = 'tail',
    distance = Math.round(Math.min(valley, width * 1.75));
  if (valley < width * 1.55 && y[valley] > 0.035 && rise > 0.025) {
    edge = 'valley';
    distance = valley;
  } else if (shoulder < 1.4 * width && y[shoulder] > 0.085) {
    edge = 'shoulder';
    distance = Math.min(valley, shoulder + Math.round(width / 8));
  }
  return { edge, distance, rise, low: y[valley], flattened: y[shoulder] };
}

/** A wide window alone is not evidence of two peaks. Require a neighbour,
 * elevated sides and a reliable quiet region before drawing vertical boundaries. */
function split(
  data: DataPoint[],
  center: number,
  original: TargetPeak,
  floor: number,
  noise: number,
): InterferenceResult | undefined {
  const smooth = gaussian(data, 0.85);
  const n = data.length;
  const prior = original.integral;
  const rough = gaussian(data, 2);
  const referenceWidth = halfWidth(rough, {
    apex: original.apex,
    prominence: original.strength,
    left: prior.left,
    right: prior.right,
    height: original.strength,
  }).width;
  const radius = Math.max(1, Math.min(4, Math.floor(referenceWidth * 0.3)));
  let i = Math.max(0, original.apex - radius);
  for (let j = i + 1; j <= Math.min(n - 1, original.apex + radius); j++) if (smooth[j][1] > smooth[i][1]) i = j;
  const amp = smooth[i][1] - floor;
  if (amp < 50 * noise || i < 4 || n - 1 - i < 4) return;
  let occupied = 0;
  for (const [, v] of data) if (v > floor + 0.05 * amp) occupied++;
  if (occupied >= n * 0.2) return;
  const z = smooth.map((p) => (p[1] - floor) / amp);
  const left = z.slice(0, i + 1).reverse(),
    right = z.slice(i);
  const half = (v: number[]) => Math.min(halfSpan(v), 1.25 * referenceWidth);
  const width = half(left) + half(right);
  const step = (data[n - 1][0] - data[0][0]) / (n - 1);
  const error = Math.abs(original.rt - center);
  if (width < 4 || prior.right - prior.left <= 3 * width || error > 0.5 * width * step) return;
  const a = flank(left, width),
    b = flank(right, width);
  if (
    Math.min(a.low, b.low) < 0.015 ||
    Math.max(a.low, b.low) >= 0.6 ||
    Math.max(a.rise, b.rise) <= 0.025 ||
    Math.min(a.flattened, b.flattened) <= 0.05 ||
    (a.edge === 'tail' && b.edge === 'tail')
  )
    return;
  const lo = i - a.distance,
    hi = i + b.distance;
  if (lo >= original.apex || hi <= original.apex || hi - lo >= prior.right - prior.left) return;
  const integral = vertical(data, lo, original.apex, hi, floor, 0.85, 'localFloor');
  if (!integral || integral.touchesEdge || integral.area >= prior.area) return;
  return {
    action: 'split',
    reviewRequired: true,
    peak: {
      rt: original.rt,
      apex: original.apex,
      strength: original.strength,
      signalToNoise: original.signalToNoise,
      integral,
    },
    evidence: {
      deviation: error,
      widthScans: width,
      localContrast: amp / Math.max(smooth[i][1], noise),
      leftEdge: a.edge,
      rightEdge: b.edge,
    },
  };
}

/** Called only on the same validated, unshifted minute trace as the standard measurement. */
export function assessInterference(
  data: DataPoint[],
  center: number,
  standard: TargetDecision,
): InterferenceResult {
  const peak = standard.peak;
  const unchanged: InterferenceResult = peak ? { action: 'unchanged' } : { action: 'no-signal' };
  const search = !peak || Math.abs(peak.rt - center) >= 0.12;
  if (!search && (standard.spread ?? 0) < 0.1) return unchanged;
  const y = data.map((p) => p[1]).sort((a, b) => a - b);
  const n = y.length;
  if (n < 5 || y[n - 1] === y[0]) return unchanged;
  const curvature = data
    .slice(1, -1)
    .map((a, i) => Math.abs(data[i][1] + data[i + 2][1] - 2 * a[1]))
    .sort((a, b) => a - b);
  const noise = Math.max((y[n - 1] - y[0]) * 1e-9, percentile(curvature, 0.5));
  const proposal = search
    ? nearTarget(data, center, noise, !!peak, y[n - 1])
    : split(data, center, peak, percentile(y, 0.22), noise);
  return proposal ?? unchanged;
}
