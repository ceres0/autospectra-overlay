import type { DataPoint } from '../types/curve.ts';
import { detectPeaks, integratePeaks } from './peaks.ts';

interface Label {
  rt: number;
  area?: number;
}

interface Score {
  matched: number;
  rtError: number;
  compared: number;
  withinTolerance: number;
  areaErrorPct: number;
}

const empty: Score = {
  matched: 0, rtError: 0, compared: 0, withinTolerance: 0, areaErrorPct: 0,
};

function better(a: Score, b: Score): Score {
  if (a.matched !== b.matched) return a.matched > b.matched ? a : b;
  return a.rtError <= b.rtError ? a : b;
}

// Ignore round-off at a nonzero tolerance boundary (e.g. 1.1 - 1 vs 0.1).
function within(error: number, limit: number, scale: number): boolean {
  return error <= limit || (limit > 0 && error - limit <= Number.EPSILON * scale * 4);
}

// For absolute distances on sorted RTs an optimal matching never needs crossings.
// Each cell can skip either peak, or extend the diagonal by one valid pair.
// Keep one row. Area never contributes to the choice of matching.
function match(
  labels: Label[],
  predictions: Required<Label>[],
  rtTolerance: number,
  areaTolerancePct: number,
): Score {
  const row = Array<Score>(labels.length + 1).fill(empty);
  for (const prediction of predictions) {
    let diagonal = empty;
    for (let j = 1; j <= labels.length; j++) {
      const prev = row[j];
      const { rt, area } = labels[j - 1];
      const delta = Math.abs(prediction.rt - rt);
      row[j] = better(prev, row[j - 1]);
      if (within(delta, rtTolerance, Math.max(Math.abs(rt), Math.abs(prediction.rt)))) {
        const error = area === undefined ? 0 : Math.abs(prediction.area - area) / area * 100;
        row[j] = better(row[j], {
          matched: diagonal.matched + 1,
          rtError: diagonal.rtError + delta,
          compared: diagonal.compared + Number(area !== undefined),
          withinTolerance: diagonal.withinTolerance
            + Number(area !== undefined && within(error, areaTolerancePct, 100)),
          areaErrorPct: diagonal.areaErrorPct + error,
        });
      }
      diagonal = prev;
    }
  }
  return row[labels.length];
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function point(value: unknown): value is DataPoint {
  return Array.isArray(value) && value.length === 2 && value.every(finite);
}

function label(value: unknown): value is Label {
  return record(value) && finite(value.rt)
    && Object.keys(value).every(key => key === 'rt' || key === 'area')
    && (value.area === undefined || (finite(value.area) && value.area > 0));
}

function ratio(numerator: number, denominator: number) {
  return denominator === 0 ? null : numerator / denominator;
}

/** Score a complete local reference set. Reject invalid input rather than dropping hard cases. */
export function evaluatePeaks(input: unknown) {
  if (!record(input) || !Array.isArray(input.curves) || input.curves.length === 0) {
    throw new Error('curves 必须是非空数组');
  }
  const { minProminencePct, minDistance, rtTolerance, areaTolerancePct } = input;
  if (!finite(minProminencePct) || minProminencePct < 0 || minProminencePct > 100
    || !finite(minDistance) || minDistance < 0 || !finite(rtTolerance) || rtTolerance < 0
    || !finite(areaTolerancePct) || areaTolerancePct < 0) {
    throw new Error('检测阈值或评估容差无效');
  }

  const total = { ...empty };
  let predicted = 0;
  let annotated = 0;
  for (const [i, curve] of input.curves.entries()) {
    if (!record(curve) || !Array.isArray(curve.data) || !curve.data.every(point)
      || !Array.isArray(curve.labels) || !curve.labels.every(label)) {
      throw new Error(`第 ${i + 1} 条曲线的采样点或标注格式无效`);
    }
    const { data, labels } = curve;
    const refs = [...labels].sort((a, b) => a.rt - b.rt);
    if (data.length < 3 || refs.some(({ rt }, j) =>
      rt < data[0][0] || rt > data[data.length - 1][0] || rt === refs[j - 1]?.rt)) {
      throw new Error(`第 ${i + 1} 条曲线采样不足，或标注时间越界、重复`);
    }
    const peaks = detectPeaks(data, { minProminencePct, minDistance });
    const found = integratePeaks(data, peaks)
      .map(({ apex, area }) => ({ rt: data[apex][0], area }))
      .sort((a, b) => a.rt - b.rt);
    const score = match(refs, found, rtTolerance, areaTolerancePct);
    predicted += found.length;
    annotated += refs.length;
    total.matched += score.matched;
    total.rtError += score.rtError;
    total.compared += score.compared;
    total.withinTolerance += score.withinTolerance;
    total.areaErrorPct += score.areaErrorPct;
  }
  const { matched, rtError, compared, withinTolerance, areaErrorPct } = total;
  if (!Number.isFinite(areaErrorPct) || !Number.isFinite(rtError)) {
    throw new Error('误差累计溢出，请检查采样值和人工标注');
  }
  return {
    settings: { minProminencePct, minDistance, rtTolerance, areaTolerancePct },
    curves: input.curves.length,
    annotated, predicted, matched,
    falsePositives: predicted - matched,
    falseNegatives: annotated - matched,
    precision: ratio(matched, predicted),
    recall: ratio(matched, annotated),
    f1: ratio(2 * matched, predicted + annotated),
    meanAbsoluteRtError: ratio(rtError, matched),
    area: {
      compared, withinTolerance,
      agreement: ratio(withinTolerance, compared),
      meanAbsoluteErrorPct: ratio(areaErrorPct, compared),
    },
  };
}
