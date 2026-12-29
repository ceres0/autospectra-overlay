import { describe, expect, it } from 'vitest';
import { defaultPlan } from '@/types/analysis';
import { runAnalysis, type AnalysisInput } from '../analysis';
import { reproduce, type Reproduction } from '../verifyMeasurement';

function input(peak = 19): AnalysisInput {
  return {
    curves: [[0,0,9,6,12,12,12,12,12],[0,0,100,0,0,peak,0,0,0]].map((series, i) => ({
      data: series.map((y,x) => [x,y]), id: 'temporary-' + i, xOffset: 0, locked: false,
    })),
    viewport: [0,8], plan: { ...defaultPlan, minProminencePct: 55 },
  };
}

function sample(pct = 22): Reproduction {
  const raw = input(), plan = { ...raw.plan, minProminencePct: pct };
  return { input: raw, plan, measured: runAnalysis({ ...raw, plan }) };
}

describe('independent measurement verification', () => {
  it('recomputes both the granted measurement and the unmodified control', () => {
    expect(reproduce(sample())).toEqual({ ok: true, curves: 2, peaks: 2 });
    expect(reproduce(sample(12.5))).toEqual({ ok: false, issue: 'control', index: 1 });
  });

  it('blocks a self-consistent change to area, a shifted boundary, or a wrong peak count', () => {
    const s = sample();
    const row = s.measured.rows[1];
    const peak = row.peaks[0];
    if (!('area' in peak)) throw new Error('Expected area');
    row.totalArea = peak.area = 101;
    expect(reproduce(s)).toEqual({ ok: false, issue: 'area', index: 1 });
    row.totalArea = peak.area = 100;
    peak.left = 0;
    expect(reproduce(s)).toEqual({ ok: false, issue: 'peaks', index: 1 });
    const other = sample();
    other.measured.rows[0].peaks = [];
    expect(reproduce(other)).toEqual({ ok: false, issue: 'peaks', index: 0 });
    const mismatch = sample();
    if (mismatch.measured.summary) mismatch.measured.summary.peakCount = 999;
    expect(reproduce(mismatch)).toEqual({ ok: false, issue: 'summary' });
  });

  it('keeps fixed correlation offsets in the reference coordinates and honors locked rows', () => {
    const original = input(1);
    const plan = { ...original.plan, align: true, minProminencePct: 22 };
    original.plan.align = true;
    const measured = runAnalysis({ ...original, plan: { ...plan, align: false } });
    measured.serviceStrategy = 'correlation';
    measured.rows[0].alignment = 'aligned';
    measured.rows[0].xOffset = 1.25;
    expect(reproduce({ input: original, plan, measured }).ok).toBe(true);
    original.curves[0].locked = true;
    expect(reproduce({ input: original, plan, measured })).toEqual({ ok: false, issue: 'range', index: 0 });
  });
});
