import { describe, expect, it } from 'vitest';
import { runAnalysis, type AnalysisInput, type ToolProgress } from '../analysis';
import { recommend } from '../feedback';
import { analysisReport } from '@/lib/analysisReport';
import { defaultPlan } from '@/types/analysis';
import { reviseBounds } from '../review';

const input: AnalysisInput = {
  plan: defaultPlan,
  viewport: [0, 1],
  curves: [{ id: 'private-file.csv', xOffset: 0, locked: false, data: [[0, 0], [1, 2], [2, 6], [3, 2], [4, 0]] }],
};

describe('observable execution', () => {
  it('bounds progress traffic for large batches and reports every start and finish', () => {
    const events: ToolProgress[] = [];
    const curves = Array.from({ length: 750 }, (_, i) => ({ ...input.curves[0], id: String(i) }));
    const result = runAnalysis({ ...input, curves }, p => events.push(p));
    expect(events.length).toBeLessThanOrEqual(22 * result.trace.length);
    expect(events.filter(e => e.processed === 0).map(e => e.tool)).toEqual(['read', 'detect', 'integrate', 'summarize']);
    expect(events.filter(e => e.processed === e.total)).toHaveLength(4);
    expect(events[events.length - 1]).toMatchObject({ step: 4, steps: 4, processed: 750 });
    expect(runAnalysis({ ...input, curves })).toEqual(result);
  });

  it('suggests a reversible full-range edit only when sufficient raw samples exist', () => {
    const plan = { ...defaultPlan, scope: 'viewport' } satisfies AnalysisInput['plan'];
    const result = runAnalysis({ ...input, plan });
    const suggestion = recommend(plan, result, [5]);
    expect(suggestion?.plan).toEqual(defaultPlan);
    expect(result.summary?.failures).toEqual(1);
    expect(plan.scope).toEqual('viewport');
    expect(recommend(plan, result, [2])).toBeUndefined();
  });

  it('bounds threshold suggestions, does not retry failed alignment and avoids side effects', () => {
    const data: AnalysisInput['curves'][number]['data'] = [[0, 0], [1, 0], [2, 0]];
    const curve = { ...input.curves[0], data };
    const result = runAnalysis({ ...input, curves: [curve] });
    expect(recommend(defaultPlan, result, [3])?.plan.minProminencePct).toBe(2.5);
    expect(recommend({ ...defaultPlan, minProminencePct: 0 }, result, [3])).toBeUndefined();
    const plan = { ...defaultPlan, align: true };
    const aligned = runAnalysis({ ...input, plan, curves: [curve, ...input.curves] });
    expect(recommend(plan, aligned, [3, 5])?.plan.align).toBe(false);
    expect(recommend(defaultPlan, runAnalysis(input), [5])).toBeUndefined();
  });

  it('exports a report using actual trace and reviewed values without curve names', () => {
    const result = runAnalysis(input);
    result.rows[0] = reviseBounds(input.curves[0].data, result.rows[0], 0, [1, 3]);
    const report = analysisReport(input, result, { durationMs: 9, tools: { read: 0.2 } });
    expect(report).toContain('| 1 | 1 | 2 | 3 | 4 | 10 | 4 | 100.00% | 人工调整 |');
    expect(report).toContain('读取可见曲线 | 1 | 0 | 0 | 0.20');
    expect(report).not.toContain('private-file.csv');
    const inspect = { ...input, plan: { ...defaultPlan, skill: 'inspect' } } satisfies AnalysisInput;
    expect(analysisReport(inspect, runAnalysis(inspect))).not.toContain('计算面积');
  });
});
