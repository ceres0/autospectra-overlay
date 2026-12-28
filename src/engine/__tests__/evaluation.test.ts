import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { evaluatePeaks } from '../evaluation';

const settings = { minProminencePct: 5, minDistance: 0, rtTolerance: 0.1, areaTolerancePct: 5 };
const data = [[0, 0], [1, 10], [2, 0], [3, 5], [4, 0]];

describe('人工标注评估', () => {
  it('按峰汇总独立曲线，区分识别分母和面积分母', () => {
    const path = new URL('../../../test/fixtures/peaks-example.json', import.meta.url);
    const result = evaluatePeaks(JSON.parse(readFileSync(path, 'utf8')));
    expect(result).toMatchObject({
      settings,
      curves: 2, annotated: 2, predicted: 3, matched: 2,
      falsePositives: 1, falseNegatives: 0,
      precision: 2 / 3, recall: 1, f1: 0.8,
      area: { compared: 2, withinTolerance: 1, agreement: 0.5 },
    });
    expect(result.meanAbsoluteRtError).toBeCloseTo(0.025);
    expect(result.area.meanAbsoluteErrorPct).toBeCloseTo(100 / 12);
  });

  it('先最大化配对数，再最小化总 RT 偏差，不能按面积挑配对', () => {
    const result = evaluatePeaks({
      ...settings, rtTolerance: 1.5,
      curves: [{ data, labels: [{ rt: 1.6, area: 5 }, { rt: 0, area: 10 }] }],
    });
    expect(result.matched).toBe(2);
    expect(result.meanAbsoluteRtError).toBeCloseTo(1.2);
    const oneLabel = evaluatePeaks({
      ...settings, rtTolerance: 2,
      curves: [{ data, labels: [{ rt: 2.8, area: 10 }] }],
    });
    expect(oneLabel.matched).toBe(1);
    expect(oneLabel.meanAbsoluteRtError).toBeCloseTo(0.2);
    expect(oneLabel.area.agreement).toBe(0);
  });

  it('容差边界包含相等值，面积可缺省，同一个预测峰不能重复命中', () => {
    const result = evaluatePeaks({
      ...settings, areaTolerancePct: 20,
      curves: [{ data, labels: [{ rt: 1.1, area: 12.5 }, { rt: 2.99 }, { rt: 3.1, area: 5 }] }],
    });
    expect(result).toMatchObject({
      matched: 2, falseNegatives: 1, recall: 2 / 3,
      area: { compared: 1, withinTolerance: 1, agreement: 1 },
    });
  });

  it('分母为零时保留 null，即使两条曲线上的峰恰好同一时间也不跨曲线匹配', () => {
    const flat = [[0, 1], [1, 1], [2, 1]];
    const none = evaluatePeaks({ ...settings, curves: [{ data: flat, labels: [] }] });
    expect(none).toMatchObject({ precision: null, recall: null, f1: null, meanAbsoluteRtError: null });
    const disjoint = evaluatePeaks({
      ...settings, curves: [{ data: flat, labels: [{ rt: 1 }] }, { data, labels: [] }],
    });
    expect(disjoint).toMatchObject({
      matched: 0, falseNegatives: 1, falsePositives: 2, f1: 0,
      area: { compared: 0, agreement: null, meanAbsoluteErrorPct: null },
    });
  });

  it('拒绝非法容差、重复标注、无效面积和错误数据，避免静默筛样', () => {
    const valid = { data, labels: [] };
    expect(() => evaluatePeaks({ ...settings, rtTolerance: -1, curves: [valid] })).toThrow();
    for (const curve of [
      { data, labels: [{ rt: 1 }, { rt: 1 }] },
      { data, labels: [{ rt: 1, area: 0 }] },
      { data, labels: [{ rt: 5 }] },
      { data: [[0, 0], [1, 3], [1, 2]], labels: [] },
      { data: [[0, 0], [1, NaN], [2, 2]], labels: [] },
    ]) {
      expect(() => evaluatePeaks({ ...settings, curves: [valid, curve] })).toThrow();
    }
  });
});
