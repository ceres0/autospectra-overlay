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
