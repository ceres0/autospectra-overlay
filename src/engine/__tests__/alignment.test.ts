import { describe, expect, it } from 'vitest';
import type { DataPoint } from '@/types';
import { crossCorrelate, roiMaxPeakAlignment } from '../alignment';

function points(values: number[], start = 0, step = 1): DataPoint[] {
  return values.map((y, i) => [start + step * i, y]);
}

const reference = points([0, 1, 4, 2, 0, 0, 0, 0, 0]);
const shifted = points([0, 0, 0, 1, 4, 2, 0, 0, 0]);
const noMatch = { xOffset: 0, correlationScore: 0 };

for (const align of [roiMaxPeakAlignment.align, crossCorrelate]) {
  describe(align === crossCorrelate ? 'cross correlation' : 'ROI maximum', () => {
    it('returns the correction to add to the target in both directions', () => {
      const result = align(reference, shifted, 0, 8);
      expect(result.xOffset).toBe(-2);
      expect(result.correlationScore).toBeCloseTo(1);
      expect(align(shifted, reference, 0, 8).xOffset).toBe(2);
    });

    it('uses display ROI in the common baseline frame and ignores outside peaks', () => {
      const ref = points([99, 0, 1, 4, 2, 0, 0, 0, 0, 0], 100, 0.25);
      const target = points([99, 5, 5, 5, 6, 9, 7, 5, 5, 5], 100, 0.25);
      const result = align(ref, target, 100.25, 102.25);
      expect(result.xOffset).toBeCloseTo(-0.5);
      expect(result.correlationScore).toBeCloseTo(1);
      expect(align(ref, target, 100.25, 102.25)).toEqual(result);
    });

    it('distinguishes an already aligned curve from a failed match', () => {
      const result = align(reference, reference, 0, 8);
      expect(result.xOffset).toBe(0);
      expect(result.correlationScore).toBeCloseTo(1);
    });

    it('rejects empty, single-point, non-finite, flat and unordered samples', () => {
      const invalid: DataPoint[][] = [
        [], [[4, 2]], points([2, 2, 2, 2]), points([0, NaN, 1]), points([1, Infinity, 2]),
        [[0, 0], [NaN, 1], [2, 0]], [[0, 0], [1, 3], [1, 2]], [[2, 0], [1, 3], [0, 2]],
      ];
      for (const data of invalid) {
        expect(align(reference, data, 0, 8)).toEqual(noMatch);
        expect(align(data, reference, 0, 8)).toEqual(noMatch);
      }
      expect(align(reference, shifted, 7, 8)).toEqual(noMatch);
      expect(align(reference, shifted, 10, 12)).toEqual(noMatch);
      expect(align(reference, shifted, 3, 2)).toEqual(noMatch);
      expect(align(reference, shifted, 0, Infinity)).toEqual(noMatch);
    });
  });
}

describe('cross correlation overlap and stability', () => {
  it('accounts for unequal sampling rates and distinct time origins', () => {
    const dense = points([0, 2, 4, 3, 2, 1, 0, 0, 0], 0, 0.5);
    const coarse = points([0, 4, 2, 0, 0], 0.25);
    const result = crossCorrelate(dense, coarse, 0, 5);
    expect(result.xOffset).toBeCloseTo(-0.25);
    expect(result.correlationScore).toBeCloseTo(1);
  });

  it('requires three points and overlap of at least half the longer signal', () => {
    expect(crossCorrelate(points([1, 3]), points([2, 4]), 0, 1)).toEqual(noMatch);
    expect(crossCorrelate(reference, points([0, 1, 4]), 0, 8)).toEqual(noMatch);
    expect(crossCorrelate(points([0, 1, 4]), reference, 0, 8)).toEqual(noMatch);
  });

  it('prefers zero displacement for tied scores and refuses inverted signals', () => {
    const repeated = points([1, 0, 1, 0, 1, 0, 1, 0, 1]);
    expect(crossCorrelate(repeated, repeated, 0, 8).xOffset).toBe(0);
    const inverted = points([0, -1, -4, -2, 0, 0, 0, 0, 0]);
    expect(crossCorrelate(reference, inverted, 0, 8, 0)).toEqual(noMatch);
    expect(crossCorrelate(reference, shifted, 0, 8, -1)).toEqual(noMatch);
    expect(crossCorrelate(reference, shifted, 0, 8, Infinity)).toEqual(noMatch);
  });

  it('retains small peaks on a large background and avoids overflow when squaring', () => {
    const large = points([0, 0, 0, 1, 4, 2, 0, 0, 0].map(y => 1e200 + y * 1e190));
    const result = crossCorrelate(reference, large, 0, 8);
    expect(result.xOffset).toBe(-2);
    expect(result.correlationScore).toBeCloseTo(1);
    expect(result.correlationScore).toBeLessThanOrEqual(1);
  });
});
