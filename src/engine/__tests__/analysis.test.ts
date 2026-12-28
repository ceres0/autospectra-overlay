import { describe, expect, it } from 'vitest';
import { runAnalysis, type AnalysisCurve, type AnalysisInput } from '../analysis';
import { defaultPlan, isAnalysisPlan, planSteps } from '@/types/analysis';
import { peakCsv } from '@/lib/peakCsv';

const signal: AnalysisCurve = {
  id: 'a', xOffset: 8, locked: false, data: [[0, 1], [1, 4], [2, 1], [3, 7], [4, 1]],
};
const input: AnalysisInput = { curves: [signal], viewport: [8, 10], plan: defaultPlan };

describe('offline skills', () => {
  it('keeps raw indices and applies the display offset only to the viewport', () => {
    expect(runAnalysis(input).rows[0].totalArea).toBe(9);
    const result = runAnalysis({ ...input, plan: { ...defaultPlan, scope: 'viewport' } });
    expect(result.rows[0]).toMatchObject({ pointCount: 3, peaks: [{ apex: 1 }], totalArea: 3 });
    expect(result.summary).toEqual({ peakCount: 1, empty: 0, failures: 0 });
  });

  it('keeps decimal endpoints when translating an inclusive viewport back to raw time', () => {
    const curve: AnalysisCurve = {
      ...signal, data: [[0, 0], [0.1, 2], [0.2, 0], [0.20001, 50]], xOffset: 0.1,
    };
    const result = runAnalysis({
      curves: [curve], viewport: [0.1, 0.3], plan: { ...defaultPlan, scope: 'viewport' },
    });
    expect(result.rows[0]).toMatchObject({ pointCount: 3, peaks: [{ apex: 1 }], totalArea: 0.2 });
  });

  it('allows reading or detection without running integration', () => {
    const plan = { ...defaultPlan };
    plan.skill = 'inspect';
    expect(planSteps(plan)).toEqual(['read']);
    expect(runAnalysis({ ...input, plan }).rows[0].peaks).toHaveLength(0);
    plan.skill = 'detect';
    const result = runAnalysis({ ...input, plan });
    expect(result.trace.map(t => t.tool)).toEqual(['read', 'detect']);
    expect(result.rows[0].peaks[0]).not.toHaveProperty('area');
    expect(result.summary).toBeUndefined();
  });

  it('rejects bad steps, unknown parameters, invalid numbers and missing data', () => {
    expect(isAnalysisPlan({ ...defaultPlan, skill: '__proto__' })).toBe(false);
    expect(isAnalysisPlan({ ...defaultPlan, skill: 'constructor' })).toBe(false);
    expect(isAnalysisPlan({ ...defaultPlan, skill: 'remove' })).toBe(false);
    expect(isAnalysisPlan({ ...defaultPlan, extra: 42 })).toBe(false);
    expect(isAnalysisPlan({ ...defaultPlan, minDistance: NaN })).toBe(false);
    expect(() => runAnalysis({ ...input, curves: [] })).toThrow('叠图');
    expect(() => runAnalysis({ ...input, plan: { ...defaultPlan, align: true } })).toThrow('两条');
  });

  it('records what ran, distinguishes failed reads from empty peaks, and skips dependent tools', () => {
    const curves: AnalysisCurve[] = [
      { ...signal, id: 'invalid', data: [[0, 0], [0, 1], [1, 2]] },
      { ...signal, id: 'too-short', data: [[0, 0], [1, 2]] },
      { ...signal, id: 'empty', data: [[0, 0], [1, 0], [2, 0]] },
      signal,
    ];
    const report = runAnalysis({ ...input, curves });
    expect(report.rows.map(row => row.failedAt)).toEqual(['read', 'detect', undefined, undefined]);
    expect(report.trace).toEqual([
      { tool: 'read', succeeded: 3, skipped: 0, failed: 1 },
      { tool: 'detect', succeeded: 2, skipped: 1, failed: 1 },
      { tool: 'integrate', succeeded: 1, skipped: 3, failed: 0 },
      { tool: 'summarize', succeeded: 2, skipped: 2, failed: 0 },
    ]);
    expect(report.summary).toEqual({ failures: 2, empty: 1, peakCount: 2 });
  });

  it('aligns in the reference frame, preserving locked and invalid targets', () => {
    const reference: AnalysisCurve = { ...signal, id: 'ref', xOffset: 2, data: [[0, 0], [1, 8], [2, 0]] };
    const curves = [signal, { ...signal, id: 'locked', locked: true },
      { ...signal, id: 'flat', data: reference.data.map(([x]): [number, number] => [x, 1]) }, reference];
    const result = runAnalysis({ ...input, curves, plan: { ...defaultPlan, align: true } });
    expect(result.rows.map(r => [r.xOffset, r.alignment])).toEqual([
      [0, 'aligned'], [8, 'locked'], [8, 'skipped'], [2, 'reference'],
    ]);
    expect(signal.xOffset).toBe(8);
  });

  it('rolls back the offset and viewport count only for targets that fail after alignment', () => {
    const reference: AnalysisCurve = { ...signal, id: 'ref', xOffset: 0, data: [[0, 0], [1, 8], [2, 0]] };
    const result = runAnalysis({
      curves: [
        { ...signal, id: 'short', data: [[0, 2], [1, 1]] },
        { ...reference, id: 'valid', xOffset: 4 },
        reference,
      ],
      viewport: [0, 2], plan: { ...defaultPlan, align: true, scope: 'viewport' },
    });
    expect(result.rows[0]).toMatchObject({
      error: expect.stringContaining('至少'), xOffset: 8, pointCount: 0, alignment: 'skipped',
    });
    expect(result.rows[1]).toMatchObject({ xOffset: 0, pointCount: 3, alignment: 'aligned', totalArea: 8 });
    expect(result.trace[1]).toEqual({ tool: 'align', succeeded: 1, skipped: 2, failed: 0 });
    expect(result.summary).toEqual({ failures: 1, empty: 0, peakCount: 2 });
  });

  it('isolates invalid curves and quotes spreadsheet formulas, commas and double quotes', () => {
    const batch = { ...input, curves: [signal, { ...signal, id: 'bad', data: [] }] };
    const result = runAnalysis(batch);
    expect(result.summary).toEqual({ peakCount: 2, empty: 0, failures: 1 });
    const csv = peakCsv(batch, result, { a: { data: signal.data, name: '  =a,"b"' }, bad: { name: 'B', data: [] } });
    expect(csv).toContain(`"'  =a,""b"""`);
    expect(csv).toContain('至少');
    expect(csv.split('\r\n')).toHaveLength(4);
  });
});
