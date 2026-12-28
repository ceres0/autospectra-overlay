import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseFileContent } from '@/parser/parseFile';
import type { DataPoint } from '@/types';
import { detectPeaks, integratePeaks, type PeakOptions } from '../peaks';

const options: PeakOptions = { minProminencePct: 5, minDistance: 0 };
const signal = (...values: number[]): DataPoint[] => values.map((y, x) => [x, y]);

describe('detectPeaks', () => {
  it('keeps indices in the source data and uses the inclusive ROI for the relative threshold', () => {
    const data = signal(90, 0, 6, 1, 80);
    const peaks = detectPeaks(data, { ...options, range: [1, 3], minProminencePct: 80 });
    expect(peaks).toEqual([{ left: 1, apex: 2, right: 3, prominence: 5, height: 5.5 }]);
    expect(detectPeaks(data, { ...options, minProminencePct: 80 })).toEqual([]);
  });

  it('ignores endpoints, monotone runs, flat signals and plateaus touching a boundary', () => {
    for (const data of [signal(2, 2, 2), signal(1, 2, 3), signal(5, 5, 3, 1, 2, 8, 8)]) {
      expect(detectPeaks(data, options)).toEqual([]);
    }
  });

  it('chooses one middle sample on each plateau and the closest equal valleys', () => {
    const data = signal(-4, -4, -1, -1, -1, -4, -4, -2, -2, -4);
    expect(detectPeaks(data, options)).toEqual([
      { left: 1, apex: 3, right: 5, prominence: 3, height: 3 },
      { left: 6, apex: 7, right: 9, prominence: 2, height: 2 },
    ]);
  });

  it('filters shoulder ripples before locating the integration valleys', () => {
    const data = signal(0, 4, 3.9, 7, 3, 3.2, 0);
    expect(detectPeaks(data, options)).toEqual([
      { left: 0, apex: 3, right: 6, height: 7, prominence: 7 },
    ]);
    const all = detectPeaks(data, { ...options, minProminencePct: 0 });
    expect(all).toHaveLength(3);
    expect(all[0].prominence).toBeCloseTo(0.1);
    expect(all[2].prominence).toBeCloseTo(0.2);
  });

  it('uses original X distances, allowing equality and breaking ties in favor of earlier X', () => {
    const data: DataPoint[] = [[0, 0], [1, 3], [1.1, 0], [1.2, 3], [1.3, 0], [5, 3], [6, 0]];
    const peaks = detectPeaks(data, { minProminencePct: 100, minDistance: 4 });
    expect(peaks.map(p => p.apex)).toEqual([1, 5]);
  });

  it('resolves chained spacing conflicts strongest-first and keeps time order', () => {
    const peaks = detectPeaks(signal(0, 2, 0, 3, 0, 4, 0), { ...options, minDistance: 3 });
    expect(peaks.map(p => p.apex)).toEqual([1, 5]);
  });

  it('keeps peaks exactly on decimal prominence and distance cutoffs', () => {
    const data: DataPoint[] = [[0, 0], [0.2, 14], [0.25, 0], [0.3, 100], [0.35, 0]];
    const peaks = detectPeaks(data, { minDistance: 0.1, minProminencePct: 14 });
    expect(peaks.map(p => p.apex)).toEqual([1, 3]);
  });

  it('handles long trains of equal peaks without scanning the full trace per peak', () => {
    const data = Array.from({ length: 50_001 }, (_, i): DataPoint => [i, i % 2]);
    expect(detectPeaks(data, { ...options, minDistance: 4 })).toHaveLength(12_500);
  });

  it('rejects short ranges, invalid parameters and malformed axes', () => {
    const data = signal(0, 3, 0);
    expect(() => detectPeaks([], options)).toThrow('至少');
    expect(() => detectPeaks(data, { ...options, range: [1, 2] })).toThrow('至少');
    expect(() => detectPeaks(data, { ...options, range: [4, 6] })).toThrow('至少');
    expect(() => detectPeaks(data, { ...options, range: [2, 1] })).toThrow('范围');
    expect(() => detectPeaks(data, { ...options, minDistance: -1 })).toThrow('峰距');
    expect(() => detectPeaks(data, { ...options, minDistance: Infinity })).toThrow('峰距');
    expect(() => detectPeaks(data, { ...options, minProminencePct: 101 })).toThrow('突出度');
    expect(() => detectPeaks(data, { ...options, minProminencePct: NaN })).toThrow('突出度');
    expect(() => detectPeaks(signal(0, Infinity, 0), options)).toThrow('有限');
    expect(() => detectPeaks([[0, 1], [0, 2], [2, 0]], options)).toThrow('递增');
    expect(() => detectPeaks([[0, 1], [2, 2], [1, 0]], options)).toThrow('递增');
  });
});

describe('integratePeaks', () => {
  it('recovers the known valley-to-valley area from the committed CSV', () => {
    const csv = readFileSync(new URL('../../../e2e/fixtures/sample.csv', import.meta.url), 'utf8');
    const data = parseFileContent('sample.csv', csv).curves[0].data;
    const peaks = integratePeaks(data, detectPeaks(data, options));
    expect(peaks).toHaveLength(1);
    expect(peaks[0]).toMatchObject({ left: 13, apex: 22, right: 30, prominence: 68, areaPct: 100 });
    expect(peaks[0].area).toBeCloseTo(533, 10);
  });

  it('uses actual X spacings for the sloped baseline and the trapezoids', () => {
    const data: DataPoint[] = [[0, 10], [1, 17], [4, 14], [5, 16], [8, 14]];
    const peaks = detectPeaks(data, options);
    const integrated = integratePeaks(data, peaks);
    expect(integrated).toMatchObject([
      { height: 6, area: 12, areaPct: 75 },
      { height: 2, area: 4, areaPct: 25 },
    ]);
    expect(peaks[0]).not.toHaveProperty('area');
    expect(data[1]).toEqual([1, 17]);
  });

  it('clips samples below the baseline before summation', () => {
    const data = signal(0, 0.2, 1, 4, 2);
    expect(integratePeaks(data, detectPeaks(data, options))[0].area).toBe(2.5);
  });

  it('permits empty results and rejects invalid or overlapping intervals', () => {
    const data = signal(0, 1, 0);
    const [peak] = detectPeaks(data, options);
    expect(integratePeaks(data, [])).toEqual([]);
    expect(() => integratePeaks(data, [peak, peak])).toThrow('边界');
    expect(() => integratePeaks(data, [{ ...peak, right: 3 }])).toThrow('边界');
    expect(() => integratePeaks(data, [{ ...peak, apex: 0 }])).toThrow('边界');
  });
});
