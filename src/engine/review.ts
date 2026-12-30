import type { DataPoint } from '@/types/curve';
import type { CurveResult } from './analysis';
import { integratePeaks, type IntegratedPeak } from './peaks';

export function closestSample(data: DataPoint[], time: number): number {
  let low = 0;
  let high = data.length - 1;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (data[mid][0] < time) low = mid + 1;
    else high = mid;
  }
  if (low > 0 && time - data[low - 1][0] <= data[low][0] - time) return low - 1;
  return low;
}

/** Times are in raw coordinates. Null restores the automatic interval of just this peak. */
export function reviseBounds(
  data: DataPoint[],
  row: CurveResult,
  index: number,
  bounds: [number, number] | null,
  range?: [number, number],
): CurveResult {
  const peaks = row.peaks;
  if (!data.length || row.error || !peaks.every(p => 'area' in p) || !peaks[index]) {
    throw new Error('请先完成积分，再调整边界。');
  }
  const peak = peaks[index];
  const original = peak.automatic ?? { left: peak.left, right: peak.right, area: peak.area };
  const [from, to] = bounds ?? [data[original.left][0], data[original.right][0]];
  const min = Math.max(data[0][0], range?.[0] ?? -Infinity);
  const max = Math.min(data[data.length - 1][0], range?.[1] ?? Infinity);
  if (!Number.isFinite(from) || !Number.isFinite(to) || from < min || to > max) {
    throw new Error('请在本次分析范围内填写有效边界。');
  }
  const left = closestSample(data, from);
  const right = closestSample(data, to);
  if (left >= peak.apex || right <= peak.apex) throw new Error('两个采样点必须分居峰顶两侧。');
  if (data[left][0] < min || data[right][0] > max) throw new Error('最近的采样点超出本次分析范围。');

  // Reserve neighboring automatic windows so every edit can be reverted independently.
  const previous = peaks[index - 1];
  const next = peaks[index + 1];
  if ((previous && left < Math.max(previous.right, previous.automatic?.right ?? 0)) ||
      (next && right > Math.min(next.left, next.automatic?.left ?? Infinity))) {
    throw new Error('积分区间不能与相邻峰的当前或自动区间重叠。');
  }
  const revised: IntegratedPeak = { ...peak, left, right };
  if (left === original.left && right === original.right) delete revised.automatic;
  else revised.automatic = original;
  const integrated = integratePeaks(data, peaks.map((p, i) => i === index ? revised : p));
  if (integrated[index].height <= 0) throw new Error('基线不能高于或穿过峰顶。');
  return { ...row, peaks: integrated, totalArea: integrated.reduce((sum, p) => sum + p.area, 0) };
}
