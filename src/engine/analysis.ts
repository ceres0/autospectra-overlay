import { isAnalysisPlan, type AnalysisPlan } from '@/types/analysis';
import type { DataPoint } from '@/types/curve';
import { roiMaxPeakAlignment } from './alignment';
import { detectPeaks, integratePeaks, type Peak, type IntegratedPeak } from './peaks';

export interface AnalysisCurve {
  id: string;
  data: DataPoint[];
  xOffset: number;
  locked: boolean;
}

export interface AnalysisInput {
  curves: AnalysisCurve[];
  viewport: [number, number];
  plan: AnalysisPlan;
}

export interface CurveResult {
  id: string;
  pointCount: number;
  xOffset: number;
  alignment?: 'reference' | 'locked' | 'aligned' | 'skipped';
  peaks: (Peak | IntegratedPeak)[];
  totalArea?: number;
  error?: string;
}

export interface AnalysisResult {
  rows: CurveResult[];
  summary?: ReturnType<typeof summarize>;
}

function summarize(rows: CurveResult[]) {
  const valid = rows.filter(row => !row.error);
  return {
    failures: rows.length - valid.length,
    empty: valid.filter(row => !row.peaks.length).length,
    peakCount: valid.reduce((sum, row) => sum + row.peaks.length, 0),
  };
}

/** Preserve inclusive endpoints when subtracting a display shift, e.g. 0.3 - 0.1. */
export function rawRange(roi: [number, number] | undefined, offset: number): [number, number] | undefined {
  if (!roi || offset === 0) return roi;
  const tolerance = (x: number) => 4 * Number.EPSILON * Math.max(Math.abs(x), Math.abs(offset));
  return [roi[0] - offset - tolerance(roi[0]), roi[1] - offset + tolerance(roi[1])];
}

function countPoints(data: DataPoint[], range?: [number, number]) {
  if (!range) return data.length;
  return data.reduce((n, [x]) => n + Number(x >= range[0] && x <= range[1]), 0);
}

// Both raw signals are compared in the reference frame. Never reapply a previous shift.
function align(row: CurveResult, curve: AnalysisCurve, reference: AnalysisCurve, roi?: [number, number]) {
  if (curve === reference) row.alignment = 'reference';
  else if (curve.locked) row.alignment = 'locked';
  else {
    const [start, end] = rawRange(roi, reference.xOffset) ?? [-Number.MAX_VALUE, Number.MAX_VALUE];
    const match = roiMaxPeakAlignment.align(reference.data, curve.data, start, end);
    const shift = reference.xOffset + match.xOffset;
    if (match.correlationScore > 0 && Number.isFinite(shift)) {
      row.xOffset = shift;
      row.alignment = 'aligned';
    } else row.alignment = 'skipped';
  }
}

export function runAnalysis({ curves, viewport, plan }: AnalysisInput): AnalysisResult {
  if (!isAnalysisPlan(plan)) throw new Error('请检查分析参数');
  if (!curves.length) throw new Error('请先将曲线加入叠图区');
  if (plan.align && curves.length < 2) throw new Error('对齐至少需要两条可见曲线');
  const roi = plan.scope === 'viewport' ? viewport : undefined;
  if (roi && (!roi.every(Number.isFinite) || roi[1] <= roi[0])) throw new Error('请检查视口范围');

  const reference = curves[curves.length - 1];
  const rows = curves.map(curve => {
    const { id, data, xOffset } = curve;
    const row: CurveResult = { id, xOffset, pointCount: data.length, peaks: [] };
    try {
      if (plan.align) align(row, curve, reference, roi);
      const range = rawRange(roi, row.xOffset);
      row.pointCount = countPoints(data, range);
      if (plan.skill === 'inspect') return row;
      const peaks = detectPeaks(data, {
        minDistance: plan.minDistance,
        minProminencePct: plan.minProminencePct,
        range,
      });
      if (plan.skill === 'detect') row.peaks = peaks;
      else {
        const integrated = integratePeaks(data, peaks);
        row.peaks = integrated;
        row.totalArea = integrated.reduce((sum, peak) => sum + peak.area, 0);
      }
    } catch (error) {
      // A shift is provisional until this curve completes every requested step.
      if (row.alignment === 'aligned') {
        row.alignment = 'skipped';
        row.xOffset = xOffset;
        row.pointCount = countPoints(data, rawRange(roi, xOffset));
      }
      row.error = error instanceof Error ? error.message : '分析失败';
    }
    return row;
  });
  return { rows, summary: plan.skill === 'report' ? summarize(rows) : undefined };
}

export type WorkerResult = { result: AnalysisResult } | { error: string };
