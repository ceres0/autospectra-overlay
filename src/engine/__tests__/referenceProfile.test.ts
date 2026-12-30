import { describe, expect, it } from 'vitest';
import type { DataPoint } from '../../types/curve';
import { compareProfiles, matchesBackground } from '../referenceProfile';
import { weakPeakReview, qualityCutoff } from '../weakPeakReview';
import model from '../mrm-trees.json';
import { reportAdvice } from '../noisePolicy';
import { targetBatch } from '../targetBatch';
import type { NoiseCheck } from '../specificity';

const trace = (scale = 1, center = 1): DataPoint[] =>
  Array.from({ length: 201 }, (_, i) => {
    const t = i / 100;
    return [t, 2 + scale * Math.exp(-0.5 * ((t - center) / 0.047) ** 2)];
  });

describe('独立参考与弱峰保护', () => {
  it('要求置空响应的宽窗和核心窗都相似，并保护匹配的阳性', () => {
    const query = trace(6),
      blank = trace(6.2),
      positive = trace(400, 1.035);
    const r = compareProfiles(query, 1, 1, { retained: [positive], removed: [blank] });
    expect(r.decision).toBe('like-removed');
    expect(r.nearestRemoved?.core).toBeGreaterThan(0.99);
    expect(matchesBackground(r)).toBe(true);
    expect(compareProfiles(query, 1, 1, { retained: [positive, trace(6.1)], removed: [blank] }).decision).toBe(
      'unchanged',
    );
    expect(compareProfiles(query, 1, 1, { retained: [positive], removed: [trace(180)] }).decision).toBe(
      'unchanged',
    );
  });
  it('相同曲线的副本、相互冲突标记和未覆盖窗口绝不充当双重参考', () => {
    const query = trace(),
      r = trace(1.1);
    for (const removed of [
      [query, r],
      [r, trace(1.1)],
      [r, r],
      [r.slice(95), r],
      [r, []],
    ]) {
      expect(compareProfiles(query, 1, 1, { retained: [], removed }).decision).toBe('insufficient');
    }
    expect(compareProfiles(query, 1, 1, { retained: [r], removed: [trace(1.1), trace(1.2)] }).decision).toBe(
      'insufficient',
    );
    expect(compareProfiles(query, 1, 1, { retained: [], removed: [r, trace(1.2)] }).decision).toBe('repeated');
    expect(compareProfiles(query, 1, null, { retained: [], removed: [] }).decision).toBe('no-candidate');
    expect(compareProfiles(query, 1, 1.7, { retained: [], removed: [r] }).decision).toBe('insufficient');
  });
  it('近时的噪声或互证冲突只能提示，候选仍然报告', () => {
    const check: NoiseCheck = {
      decision: 'suppress',
      reason: 'repeated-background',
      evidence: {
        offsetMinutes: 0.08,
        offsetScans: 3,
        intervalMinutes: 0.027,
        support: 3,
        effectiveScans: 3.2,
        floorFraction: 0.6,
        zeroCurvature: false,
        flankChanges: 21,
        localContrast: 5,
        backgroundBursts: 5,
        centerFraction: 0.1,
        quality: 0.09,
      },
    };
    expect(reportAdvice(check)).toMatchObject({ decision: 'review', reason: 'protected' });
    const peers = { available: 1, supporting: 0, anchors: 1, nearestAnchor: 1, conflict: true };
    expect(reportAdvice(check, peers).decision).toBe('review');
    for (const [offsetMinutes, offsetScans] of [
      [0.14, 5],
      [0.23, 3.8],
    ]) {
      expect(
        reportAdvice({ ...check, evidence: { ...check.evidence, offsetMinutes, offsetScans } }).decision,
      ).toBe('review');
    }
    expect(
      reportAdvice({ ...check, evidence: { ...check.evidence, offsetMinutes: 0.18, offsetScans: 5 } }).decision,
    ).toBe('suppress');
  });
  it('从测量和互证池中移除历史参考，曲线编号可用于试算，导出不含曲线点', () => {
    const signals = [trace(401), trace(6), trace(6.1), trace(1200)];
    const controls: NonNullable<Parameters<typeof targetBatch>[0]['controls']> = [
      { curve: 1, target: 2, role: 'retained' },
      { curve: 3, target: 2, role: 'removed' },
    ];
    const progress: number[] = [];
    const paired = targetBatch(
      { signals, unit: 'min', center: 1, checkInterference: true, specificity: 'same-injection', controls },
      (n) => progress.push(n),
    );
    expect(paired.specificity).toMatchObject({ version: 'L', controls });
    expect(progress).toEqual([1, 2]);
    expect(paired.rows.map((r) => r.curve)).toEqual([2, 4]);
    const [a, b] = paired.rows;
    if ('problem' in a || 'problem' in b) throw Error('unexpected input failure');
    expect(a.specificity?.companions?.available).toBe(1);
    expect(a.specificity?.profile?.decision).toBe('like-removed');
    expect(a.specificity?.advice).toEqual({ decision: 'review', reason: 'protected' });
    if (!a.specificity || a.specificity.check.decision === 'absent') throw Error('expected a measured peak');
    expect(qualityCutoff).toBe(model.report.threshold);
    const { check, profile } = a.specificity;
    for (const quality of [null, qualityCutoff, 0.98]) {
      const supported = { ...check, evidence: { ...check.evidence, quality } };
      expect(weakPeakReview(supported, undefined, profile).decision).toBe('review');
    }
    expect(
      weakPeakReview({ ...check, evidence: { ...check.evidence, quality: 0.1 } }, undefined, profile).decision,
    ).toBe('suppress');
    const repeated = compareProfiles(signals[1], 1, 1, { retained: [], removed: [trace(5.9), trace(6.1)] });
    expect(weakPeakReview(check, undefined, repeated)).toEqual({ decision: 'suppress', reason: 'profile' });
    expect(b.specificity?.profile).toBeUndefined();
    expect(JSON.stringify(paired)).not.toMatch(/"signals":|"data":|"features":/);
    const second = targetBatch({
      signals: signals.map((s) => s.map(([x, y]) => [x * 60, y])),
      unit: 's',
      center: 1,
      checkInterference: true,
      specificity: 'single',
      controls,
    });
    const first = second.rows[0];
    if ('problem' in first) throw Error('unexpected unit failure');
    expect(first.specificity?.profile?.decision).toBe('like-removed');
    expect(first.result.peak?.integral.area).toBeCloseTo(a.result.peak?.integral.area ?? 0);
  });
  it('拒绝引用自身、重复登记或参考间相互引用，不会无授权启用参考', () => {
    const signals = [trace(), trace(3), trace(8)];
    const job = { center: 1, checkInterference: true, signals };
    for (const roles of [
      [[1, 1]],
      [
        [1, 3],
        [1, 2],
      ],
      [
        [1, 2],
        [2, 1],
      ],
      [[4, 1]],
      [[1, 0]],
    ]) {
      expect(() =>
        targetBatch({
          ...job,
          unit: 'min',
          specificity: 'single',
          controls: roles.map(([curve, target]) => ({ curve, target, role: 'retained' })),
        }),
      ).toThrow();
    }
    expect(() =>
      targetBatch({ ...job, unit: 'min', controls: [{ curve: 1, target: 2, role: 'removed' }] }),
    ).toThrow();
  });
});
