import { describe, it, expect } from 'vitest';
import { defaultPlan } from '@/types/analysis';
import { evaluatePeaks } from '../evaluation';
import { blankReferences, evaluateReference, type ReferenceInput } from '../referenceCheck';

function input(): ReferenceInput {
  return { signals: [[[0,0],[1,8],[2,0]], [[0,0],[1,0],[2,0]]], plan: defaultPlan,
    measurements: [[{apex:1,area:7,automaticArea:8}],[]] };
}

const fingerprints = ['check-one','check-two'];
const example = {
  format: 'autospectra-labels-v1', rtTolerance: 0.01, areaTolerancePct: 5,
  curves: [
    { curve: 1, points: 3, fingerprint: 'check-one', labels: [{rt:1,area:7}] },
    { curve: 2, points: 3, fingerprint: 'check-two', labels: [] },
  ],
};

describe('independent reference measurements', () => {
  it('does not fill labels, copy raw samples or silently accept incomplete curves', () => {
    const template = blankReferences(input().signals, fingerprints);
    expect(template.curves.map(c => c.labels)).toEqual([null,null]);
    expect(template.rtTolerance).toBeNull();
    expect(JSON.stringify(template)).not.toContain('[1,8]');
    expect(() => evaluateReference(template, input(), fingerprints)).toThrow('尚未标注');
    expect(() => evaluateReference({ ...example, rtTolerance:null }, input(), fingerprints)).toThrow('填写');
    expect(() => evaluateReference(example, input(), [...fingerprints].reverse())).toThrow('不匹配');
    expect(() => evaluateReference({ ...example, curves: example.curves.slice(1) }, input(), fingerprints)).toThrow('条数');
    expect(() => evaluateReference(example, { ...input(), measurements: undefined }, fingerprints)).toThrow('全程');
    expect(() => evaluateReference(example, { ...input(), plan: { ...defaultPlan, scope: 'viewport' } }, fingerprints)).toThrow('全程');
  });

  it('keeps pre-edit area agreement, post-edit agreement, and peak matching separate', () => {
    const result = evaluateReference(example, input(), fingerprints);
    expect(result.edits).toEqual(1);
    expect(result.automatic.summary).toMatchObject({
      predicted: 1, annotated: 1, matched: 1, falseNegatives: 0, precision: 1, recall: 1,
      area: { compared: 1, agreement: 0 },
    });
    expect(result.current?.summary.area.agreement).toEqual(1);
    expect(result.automatic.rows[1].meanAbsoluteErrorPct).toBeNull();
    expect(JSON.stringify(result)).not.toMatch(/label|check-one|automaticArea|sample|fingerprint|\[1,8\]/);
  });

  it('keeps the same scores as the CLI and rejects incomplete or malformed annotations', () => {
    const file = { minProminencePct: 12, minDistance: 0, rtTolerance: 0.1, areaTolerancePct: 5,
      curves: input().signals.map((data,i) => ({ data, labels: example.curves[i].labels })) };
    const result = evaluateReference(file, input(), []);
    expect(result.source).toBe('dataset');
    expect(result.automatic.summary).toEqual(evaluatePeaks(file));
    expect(result.current).toBeUndefined();
    expect(result.automatic.summary.area.withinTolerance).toBe(0);
    expect(() => evaluateReference({ ...file, format:'another' }, input(), [])).toThrow('版本');
    for (const labels of [[{rt:1},{rt:1}], [{rt:1,area:-1}], [{rt:99}]]) {
      const bad = { ...example, curves: [{ ...example.curves[0],labels },example.curves[1]] };
      expect(() => evaluateReference(bad,input(),fingerprints)).toThrow();
    }
  });
});
