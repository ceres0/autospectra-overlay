/** Optional reportability check on an already measured peak. Minutes, raw unsmoothed samples.
 * The two flanks exclude the candidate core. Missing noise evidence stays unknown, not zero.
 * This module cannot tune a window, move an apex or replace a measured area. */
import type { DataPoint } from '../types/curve.ts';
import { percentile, type TargetDecision, type TargetPeak } from './targeted.ts';

export type NoiseReason =
  | 'repeated-background'
  | 'displaced-impulse'
  | 'under-sampled'
  | 'weak-contrast'
  | 'displaced'
  | 'no-baseline'
  | 'centered'
  | 'supported';

export interface NoiseEvidence {
  offsetMinutes: number;
  offsetScans: number;
  intervalMinutes: number;
  support: number;
  effectiveScans: number;
  floorFraction: number;
  zeroCurvature: boolean;
  flankChanges: number;
  localContrast: number | null;
  backgroundBursts: number;
  centerFraction: number | null;
  quality: number | null;
}

export type NoiseCheck =
  | { decision: 'absent' }
  | {
      decision: 'retain' | 'review' | 'suppress';
      reason: NoiseReason;
      evidence: NoiseEvidence;
    };

function median(values: number[]) {
  return percentile(
    values.sort((a, b) => a - b),
    0.5,
  );
}

function curvature(y: number[]) {
  return y.slice(1, -1).map((v, i) => Math.abs(y[i] + y[i + 2] - 2 * v));
}

function bursts(y: number[], cut: number) {
  return y.reduce((n, v, i) => n + Number(v > cut && (!i || y[i - 1] <= cut)), 0);
}

export function noiseEvidence(
  points: DataPoint[],
  center: number,
  apex: number,
  quality: number | null,
): NoiseEvidence {
  const y = points.map((p) => p[1]);
  const dt = median(points.slice(1).map((p, i) => p[0] - points[i][0]));
  const offsetMinutes = Math.abs(points[apex][0] - center);
  const left = y.slice(Math.max(0, apex - 65), Math.max(0, apex - 6));
  const right = y.slice(apex + 7, apex + 66);
  const flanks = [...left, ...right];
  const level = flanks.length ? median(flanks) : median(y.slice());
  // Do not bridge an excised core with a spurious second difference.
  const changes = [...curvature(left), ...curvature(right)].filter((v) => v > 0);
  const local = y.slice(Math.max(0, apex - 2), apex + 3);
  const top = Math.max(...local);
  const height = top - level;
  const start = Math.max(0, apex - 2) + local.indexOf(top);
  const cut = level + Math.max(0, height) * 0.2;
  let lo = start,
    hi = start;
  while (lo > 0 && y[lo - 1] > cut) lo--;
  while (hi + 1 < y.length && y[hi + 1] > cut) hi++;
  const core = y.slice(Math.max(0, apex - 4), apex + 5).map((v) => Math.max(0, v - level));
  const sum = core.reduce((n, v) => n + v, 0);
  const effectiveScans = sum > 0 ? 1 / core.reduce((n, v) => n + (v / sum) ** 2, 0) : 0;
  const floor = y.reduce((v, w) => Math.min(v, w));
  const underlying = curvature(y);
  const centerSamples = points.filter(([t]) => Math.abs(t - center) <= Math.max(0.05, 1.5 * dt));
  const central = centerSamples.reduce((v, p) => Math.max(v, p[1] - level), 0);
  const contrast = changes.length >= 10 && height > 0 ? height / median(changes) : null;
  const fraction = centerSamples.length && height > 0 ? central / height : null;
  return {
    offsetMinutes,
    offsetScans: offsetMinutes / dt,
    intervalMinutes: dt,
    support: height > 0 ? hi - lo + 1 : 0,
    effectiveScans,
    floorFraction: y.filter((v) => v === floor).length / y.length,
    zeroCurvature: underlying.filter((v) => v === 0).length > underlying.length / 2,
    flankChanges: changes.length,
    localContrast: contrast !== null && Number.isFinite(contrast) ? contrast : null,
    backgroundBursts: height > 0 ? bursts(left, cut) + bursts(right, cut) : 0,
    centerFraction: fraction !== null && Number.isFinite(fraction) ? fraction : null,
    quality,
  };
}

export function classifyNoise(e: NoiseEvidence): Exclude<NoiseCheck, { decision: 'absent' }> {
  const check = (decision: 'retain' | 'review' | 'suppress', reason: NoiseReason) => ({
    decision,
    reason,
    evidence: e,
  });
  const { localContrast: contrast, centerFraction: central, quality: q } = e;
  // A score for a different apex, an unobserved center or an unresolved background
  // cannot justify removing the original signal.
  if (contrast !== null && central !== null && q !== null) {
    if (
      !e.zeroCurvature &&
      e.offsetScans >= 1.5 &&
      e.effectiveScans <= 4.5 &&
      q < 0.2 &&
      contrast <= 8 &&
      e.backgroundBursts >= 2 &&
      central < 0.9
    )
      return check('suppress', 'repeated-background');
    if (
      e.offsetScans >= 3 &&
      e.support <= 3 &&
      e.effectiveScans <= 4 &&
      q < 0.5 &&
      central < 0.25 &&
      e.floorFraction > 0.25 &&
      e.floorFraction < 0.9
    )
      return check('suppress', 'displaced-impulse');
  }
  if (e.support < 3 || e.effectiveScans < 2) return check('review', 'under-sampled');
  if (contrast !== null && contrast <= 6 && e.backgroundBursts >= 2) return check('review', 'weak-contrast');
  if (e.offsetMinutes > 0.1 && e.offsetScans >= 3 && central !== null && central < 0.25)
    return check('review', 'displaced');
  if (contrast === null && e.support < 5) {
    // An unresolved noise floor by itself does not outweigh a continuous, centered signal.
    if (
      e.offsetMinutes <= 0.1 &&
      e.offsetScans <= 2 &&
      central !== null &&
      central >= 0.8 &&
      q !== null &&
      q >= 0.8 &&
      e.backgroundBursts <= 1
    )
      return check('retain', 'centered');
    return check('review', 'no-baseline');
  }
  return check('retain', 'supported');
}

export function checkNoise(
  points: DataPoint[],
  center: number,
  standard: TargetDecision,
  candidate: Pick<TargetPeak, 'apex'> | null = standard.peak,
): NoiseCheck {
  if (!candidate) return { decision: 'absent' };
  const quality = candidate.apex === standard.peak?.apex ? (standard.quality?.score ?? null) : null;
  return classifyNoise(noiseEvidence(points, center, candidate.apex, quality));
}
