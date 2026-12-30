import { describe, expect, it } from 'vitest';
import type { DataPoint } from '../../types/curve';
import { classifyNoise, noiseEvidence, type NoiseCheck, type NoiseEvidence } from '../specificity';
import { companionEvidence, type CompanionPeak } from '../companionPeaks';
import { targetBatch } from '../targetBatch';

const timeSeries = (f: (x: number, i: number) => number): DataPoint[] =>
  Array.from({ length: 101 }, (_, i) => [i / 50, f(i / 50, i)]);
const bell = (t: number) => timeSeries((x) => 1e-5 * Math.exp(-0.5 * ((x - t) / 0.08) ** 2));
const base: NoiseEvidence = {
  offsetMinutes: 0.2,
  offsetScans: 10,
  intervalMinutes: 0.02,
  support: 3,
  effectiveScans: 3.5,
  floorFraction: 0.4,
  zeroCurvature: true,
  flankChanges: 15,
  localContrast: 6,
  backgroundBursts: 4,
  centerFraction: 0.1,
  quality: 0.3,
};

describe('局部噪声证据与保守处理', () => {
  it('在原始采样上识别持续且居中的弱峰，响应比例和偏置不决定是否排除', () => {
    const low = bell(1);
    const shifted: DataPoint[] = low.map(([x, y]) => [x, 2e6 * y + 32]);
    for (const signal of [low, shifted]) {
      const evidence = noiseEvidence(signal, 1, 50, 0.7);
      expect(evidence.support).toBeGreaterThanOrEqual(5);
      expect(evidence.offsetScans).toBe(0);
      expect(classifyNoise(evidence).decision).toBe('retain');
    }
  });
  it('不把零背景中的孤立脉冲当作高可信真峰，也不直接判为阴性', () => {
    const sparse = timeSeries((_, i) => (i === 55 ? 1000 : 0));
    const e = noiseEvidence(sparse, 1, 55, 0.98);
    expect(e).toMatchObject({
      support: 1,
      effectiveScans: 1,
      localContrast: null,
      zeroCurvature: true,
      flankChanges: 0,
    });
    expect(classifyNoise(e)).toMatchObject({ decision: 'review', reason: 'under-sampled' });
    const cut = noiseEvidence(sparse.slice(51, 59), 1.1, 4, 0.98);
    expect(cut.localContrast).toBeNull();
    expect(JSON.stringify(cut)).not.toMatch(/Infinity|NaN/);
  });
  it('短促错位与反复背景均需多项证据，未知量不能替代实测', () => {
    expect(classifyNoise(base)).toMatchObject({ decision: 'suppress', reason: 'displaced-impulse' });
    const repeated = { ...base, quality: 0.1, floorFraction: 0.02, zeroCurvature: false };
    expect(classifyNoise(repeated)).toMatchObject({ decision: 'suppress', reason: 'repeated-background' });
    for (const row of [base, repeated]) {
      for (const change of [
        { quality: null },
        { localContrast: null },
        { centerFraction: null },
        { offsetScans: 1 },
        { effectiveScans: 6 },
        { centerFraction: 1 },
      ]) {
        expect(classifyNoise({ ...row, ...change }).decision).not.toBe('suppress');
      }
    }
    expect(classifyNoise({ ...base, floorFraction: 0.9 }).decision).not.toBe('suppress');
    expect(classifyNoise({ ...repeated, zeroCurvature: true }).decision).not.toBe('suppress');
  });
  it('没有可比较的方法中心采样时不给排除建议', () => {
    const signal = timeSeries((_, i) => i % 4).filter(([x]) => x < 0.6 || x > 1.4);
    const e = noiseEvidence(signal, 1, 10, 0.1);
    expect(e.centerFraction).toBeNull();
    expect(classifyNoise(e).decision).not.toBe('suppress');
  });
});

describe('独立通道间的有限互证', () => {
  const strong: NoiseCheck = {
    decision: 'retain',
    reason: 'supported',
    evidence: { ...base, quality: 0.98, support: 6 },
  };
  const anchor: CompanionPeak = { rt: 1, center: 1, check: strong };
  const suspect: CompanionPeak = {
    rt: 1.2,
    center: 1,
    check: { decision: 'review', reason: 'displaced', evidence: base },
  };
  it('只有真正冲突的伴峰才能追加否决，任何一致通道均可保护候选', () => {
    expect(companionEvidence(suspect, [anchor])).toMatchObject({
      conflict: true,
      nearestAnchor: 1,
      anchors: 1,
    });
    expect(companionEvidence(suspect, [anchor, { ...anchor, rt: 1.19 }])).toMatchObject({
      conflict: false,
      supporting: 1,
    });
    expect(companionEvidence(suspect, []).conflict).toBe(false);
    expect(companionEvidence(suspect, [{ ...anchor, center: 1.2 }]).available).toBe(0);
    expect(companionEvidence(suspect, [suspect]).available).toBe(0);
    expect(companionEvidence(suspect, [{ ...anchor, check: { decision: 'absent' }, rt: null }]).conflict).toBe(
      false,
    );
  });
  it('默认报告无新增判别项，显式开启后原面积、原建议、顺序及异常保留', () => {
    const signals = [bell(1), bell(1.05), bell(1), [], timeSeries(() => 0)];
    const job = { signals, center: 1, checkInterference: true };
    const d = targetBatch({ ...job, unit: 'min' });
    const e = targetBatch({ ...job, unit: 'min', specificity: 'single' });
    const f = targetBatch({ ...job, unit: 'min', specificity: 'same-injection' });
    expect(d.specificity).toBeUndefined();
    expect(e.specificity?.version).toBe('L');
    expect(f.specificity).toMatchObject({ version: 'L', advisoryOnly: true });
    for (const [i, r] of f.rows.entries()) {
      if ('problem' in r) {
        expect(i).toBe(3);
        continue;
      }
      const { specificity, ...old } = r;
      expect(old).toEqual(d.rows[i]);
      expect(specificity).toBeDefined();
      const single = e.rows[i];
      if ('problem' in single) throw Error('unexpected rejection');
      expect(single.specificity?.companions).toBeUndefined();
      expect(single.specificity?.check).toEqual(specificity?.check);
      if (i === 0 || i === 1 || i === 2) expect(specificity?.companions?.available).toBe(1);
      if (i === 4) expect(specificity?.check.decision).toBe('absent');
    }
    expect(() =>
      targetBatch({
        unit: 'min',
        signals: [bell(1)],
        center: 1,
        checkInterference: true,
        specificity: 'same-injection',
      }),
    ).toThrow();
    expect(() => targetBatch({ unit: 'min', signals, center: 1, specificity: 'single' })).toThrow();
  });
  it('秒输入换算成分钟，建议换峰不能沿用旧峰的质量分', () => {
    const adj: DataPoint[] = Array.from({ length: 601 }, (_, i) => {
      const x = i / 100;
      const b = (t: number) => Math.exp(-0.5 * ((x - t) / 0.025) ** 2);
      return [x, 100 + 150 * (b(3) + 10 * b(3.18))];
    });
    for (const unit of ['s', 'min']) {
      const values: DataPoint[] = unit === 'min' ? adj : adj.map(([x, y]) => [x * 60, y]);
      const report = targetBatch({
        signals: [values],
        unit: unit === 's' ? 's' : 'min',
        center: 3,
        checkInterference: true,
        specificity: 'single',
      });
      const r = report.rows[0];
      if ('problem' in r) throw Error(r.problem);
      expect(r.result.peak?.rt).toBeCloseTo(3.18);
      expect(r.specificity).toMatchObject({ basis: 'proposal', rt: 3, check: { evidence: { quality: null } } });
      expect(r.specificity?.check.decision).not.toBe('suppress');
    }
  });
});
