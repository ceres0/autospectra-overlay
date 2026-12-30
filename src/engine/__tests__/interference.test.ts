import { targetBatch } from '../targetBatch';
import { broadRecovery } from '../broadPeaks';
import { resolveClosePeaks } from '../closePeaks';
import { describe, expect, it } from 'vitest';
import type { DataPoint } from '../../types/curve';
import { candidates, selectTarget } from '../targeted';
import model from '../mrm-trees.json';
import { assessInterference } from '../interference';

function bump(x: number, center: number, width: number) {
  return Math.exp(-0.5 * ((x - center) / width) ** 2);
}
const series = (f: (x: number) => number): DataPoint[] =>
  Array.from({ length: 601 }, (_, i) => [i * 0.01, f(i * 0.01)]);
const normal = (x: number) => 100 + 10000 * bump(x, 3, 0.04);
const standard = (points: DataPoint[]) => selectTarget(candidates(points, 3), model);

describe('干扰峰处理', () => {
  it('强邻峰遮蔽的目标在两个尺度均存在，优先选择邻近目标', () => {
    const points = series((x) => 100 + 150 * (bump(x, 3, 0.025) + 10 * bump(x, 3.18, 0.05)));
    const raw = standard(points);
    expect(raw.peak?.rt).toBeCloseTo(3.18);
    const before = JSON.stringify([points, raw]);
    const adjusted = assessInterference(points, 3, raw);
    expect(adjusted.action).toBe('replace');
    if (!('peak' in adjusted)) throw new Error('候选缺失');
    expect(adjusted.peak.rt).toBeCloseTo(3);
    expect(adjusted.reviewRequired).toBe(true);
    expect(adjusted.peak.integral.end).toBeLessThan(3.18);
    expect(JSON.stringify([points, raw])).toBe(before);
  });
  it('相邻谷底和肩峰限制右侧区间，自动面积可在原网格重建', () => {
    const points = series((x) => normal(x) + 4000 * bump(x, 2.85, 0.04) + 1800 * bump(x, 3.13, 0.05));
    const raw = standard(points);
    const next = assessInterference(points, 3, raw);
    if (next.action !== 'split') throw new Error('未分离');
    expect(next.peak.rt).toEqual(raw.peak?.rt);
    const w = next.peak.integral;
    expect(w.end).toBeLessThan(3.13);
    expect(w.leftY).toBe(w.rightY);
    expect(next.evidence.leftEdge).toBe('valley');
    let area = 0;
    for (let j = w.left + 1; j <= w.right; j++) {
      const f = (i: number) => Math.max(0, points[i][1] - w.leftY);
      area += 0.5 * (f(j - 1) + f(j)) * (points[j][0] - points[j - 1][0]) * 60;
    }
    expect(w.area).toBeCloseTo(area, 7);
    expect(w.area).toBeLessThan(raw.peak?.integral.area ?? 0);
  });
  it('孤立峰、平坦信号和偶发尖刺不会引起错误救回', () => {
    const kept = series(normal);
    expect(assessInterference(kept, 3, standard(kept)).action).toBe('unchanged');
    for (const data of [series(() => 1), series((x) => (x === 3 ? 300 : 10))]) {
      expect(assessInterference(data, 3, { reason: 'weak', peak: null, candidates: 0 })).toEqual({
        action: 'no-signal',
      });
    }
    const rescued = assessInterference(kept, 3, { reason: 'weak', peak: null, candidates: 1 });
    expect(rescued.action).toBe('recover');
  });
});

describe('近邻处理和短峰保护', () => {
  it('有谷底时能将被强邻峰覆盖的弱峰列为复核项', () => {
    const data: DataPoint[] = Array.from({ length: 501 }, (_, i) => {
      const t = i * 0.004;
      return [t, 100 * bump(t, 1, 0.01) + 350 * bump(t, 1.06, 0.01)];
    });
    const old = selectTarget(candidates(data, 1), model);
    expect(old.peak?.rt).toBeCloseTo(1.06);
    const result = resolveClosePeaks(data, 1, old, { action: 'unchanged' });
    if (result.action !== 'adjacent') throw Error('应识别相邻峰');
    expect(result.peak.rt).toBeCloseTo(1);
    expect(result.peak.integral.end).toBeLessThan(1.06);
    expect(result.reviewRequired).toBe(true);
  });
  it('稠密采样的窄拖尾可被缩窄，不会扩大面积', () => {
    const data: DataPoint[] = Array.from({ length: 1001 }, (_, i) => {
      const t = i * 0.002;
      return [t, 1000 * (bump(t, 1, 0.014) + 0.16 * bump(t, 1.044, 0.027))];
    });
    const old = selectTarget(candidates(data, 1), model);
    const result = resolveClosePeaks(data, 1, old, { action: 'unchanged' });
    if (result.action !== 'tail') throw Error('应识别拖尾');
    expect(result.peak.integral.area).toBeLessThan(old.peak?.integral.area ?? 0);
    expect(result.peak.rt).toBe(old.peak?.rt);
    expect(result.reviewRequired).toBe(true);
  });
  it('短峰找回必须有连续采样', () => {
    const check = (n: number) =>
      resolveClosePeaks(
        series((t) => (Math.abs(t - 3) < n * 0.01 ? 100 - 3000 * Math.abs(t - 3) : 0)),
        3,
        { candidates: 0, reason: 'none', peak: null },
        { action: 'no-signal' },
      );
    expect(check(0.5).action).toBe('no-signal');
    expect(check(1.5).action).toBe('compact');
  });
});

it('宽尺度仅在原路径没有测量时提出备选，核查采样支撑', () => {
  const wide: DataPoint[] = Array.from({ length: 901 }, (_, i) => [
    i * 0.01,
    5000 * bump(i * 0.01, 4.5, 0.135) + 30 * Math.cos(i * 0.28) + 30,
  ]);
  const result = broadRecovery(
    wide,
    4.65,
    { reason: 'none', candidates: 0, peak: null },
    { action: 'no-signal' },
  );
  if (result.action !== 'broad') throw Error('应有宽峰建议');
  expect(result.evidence.widthScans).toBeGreaterThan(28);
  expect(result.peak.rt).toBeCloseTo(4.5, 1);
  expect(result.reviewRequired).toBe(true);
  expect(
    broadRecovery(wide, 3, { reason: 'none', candidates: 0, peak: null }, { action: 'no-signal' }).action,
  ).toBe('no-signal');
  const seed = selectTarget(candidates(wide, 4.5), model);
  expect(broadRecovery(wide, 4.5, seed, { action: 'unchanged' }).action).toBe('unchanged');
});

it('按需开启比较，分钟和秒同值，标准输出和分数均不变', () => {
  const data: DataPoint[] = Array.from({ length: 501 }, (_, i) => {
    const t = i * 0.004;
    return [t, 100 * bump(t, 1, 0.01) + 350 * bump(t, 1.06, 0.01)];
  });
  const base = targetBatch({ signals: [data], unit: 'min', center: 1 });
  const check = targetBatch({ signals: [data], unit: 'min', center: 1, checkInterference: true });
  const sec = targetBatch({
    signals: [data.map(([t, y]) => [t * 60, y])],
    unit: 's',
    center: 1,
    checkInterference: true,
  });
  const [a, b, c] = [base.rows[0], check.rows[0], sec.rows[0]];
  if (!('result' in a && 'result' in b && 'result' in c)) throw Error('有效信号应可对照');
  expect(a.proposal).toBeUndefined();
  expect(b.result).toEqual(a.result);
  expect(b.priority).toEqual(a.priority);
  expect(b.proposal?.action).toBe('adjacent');
  if (!(b.proposal && 'peak' in b.proposal && c.proposal && 'peak' in c.proposal)) throw Error('缺少建议');
  expect(c.proposal.peak.integral.area).toBeCloseTo(b.proposal.peak.integral.area, 8);
  expect(b.proposal.reviewRequired).toBe(true);
  expect(JSON.stringify(check)).not.toMatch(/features|windows|filename|signals/);
});
