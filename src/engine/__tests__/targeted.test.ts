import { describe, expect, it } from 'vitest';
import type { DataPoint } from '../../types/curve';
import { candidates, selectTarget, screen, windowFeatures, type TargetModel } from '../targeted';
import { targetBatch } from '../targetBatch';
import model from '../mrm-trees.json';
import { previewRevision, type TargetReviewRequest } from '../targetReview';
import priority from '../mrm-priority.json';
import { reviewPriority } from '../targetPriority';

function signal(center = 1): DataPoint[] {
  return Array.from({ length: 101 }, (_, i) => {
    const x = i / 50;
    return [x, 1000 * Math.exp(-0.5 * ((x - center) / 0.08) ** 2)];
  });
}

describe('离线 MRM 单目标定量', () => {
  it('同一峰上用非等间距原始信号积分，时间单位换算为秒', () => {
    const data: DataPoint[] = signal().map(([t, y]) => [t + (t * t) / 10, y]);
    const before = JSON.stringify(data);
    const peaks = candidates(data, 1.1);
    const top = peaks[0];
    expect(top.windows.length).toEqual(15);
    expect(top.features).toHaveLength(model.peak.features);
    expect(windowFeatures(top, 0)).toHaveLength(model.window.features);
    for (const w of top.windows) {
      expect(w.start).toBeLessThan(top.rt);
      expect(w.end).toBeGreaterThan(top.rt);
      const height = (j: number) => {
        const x = data[j][0];
        const bg = ((w.end - x) * w.leftY + (x - w.start) * w.rightY) / (w.end - w.start);
        return Math.max(0, data[j][1] - bg);
      };
      let area = 0;
      for (let i = w.left; i < w.right; i++)
        area += ((data[i + 1][0] - data[i][0]) * 60 * (height(i) + height(i + 1))) / 2;
      expect(w.area).toBeCloseTo(area, 7);
    }
    expect(JSON.stringify(data)).toBe(before);
    expect(screen(peaks).peak?.integral).toBe(top.windows[10]);
    const measured = selectTarget(peaks, model);
    expect(measured.peak?.integral).toBe(top.windows[measured.peak?.index ?? -1]);
    expect(measured.warnings).toContain('boundary');
  });

  it('复核优先级不更改原结果，也不给未检出结果虚构分数', () => {
    const options = candidates(signal(), 1);
    const first = selectTarget(options, model);
    const snapshot = JSON.stringify(first);
    const measured = reviewPriority(options, first, priority);
    expect(measured?.score).toBeGreaterThanOrEqual(0);
    expect(measured?.score).toBeLessThanOrEqual(1);
    expect(JSON.stringify(first)).toBe(snapshot);
    const urgent = reviewPriority(options, first, { ...priority, trees: [], initial: -10 });
    expect(urgent?.flagged).toBe(true);
    expect(reviewPriority([], selectTarget([], model), priority)).toBeUndefined();
    expect(() => reviewPriority([], first, priority)).toThrow(/候选/);
  });

  it('原始时间、端点基线和复核面积独立保留，可对照秒轴', () => {
    const points = signal();
    const first = selectTarget(candidates(points, 1), model);
    const peak = first.peak;
    if (!peak) throw new Error('no peak');
    const snapshot = JSON.stringify(first);
    const request: TargetReviewRequest = {
      curve: 1,
      points,
      unit: 'min',
      peak,
      source: 'measurement',
      requestedMinutes: [0.799, 1.161],
    };
    const review = previewRevision(request);
    expect(review.integral).toMatchObject({ left: 40, right: 58, start: 0.8, end: 1.16, baseline: 'raw' });
    expect(review.difference).toBeCloseTo(review.integral.area - peak.integral.area);
    expect(review.originalArea).toEqual(peak.integral.area);
    expect(review.relativeChangePct).toBeLessThan(0);
    expect(
      previewRevision({ ...request, unit: 's', points: points.map(([x, y]) => [x * 60, y]), source: 'rule' })
        .integral.area,
    ).toBeCloseTo(review.integral.area, 8);
    expect(() => previewRevision({ ...request, requestedMinutes: [-1, 1.1] })).toThrow(/采集/);
    expect(() => previewRevision({ ...request, requestedMinutes: [0.995, 1.1] })).toThrow(/两侧/);
    expect(() => previewRevision({ ...request, unit: 's' })).toThrow(/不匹配/);
    expect(() => previewRevision({ ...request, points: points.map(([x, y]) => [x, x === 1 ? 0 : y]) })).toThrow(
      /基线/,
    );
    expect(JSON.stringify(first)).toBe(snapshot);
  });

  it('报告建议与数值结果独立，未通过时也不删积分', () => {
    const peaks = candidates(signal(), 1);
    const profile: TargetModel = { ...model, report: { ...model.report, threshold: 1 } };
    const measured = selectTarget(peaks, profile);
    expect(measured.quality?.recommend).toBe(false);
    expect(measured.peak).toEqual(selectTarget(peaks, model).peak);
    const weak = { ...model, peak: { ...model.peak, initial: -1, trees: [] } };
    const decision = selectTarget(peaks, weak);
    expect(decision.peak).toBeNull();
    expect(decision.warnings).toContain('marginal');
    expect(() => selectTarget(peaks, { ...model, version: 999 })).toThrow(/版本/);
  });

  it('无峰保持缺失，噪声与候选数量规则不受偏置影响', () => {
    const flat: DataPoint[] = signal().map(([t]) => [t, 1]);
    expect(selectTarget(candidates(flat, 1), model)).toEqual({ peak: null, reason: 'none', candidates: 0 });
    expect(candidates(signal(1.8), 0.2)).toHaveLength(0);
    expect(() =>
      candidates(
        [
          [1, 0],
          [1, 2],
        ],
        1,
      ),
    ).toThrow(/递增/);
    expect(() => candidates(signal(), 3)).toThrow(/采集/);
    expect(() => candidates(signal(), NaN)).toThrow(/采集/);
  });

  it('秒与分钟坐标同值，部分越界不污染其他曲线，不导出采样', () => {
    const progress: number[] = [];
    const data = signal();
    const bad: DataPoint[] = [
      [2, 1],
      [3, 0],
    ];
    const result = targetBatch({ unit: 'min', center: 1, signals: [bad, data] }, (n) => progress.push(n));
    const seconds = targetBatch({ unit: 's', center: 1, signals: [data.map(([x, y]) => [60 * x, y])] });
    expect(progress).toEqual([1, 2]);
    const [error, row] = result.rows;
    expect('problem' in error).toBe(true);
    const other = seconds.rows[0];
    if (!('result' in row && 'result' in other)) throw Error('missing result');
    expect(row.result.peak?.rt).toBeCloseTo(1, 12);
    expect(row.result.peak?.integral.area).toBeGreaterThan(0);
    expect(other.result.peak?.integral.area).toBeCloseTo(row.result.peak?.integral.area ?? -1, 6);
    expect(result.areaUnit).toBe('response*s');
    expect(row.priority?.score).toBeCloseTo(other.priority?.score ?? -1, 10);
    expect(JSON.stringify(result)).not.toMatch(/signals|fileName|features|windows/);
    expect(() => targetBatch({ signals: [], center: 1, unit: 'min' })).toThrow(/曲线/);
  });
});
