import type { AlignmentAlgorithm, AlignmentResult, DataPoint } from '@/types';

function noMatch(): AlignmentResult {
  return { xOffset: 0, correlationScore: 0 };
}

/** Keep samples on their original time axis. A gap caused by an invalid
 * observation would otherwise become a fabricated signal during resampling. */
function extractROI(data: DataPoint[], start: number, end: number) {
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) return null;
  const points: DataPoint[] = [];
  let maxX = 0;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const point of data) {
    const [x, y] = point;
    if (!Number.isFinite(x)) return null;
    if (x < start || x > end) continue;
    if (!Number.isFinite(y) || (points.length && x <= points[points.length - 1][0])) return null;
    points.push(point);
    minY = Math.min(minY, y);
    if (y > maxY) {
      maxY = y;
      maxX = x;
    }
  }
  if (points.length < 2 || minY === maxY) return null;
  const origin = points[0][0];
  const span = points[points.length - 1][0] - origin;
  const step = span / (points.length - 1);
  if (!Number.isFinite(step) || step <= 0) return null;
  return { points, origin, span, step, minY, maxY, maxX };
}

/**
 * ROI Max Peak Alignment:
 * Finds the maximum peak in the ROI window for both reference and target curves,
 * and returns the X-offset that aligns the target's peak to the reference's peak.
 */
export const roiMaxPeakAlignment: AlignmentAlgorithm = {
  name: 'ROI 最大峰对齐',
  align(refData, targetData, roiStart, roiEnd) {
    const ref = extractROI(refData, roiStart, roiEnd);
    const target = extractROI(targetData, roiStart, roiEnd);
    if (!ref || !target) return noMatch();

    const xOffset = ref.maxX - target.maxX;
    return Number.isFinite(xOffset) ? { xOffset, correlationScore: 1 } : noMatch();
  },
};

/**
 * Search in steps of the coarser sampling interval. Pearson correlation is
 * calculated on each overlap so changes of baseline and gain cancel out.
 */
export function crossCorrelate(
  refData: DataPoint[],
  targetData: DataPoint[],
  roiStart: number,
  roiEnd: number,
  searchRange: number = 120,
): AlignmentResult {
  const refROI = extractROI(refData, roiStart, roiEnd);
  const targetROI = extractROI(targetData, roiStart, roiEnd);
  if (!refROI || !targetROI || !Number.isFinite(searchRange) || searchRange < 0) return noMatch();

  const step = Math.max(refROI.step, targetROI.step);
  const ref = resample(refROI, step);
  const target = resample(targetROI, step);
  // Two samples alone always give |r| = 1, even on unrelated tails.
  const minOverlap = Math.max(3, Math.ceil(Math.max(ref.length, target.length) / 2));
  if (Math.min(ref.length, target.length) < minOverlap) return noMatch();
  const originDelta = refROI.origin - targetROI.origin;
  const minLag = Math.max(minOverlap - ref.length, Math.ceil(originDelta / step - searchRange));
  const maxLag = Math.min(target.length - minOverlap, Math.floor(originDelta / step + searchRange));
  let best = noMatch();
  for (let lag = minLag; lag <= maxLag; lag++) {
    // ref[i] matches target[i + lag]. Return the correction applied to target.
    const xOffset = originDelta - lag * step;
    const score = correlationScore(ref, target, lag);
    if (!Number.isFinite(xOffset) || !Number.isFinite(score) || score <= 0) continue;
    const tied = Math.abs(score - best.correlationScore) <= 1e-12;
    if (!best.correlationScore || (tied ? Math.abs(xOffset) < Math.abs(best.xOffset) : score > best.correlationScore)) {
      best = { xOffset, correlationScore: score };
    }
  }
  return best;
}

function resample(roi: NonNullable<ReturnType<typeof extractROI>>, step: number) {
  const { points, origin, span, minY, maxY } = roi;
  // Bound the signal before interpolation and squaring to avoid overflow.
  const range = maxY - minY;
  const scale = (y: number) => Number.isFinite(range)
    ? (y - minY) / range
    : y / Math.max(Math.abs(minY), Math.abs(maxY));
  const values = new Float64Array(Math.min(points.length, 1 + Math.floor(span / step + 1e-9)));
  let right = 1;
  for (let i = 0; i < values.length; i++) {
    const x = Math.min(span, i * step);
    while (right < points.length - 1 && points[right][0] - origin < x) right++;
    const [x0, y0] = points[right - 1];
    const [x1, y1] = points[right];
    const t = (x - (x0 - origin)) / (x1 - x0);
    values[i] = scale(y0) + t * (scale(y1) - scale(y0));
  }
  return values;
}

function correlationScore(
  ref: Float64Array,
  target: Float64Array,
  lag: number,
): number {
  const start = Math.max(0, -lag);
  const end = Math.min(ref.length, target.length - lag);
  let refSum = 0;
  let targetSum = 0;
  for (let i = start; i < end; i++) {
    refSum += ref[i] - ref[start];
    targetSum += target[i + lag] - target[start + lag];
  }
  const refMean = ref[start] + refSum / (end - start);
  const targetMean = target[start + lag] + targetSum / (end - start);
  let covariance = 0;
  let refVariance = 0;
  let targetVariance = 0;
  for (let i = start; i < end; i++) {
    const a = ref[i] - refMean;
    const b = target[i + lag] - targetMean;
    covariance += a * b;
    refVariance += a * a;
    targetVariance += b * b;
  }
  if (!refVariance || !targetVariance) return 0;
  return Math.min(1, covariance / (Math.sqrt(refVariance) * Math.sqrt(targetVariance)));
}
