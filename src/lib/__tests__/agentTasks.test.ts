import { describe, expect, it } from 'vitest';
import type { AnalysisInput } from '@/engine/analysis';
import { defaultPlan } from '@/types/analysis';
import { convertMeasurement, type RecoveryOptions, type Snapshot } from '../agentTasks';
import { checkGrant, grantSummary, noGrant } from '../revisionGrant';

const input: AnalysisInput = {
  plan: defaultPlan, viewport: [0, 2],
  curves: [{ id: 'local-only', xOffset: 0, locked: false, data: [[0, 0], [1, 8], [2, 0]] }],
};

function snapshot(): Snapshot {
  return {
    plan: { ...defaultPlan }, strategy: 'maximum', findings: [], differences: [], reusedTools: [],
    measurement: {
      rows: [{ index: 0, xOffset: 0, pointCount: 3, totalArea: 8, peaks: [
        { left: 0, apex: 1, right: 2, height: 8, prominence: 8, area: 8, areaPct: 100 },
      ] }],
      summary: { failures: 0, empty: 0, peakCount: 1 },
      trace: [
        { tool: 'read', succeeded: 1, skipped: 0, failed: 0 },
        { tool: 'detect', succeeded: 1, skipped: 0, failed: 0 },
        { tool: 'integrate', succeeded: 1, skipped: 0, failed: 0 },
        { tool: 'summarize', succeeded: 1, skipped: 0, failed: 0 },
      ],
    },
  };
}

describe('local service result import', () => {
  it('maps only local IDs and refuses inconsistent results', () => {
    expect(convertMeasurement(input, snapshot()).rows[0]).toMatchObject({ id: 'local-only', totalArea: 8 });
    const mutate: ((s: Snapshot) => void)[] = [
      s => { s.measurement.rows[0].xOffset = -4; },
      s => { s.measurement.rows[0].index = 2; },
      s => { s.measurement.rows[0].pointCount = 4; },
      s => { s.measurement.rows[0].totalArea = 80; },
      s => { s.measurement.rows[0].peaks![0].areaPct = 99; },
      s => { s.measurement.rows[0].peaks![0].right = 3; },
      s => { s.measurement.summary = { failures: 1, empty: 0, peakCount: 0 }; },
      s => { s.measurement.trace.reverse(); },
      s => { s.measurement.trace.splice(2, 1); },
      s => { s.plan.scope = 'viewport'; },
      s => { s.plan.minDistance = 3; },
      s => { s.strategy = 'correlation'; },
    ];
    for (const edit of mutate) {
      const candidate = snapshot();
      edit(candidate);
      expect(() => convertMeasurement(input, candidate)).toThrow();
    }
  });

  it('allows a dynamically omitted integral only when the input has no peaks', () => {
    const candidate = snapshot();
    candidate.measurement.rows[0].peaks = [];
    candidate.measurement.rows[0].totalArea = 0;
    candidate.measurement.trace.splice(2, 1);
    candidate.measurement.summary = { empty: 1, failures: 0, peakCount: 0 };
    expect(convertMeasurement(input, candidate).rows[0].totalArea).toBe(0);
  });
});

describe('scoped revision consent', () => {
  const prefs: RecoveryOptions = { maxChanges: 2, brief: '', lockScope: false, lockThreshold: false, lockAlignment: false };
  const draft = { ...noGrant, active: true, threshold: true, floor: '1' };
  it('does not coerce a missing permission or an empty field into a numeric grant', () => {
    expect(checkGrant(noGrant, prefs, defaultPlan).status).toBe('manual');
    expect(checkGrant({ ...noGrant, active: true }, prefs, defaultPlan).status).toBe('invalid');
    for (const floor of ['', ' ', '-1', '5', '999', 'NaN', 'Infinity']) {
      expect(checkGrant({ ...draft, floor }, prefs, defaultPlan).status).toBe('invalid');
    }
    for (const delta of ['', '-1', '0', 'Infinity', 'NaN']) {
      expect(checkGrant({ ...draft, shift: true, delta }, prefs, { ...defaultPlan, align: true }).status).toBe('invalid');
    }
    expect(checkGrant(draft, { ...prefs, lockThreshold: true }, defaultPlan).status).toBe('invalid');
    expect(checkGrant({ ...draft, expand: true }, prefs, defaultPlan).status).toBe('invalid');
    expect(checkGrant({ ...draft, shift: true, delta: '1' }, prefs, defaultPlan).status).toBe('invalid');
    expect(checkGrant(noGrant, { ...prefs, maxChanges: 3 }, defaultPlan).status).toBe('invalid');
  });
  it('only summarizes selected permissions and preserves an explicit zero floor', () => {
    const item = checkGrant({ ...draft, floor: '0', delta: '12' }, prefs, defaultPlan);
    if (item.status !== 'ready') throw new Error('Missing explicit grant');
    expect(item.grant).toEqual({ confirmed: true, resolveAll: true, expandToFull: false,
      minProminencePct: 0, maxShiftDelta: null });
    const preview = grantSummary(item.grant, prefs.maxChanges);
    expect(preview).toContain('不低于 0%');
    expect(preview).not.toContain('12');
  });
});
