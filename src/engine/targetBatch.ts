import type { DataPoint } from '../types/curve';
import { candidates, screen, selectTarget, type TargetDecision, type TargetPeak } from './targeted';
import model from './mrm-trees.json';
import prioritizer from './mrm-priority.json';
import rank from './mrm-drift.json';
import interval from './mrm-window.json';
import { alternatives } from './resolution';
import type { Resolution } from './broadPeaks';
import {
  annotate,
  splitControls,
  type ControlAssignment,
  withCompanions,
  type SpecificityAnnotation,
  type SpecificityMode,
} from './targetNoise';
import { reviewPriority, type ReviewPriority } from './targetPriority';

export type AxisUnit = 'min' | 's';

export interface TargetJob {
  signals: DataPoint[][];
  /** The method retention time is always specified in minutes. */
  center: number;
  unit: AxisUnit;
  checkInterference?: boolean;
  /** Same-injection is an explicit declaration, never inferred from visible curves. */
  specificity?: SpecificityMode;
  controls?: ControlAssignment[];
}

export type TargetRow =
  | {
      curve: number;
      points: number;
      result: TargetDecision;
      priority?: ReviewPriority;
      secondLook?: TargetPeak;
      proposal?: Resolution;
      comparisonError?: string;
      specificity?: SpecificityAnnotation;
      specificityError?: string;
    }
  | { curve: number; points: number; problem: string };

export interface TargetReport {
  version: 1;
  model: string;
  reviewModel: string;
  unit: AxisUnit;
  expectedMinutes: number;
  areaUnit: 'response*s';
  detectionThreshold: number;
  qualityThreshold?: number;
  rows: TargetRow[];
  specificity?: {
    version: 'L';
    controls?: ControlAssignment[];
    mode: SpecificityMode;
    advisoryOnly: true;
  };
  comparison?: { version: string; rankModel: string; windowModel: string };
}

export type TargetReply =
  | { kind: 'progress'; processed: number }
  | { kind: 'done'; report: TargetReport }
  | { kind: 'problem'; message: string };

/** Keep one problematic trace from discarding successful measurements. No file identifiers. */
export function targetBatch(job: TargetJob, progress?: (n: number) => void): TargetReport {
  const { unit, center, signals } = job;
  if (!Number.isFinite(center) || center < 0 || !signals.length || (unit !== 'min' && unit !== 's')) {
    throw new Error('请先选中可见曲线并填写有效的时间和单位。');
  }
  const mode = job.specificity;
  const controls = job.controls ?? [];
  if (controls.length && !mode) throw new Error('请先启用弱峰判别再指定参考。');
  const { queries, groups } = splitControls(signals, controls, unit);
  if (
    mode !== undefined &&
    (!job.checkInterference ||
      (mode !== 'single' && mode !== 'same-injection') ||
      (mode === 'same-injection' && queries.length < 2))
  ) {
    throw new Error('请先开启干扰对照。同次进样互证还需至少两条同目标通道。');
  }
  const rows = queries.map(({ data, curve }, i): TargetRow => {
    const identity = { curve, points: data.length };
    try {
      const minutes: DataPoint[] = unit === 'min' ? data : data.map(([x, y]) => [x / 60, y]);
      const options = candidates(minutes, center);
      const result = selectTarget(options, model);
      // Provide a review cue, never auto-accept or replace a measured peak.
      const alternative = result.quality?.recommend ? null : screen(options).peak;
      const secondLook = alternative
        ? result.peak?.apex === alternative.apex
          ? result.peak
          : alternative
        : undefined;
      const measured = {
        ...identity,
        result,
        secondLook,
        priority: reviewPriority(options, result, prioritizer),
      };
      if (!job.checkInterference) return measured;
      try {
        const { suggestion } = alternatives(minutes, center, options, result, {
          rank,
          interval,
          fallback: model.window,
        });
        const decision = { ...measured, proposal: suggestion };
        return mode ? annotate(minutes, center, decision, groups.get(curve)) : decision;
      } catch {
        return { ...measured, comparisonError: '干扰对照计算失败，已保留标准结果。' };
      }
    } catch (error) {
      return { ...identity, problem: error instanceof Error ? error.message : '无法测量此曲线。' };
    } finally {
      progress?.(i + 1);
    }
  });
  return {
    version: 1,
    model: 'automrm-265e5bac0731',
    reviewModel: 'oof-1d14e16ad988',
    unit,
    expectedMinutes: center,
    areaUnit: 'response*s',
    detectionThreshold: model.threshold,
    qualityThreshold: model.report?.threshold,
    rows:
      mode === 'same-injection'
        ? withCompanions(
            rows,
            queries.map((q) => q.data),
            center,
          )
        : rows,
    ...(mode
      ? {
          specificity: {
            version: 'L',
            mode,
            advisoryOnly: true,
            ...(controls.length
              ? { controls: controls.map(({ curve, target, role }) => ({ curve, target, role })) }
              : {}),
          },
        }
      : {}),
    ...(job.checkInterference
      ? { comparison: { version: 'D', rankModel: 'd96a399b1367', windowModel: '81bc75dcc900' } }
      : {}),
  };
}
