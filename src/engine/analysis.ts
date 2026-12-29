import { isAnalysisPlan, planSteps, type AnalysisPlan, type ToolId } from '../types/analysis.ts';
import type { DataPoint } from '@/types/curve';
import { roiMaxPeakAlignment } from './alignment.ts';
import { detectPeaks, integratePeaks, validateData, type Peak, type IntegratedPeak } from './peaks.ts';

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
  failedAt?: CurveTool;
}

export interface ToolRun {
  tool: ToolId;
  succeeded: number;
  skipped: number;
  failed: number;
}

export interface AnalysisResult {
  rows: CurveResult[];
  summary?: ReturnType<typeof summarize>;
  trace: ToolRun[];
  serviceStrategy?: 'maximum' | 'correlation';
}

export interface ToolProgress {
  tool: ToolId;
  step: number;
  steps: number;
  processed: number;
  total: number;
}

export interface Timings {
  durationMs: number;
  tools: Partial<Record<ToolId, number>>;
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

type CurveTool = Exclude<ToolId, 'summarize'>;
interface Context {
  row: CurveResult;
  curve: AnalysisCurve;
  reference?: AnalysisCurve;
  plan: AnalysisPlan;
  roi?: [number, number];
}

const tools: Record<CurveTool, (context: Context) => 'succeeded' | 'skipped'> = {
  read({ row, curve, roi }) {
    if (!curve.data.length || !Number.isFinite(curve.xOffset)) throw new Error('至少需要一个有效采样点和有限横移');
    validateData(curve.data);
    row.pointCount = countPoints(curve.data, rawRange(roi, curve.xOffset));
    return 'succeeded';
  },
  align({ row, curve, reference, roi }) {
    if (curve === reference) row.alignment = 'reference';
    else if (curve.locked) row.alignment = 'locked';
    else if (!reference) row.alignment = 'skipped';
    else {
      // Never reapply a previous shift. Compare both raw signals in the reference frame.
      const [start, end] = rawRange(roi, reference.xOffset) ?? [-Number.MAX_VALUE, Number.MAX_VALUE];
      const match = roiMaxPeakAlignment.align(reference.data, curve.data, start, end);
      const shift = reference.xOffset + match.xOffset;
      if (match.correlationScore > 0 && Number.isFinite(shift)) {
        row.xOffset = shift;
        row.alignment = 'aligned';
        row.pointCount = countPoints(curve.data, rawRange(roi, shift));
      } else row.alignment = 'skipped';
    }
    return row.alignment === 'aligned' ? 'succeeded' : 'skipped';
  },
  detect({ row, curve, plan, roi }) {
    row.peaks = detectPeaks(curve.data, {
      minDistance: plan.minDistance,
      minProminencePct: plan.minProminencePct,
      range: rawRange(roi, row.xOffset),
    });
    return 'succeeded';
  },
  integrate({ row, curve }) {
    const peaks = integratePeaks(curve.data, row.peaks);
    row.peaks = peaks;
    row.totalArea = peaks.reduce((sum, peak) => sum + peak.area, 0);
    return peaks.length ? 'succeeded' : 'skipped';
  },
};

export function runAnalysis(
  { curves, viewport, plan }: AnalysisInput, onProgress?: (event: ToolProgress) => void,
): AnalysisResult {
  if (!isAnalysisPlan(plan)) throw new Error('请检查分析参数');
  if (!curves.length) throw new Error('请先将曲线加入叠图区');
  if (plan.align && curves.length < 2) throw new Error('对齐至少需要两条可见曲线');
  const roi = plan.scope === 'viewport' ? viewport : undefined;
  if (roi && (!roi.every(Number.isFinite) || roi[1] <= roi[0])) throw new Error('请检查视口范围');

  const rows: CurveResult[] = curves.map(({ id, data, xOffset }) =>
    ({ id, xOffset, pointCount: data.length, peaks: [] }));
  const result: AnalysisResult = { rows, trace: [] };
  const baseline = curves.length - 1;
  const steps = planSteps(plan);
  // A large batch sends at most 22 messages per tool, not one per sample.
  const stride = Math.ceil(rows.length / 20);
  for (const [i, tool] of steps.entries()) {
    const notify = (processed: number) => onProgress?.({
      tool, processed, total: rows.length, step: i + 1, steps: steps.length,
    });
    notify(0);
    const run: ToolRun = { tool, succeeded: 0, skipped: 0, failed: 0 };
    result.trace.push(run);
    if (tool === 'summarize') {
      result.summary = summarize(rows);
      run.skipped = result.summary.failures;
      run.succeeded = rows.length - run.skipped;
      notify(rows.length);
      continue;
    }

    const reference = rows[baseline].error ? undefined : curves[baseline];
    for (const [index, row] of rows.entries()) {
      if (index > 0 && index % stride === 0) notify(index);
      if (row.error) {
        run.skipped++;
        continue;
      }
      const curve = curves[index];
      try {
        const outcome = tools[tool]({ row, curve, reference, plan, roi });
        run[outcome]++;
      } catch (error) {
        // A shift is provisional until this curve completes every requested step.
        if (row.alignment === 'aligned') {
          row.alignment = 'skipped';
          row.xOffset = curve.xOffset;
          row.pointCount = countPoints(curve.data, rawRange(roi, curve.xOffset));
          const alignment = result.trace.find(step => step.tool === 'align');
          if (alignment) {
            alignment.succeeded--;
            alignment.skipped++;
          }
        }
        row.failedAt = tool;
        row.error = error instanceof Error ? error.message : '分析失败';
        row.peaks = [];
        run.failed++;
      }
    }
    notify(rows.length);
  }
  return result;
}

export type WorkerResult = { result: AnalysisResult; timings: Timings } | { error: string };
export type WorkerMessage = WorkerResult | { progress: ToolProgress };
