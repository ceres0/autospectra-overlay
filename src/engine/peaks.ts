import type { DataPoint } from '@/types';

export interface PeakOptions {
  /** Percentage of the selected signal's full Y span, from 0 to 100. */
  minProminencePct: number;
  /** Minimum distance between apices, in original X units. */
  minDistance: number;
  /** Inclusive X interval in the original, unshifted data. */
  range?: [number, number];
}

export interface Peak {
  /** Indices into the original data, even when analyzing a subrange. */
  left: number;
  right: number;
  apex: number;
  /** Height above the line connecting the two valleys. */
  height: number;
  /** Smaller of the two drops before encountering a higher point or the range boundary. */
  prominence: number;
}

export interface IntegratedPeak extends Peak {
  area: number;
  areaPct: number;
  /** Only present when the reviewer changed an automatic integration interval. */
  automatic?: Pick<IntegratedPeak, 'left' | 'right' | 'area'>;
}

type Candidate = Pick<Peak, 'apex' | 'prominence'>;

export function validateData(data: DataPoint[]) {
  let previous = -Infinity;
  for (const [x, y] of data) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('采样点必须是有限数值');
    if (x <= previous) throw new Error('采样点的 X 值必须严格递增');
    previous = x;
  }
}

// Keep inclusive thresholds inclusive after decimal arithmetic (e.g. 0.3 - 0.2).
function meetsMinimum(value: number, minimum: number) {
  return value >= minimum || minimum - value <= Number.EPSILON * 4 * minimum;
}

/**
 * A decreasing stack partitions the samples visited so far into blocks.
 * When a point reaches or exceeds a block's maximum, its stored minimum
 * can be reused. Each sample enters and leaves the stack at most once.
 */
function minimaUntilHigher(data: DataPoint[], start: number, end: number) {
  const step = start < end ? 1 : -1;
  const base = Math.min(start, end);
  const minima = new Float64Array(Math.abs(end - start) + 1);
  const stack: number[] = [];
  for (let i = start; i !== end + step; i += step) {
    const y = data[i][1];
    let low = y;
    while (stack.length && data[stack[stack.length - 1]][1] <= y) {
      low = Math.min(low, minima[stack.pop()! - base]);
    }
    minima[i - base] = low;
    stack.push(i);
  }
  return minima;
}

/** Prefer higher prominence, then earlier X. Retained windows overlap at most twice. */
function enforceDistance(data: DataPoint[], candidates: Candidate[], distance: number) {
  if (distance === 0) return candidates;
  const order = candidates.map((_, i) => i).sort((a, b) =>
    candidates[b].prominence - candidates[a].prominence || a - b,
  );
  const suppressed = new Uint8Array(candidates.length);
  for (const i of order) {
    if (suppressed[i]) continue;
    const x = data[candidates[i].apex][0];
    for (const direction of [-1, 1]) {
      for (let j = i + direction; j >= 0 && j < candidates.length; j += direction) {
        if (meetsMinimum(Math.abs(data[candidates[j].apex][0] - x), distance)) break;
        suppressed[j] = 1;
      }
    }
  }
  return candidates.filter((_, i) => !suppressed[i]);
}

/** Search up to the adjacent retained apex or boundary. Prefer the closest equal valley. */
function valley(data: DataPoint[], apex: number, limit: number) {
  const step = apex < limit ? 1 : -1;
  let lowest = apex;
  for (let i = apex + step; i !== limit + step; i += step) {
    if (data[i][1] < data[lowest][1]) lowest = i;
  }
  return lowest;
}

function correctedHeight(data: DataPoint[], left: number, right: number, i: number) {
  const [x0, y0] = data[left];
  const [x1, y1] = data[right];
  const [x, y] = data[i];
  const fraction = (x - x0) / (x1 - x0);
  return Math.max(0, (y - y0) - (y1 - y0) * fraction);
}

/** Detect positive peaks without modifying the input or resampling X. */
export function detectPeaks(data: DataPoint[], options: PeakOptions): Peak[] {
  const { minProminencePct, minDistance, range } = options;
  if (!Number.isFinite(minProminencePct) || minProminencePct < 0 || minProminencePct > 100) {
    throw new Error('最小突出度百分比必须在 0 到 100 之间');
  }
  if (!Number.isFinite(minDistance) || minDistance < 0) throw new Error('最小峰距必须是非负有限数值');
  if (range && (!Number.isFinite(range[0]) || !Number.isFinite(range[1]) || range[0] >= range[1])) {
    throw new Error('分析范围必须是递增的有限区间');
  }
  validateData(data);
  let first = 0;
  let last = data.length - 1;
  if (range) {
    while (first <= last && data[first][0] < range[0]) first++;
    while (last >= first && data[last][0] > range[1]) last--;
  }
  if (last - first < 2) throw new Error('分析范围内至少需要 3 个采样点');

  let low = Infinity;
  let high = -Infinity;
  for (let i = first; i <= last; i++) {
    low = Math.min(low, data[i][1]);
    high = Math.max(high, data[i][1]);
  }
  if (high === low) return [];
  if (!Number.isFinite(high - low) || !Number.isFinite(data[last][0] - data[first][0])) {
    throw new Error('采样数值跨度过大');
  }
  const threshold = (high - low) * (minProminencePct / 100);
  const leftMin = minimaUntilHigher(data, first, last);
  const rightMin = minimaUntilHigher(data, last, first);
  const candidates: Candidate[] = [];
  for (let i = first + 1; i < last; i++) {
    const y = data[i][1];
    if (y <= data[i - 1][1]) continue;
    const rise = i;
    while (i < last && data[i + 1][1] === y) i++;
    if (i === last || y <= data[i + 1][1]) continue;
    // A plateau counts as one peak. For an even length, choose the earlier middle sample.
    const apex = Math.floor((rise + i) / 2);
    const prominence = y - Math.max(leftMin[apex - first], rightMin[apex - first]);
    if (meetsMinimum(prominence, threshold)) candidates.push({ apex, prominence });
  }

  // Filter first so that a small ripple cannot truncate the area of a larger peak.
  const retained = enforceDistance(data, candidates, minDistance);
  return retained.map(({ apex, prominence }, i) => {
    const left = valley(data, apex, retained[i - 1]?.apex ?? first);
    const right = valley(data, apex, retained[i + 1]?.apex ?? last);
    const height = correctedHeight(data, left, right, apex);
    return { left, right, apex, height, prominence };
  });
}

/** Integrate the non-negative baseline-corrected samples on the original X grid. */
export function integratePeaks(data: DataPoint[], peaks: Peak[]): IntegratedPeak[] {
  if (!peaks.length) return [];
  validateData(data);
  let total = 0;
  let previousRight = 0;
  const areas = peaks.map(({ left, right, apex }) => {
    if (![left, apex, right].every(Number.isInteger) ||
        left < previousRight || right >= data.length || !(left < apex && apex < right)) {
      throw new Error('峰边界必须有效、有序且区间不得重叠');
    }
    previousRight = right;
    let area = 0;
    let previousHeight = 0;
    for (let i = left + 1; i <= right; i++) {
      const height = correctedHeight(data, left, right, i);
      area += (previousHeight / 2 + height / 2) * (data[i][0] - data[i - 1][0]);
      previousHeight = height;
    }
    total += area;
    if (!Number.isFinite(total)) throw new Error('积分面积超出数值范围');
    return area;
  });
  return peaks.map((peak, i) => ({
    ...peak,
    height: correctedHeight(data, peak.left, peak.right, peak.apex),
    area: areas[i],
    areaPct: total > 0 ? (areas[i] / total) * 100 : 0,
  }));
}
