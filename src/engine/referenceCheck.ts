import { evaluateDetailed } from './evaluation.ts';
import { validateData } from './peaks.ts';
import type { AnalysisPlan } from '../types/analysis.ts';
import type { DataPoint } from '../types/curve.ts';

export const labelFormat = 'autospectra-labels-v1';

export interface ReferenceInput {
  signals: DataPoint[][];
  plan: AnalysisPlan;
  measurements?: { apex: number; area: number; automaticArea?: number }[][];
}

export type Evaluation = ReturnType<typeof evaluateDetailed>;
export interface ReferenceResult {
  source: 'dataset' | 'workspace';
  automatic: Evaluation;
  current?: Evaluation;
  edits: number;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function blankReferences(signals: DataPoint[][], fingerprints: string[]) {
  if (!signals.length || signals.length !== fingerprints.length) throw new Error('请先加入需要标注的曲线。');
  const curves = signals.map((s, i) => {
    validateData(s);
    if (s.length < 3) throw new Error(`第 ${i + 1} 条曲线的有效点数不足。`);
    return { curve: i + 1, points: s.length, fingerprint: fingerprints[i], labels: null };
  });
  return { format: labelFormat, rtTolerance: null, areaTolerancePct: null, curves };
}

export function isLinked(value: unknown) {
  return record(value) && value.format === labelFormat;
}

export function evaluateReference(value: unknown, workspace: ReferenceInput, fingerprints: string[]): ReferenceResult {
  if (!record(value) || !Array.isArray(value.curves) || !value.curves.length) throw new Error('请选择有效的标注 JSON。');
  if (!isLinked(value)) {
    if ('format' in value) throw new Error('标注格式版本不受支持，请使用当前模板。');
    return { source: 'dataset', automatic: evaluateDetailed(value), edits: 0 };
  }
  const { signals, plan, measurements } = workspace;
  if (!measurements || !signals.length || plan.scope !== 'full' || !['integrate', 'report'].includes(plan.skill)) {
    throw new Error('请先对同一批曲线进行全程积分，或载入全程测量结果。');
  }
  if (signals.length !== value.curves.length || measurements.length !== signals.length ||
    fingerprints.length !== signals.length) throw new Error('曲线条数不匹配，请核对原始工作区。');
  const curves = value.curves.map((entry: unknown, i: number) => {
    if (!record(entry) || entry.curve !== i + 1 || entry.points !== signals[i].length ||
      !fingerprints[i] || entry.fingerprint !== fingerprints[i]) {
      throw new Error(`第 ${i + 1} 条曲线的采样或顺序不匹配。请使用相同的原始数据。`);
    }
    if (!Array.isArray(entry.labels)) {
      throw new Error(`第 ${i + 1} 条曲线尚未标注。已确认无峰时才填写空数组 []。`);
    }
    return { data: signals[i], labels: entry.labels };
  });
  if (value.rtTolerance == null || value.areaTolerancePct == null) {
    throw new Error('请在标注文件内填写峰顶时间容差和面积相对误差容限。');
  }
  const reference = { curves, minDistance: plan.minDistance, minProminencePct: plan.minProminencePct,
    rtTolerance: value.rtTolerance, areaTolerancePct: value.areaTolerancePct };
  let edits = 0;
  const measured = measurements.map((peaks, i) => peaks.map(p => {
    const point = signals[i][p.apex];
    if (!point) throw new Error('检测峰顶已不在原始采样范围内。');
    if (p.automaticArea != null) edits++;
    return { rt: point[0], area: p.area };
  }));
  const original = measured.map((peaks, i) => peaks.map((p, j) =>
    ({ rt: p.rt, area: measurements[i][j].automaticArea ?? p.area })));
  const automatic = evaluateDetailed(reference, original);
  return { source: 'workspace', automatic, edits,
    ...(edits > 0 ? { current: evaluateDetailed(reference, measured) } : {}) };
}

export type ReferenceJob = { task: 'blank'; signals: DataPoint[][] } |
  { task: 'compare'; input: ReferenceInput; text: string };
export type ReferenceReply = { type: 'problem'; message: string } |
  { type: 'evaluated'; report: ReferenceResult } | { type: 'template'; text: string };
