import { integratePeaks, validateData } from './peaks';
import { closestSample } from './review';
import type { DataPoint } from '../types/curve';
import type { AxisUnit } from './targetBatch';
import type { ComparisonPeak } from './transfer';

export interface TargetReviewRequest {
  points: DataPoint[];
  unit: AxisUnit;
  peak: ComparisonPeak;
  curve: number;
  source: 'measurement' | 'rule' | 'interference';
  requestedMinutes: [number, number];
}

export interface TargetRevision {
  curve: number;
  source: TargetReviewRequest['source'];
  apex: number;
  rt: number;
  requestedMinutes: [number, number];
  originalArea: number;
  difference: number;
  relativeChangePct: number;
  integral: {
    left: number;
    right: number;
    start: number;
    end: number;
    leftY: number;
    rightY: number;
    area: number;
    baseline: 'raw';
  };
}

export type RevisionReply = { preview: TargetRevision } | { error: string };

/** Recompute from raw samples, separately from the fixed automatic report. */
export function previewRevision(request: TargetReviewRequest): TargetRevision {
  const { curve, points, unit, peak, source, requestedMinutes } = request;
  const [start, end] = requestedMinutes;
  const x = (index: number) => points[index]?.[0] / (unit === 'min' ? 1 : 60);
  if (unit !== 's' && unit !== 'min') throw new Error('缺少时间单位。');
  validateData(points);
  const { apex, integral } = peak;
  if (
    !points[apex] ||
    x(apex) !== peak.rt ||
    x(integral.left) !== integral.start ||
    x(integral.right) !== integral.end
  ) {
    throw new Error('曲线与原结果不匹配，请重新分析。');
  }
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < x(0) ||
    end > x(points.length - 1) ||
    start >= end
  ) {
    throw new Error('请按从小到大填写采集范围内的时间。');
  }
  const minutes: DataPoint[] = unit === 'min' ? points : points.map(([t, y]) => [t / 60, y]);
  const left = closestSample(minutes, start),
    right = closestSample(minutes, end);
  if (left >= apex || right <= apex) throw new Error('吸附到采样点后，两条边界须分居峰顶两侧。');
  const [result] = integratePeaks(minutes, [{ left, right, apex, prominence: peak.strength, height: 0 }]);
  const area = result.area * 60;
  const difference = area - integral.area;
  const relativeChangePct = (difference / integral.area) * 100;
  if (!(result.height > 0 && area > 0)) throw new Error('基线不能高于或穿过原始峰顶。');
  if (!(integral.area > 0 && Number.isFinite(area) && Number.isFinite(relativeChangePct)))
    throw new Error('面积或差值超出可计算范围。');
  return {
    curve,
    source,
    apex,
    rt: peak.rt,
    requestedMinutes,
    originalArea: integral.area,
    difference,
    relativeChangePct,
    integral: {
      left,
      right,
      start: x(left),
      end: x(right),
      leftY: points[left][1],
      rightY: points[right][1],
      area,
      baseline: 'raw',
    },
  };
}
