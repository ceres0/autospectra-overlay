import { describe, expect, it } from 'vitest';
import { runAnalysis } from '../analysis';
import { reviseBounds } from '../review';
import { defaultPlan } from '@/types/analysis';
import type { DataPoint } from '@/types/curve';
import { peakCsv } from '@/lib/peakCsv';

const data: DataPoint[] = [[0, 0], [1, 2], [2, 6], [3, 2], [4, 0], [5, 4], [6, 0]];
const curves = [{ id: 'a', data, xOffset: 0, locked: false }];
const viewport: [number, number] = [0, 6];
const input = { curves, plan: defaultPlan, viewport };
const report = runAnalysis(input);
const row = report.rows[0];

describe('manual integration review', () => {
  it('snaps to raw samples, recomputes baseline, total and both percentages, then restores', () => {
    const adjusted = reviseBounds(data, row, 0, [0.9, 3.01]);
    expect(row.totalArea).toBe(14);
    expect(adjusted.totalArea).toBe(8);
    expect(adjusted.peaks).toMatchObject([
      { left: 1, right: 3, apex: 2, height: 4, area: 4, areaPct: 50, automatic: { left: 0, right: 4, area: 10 } },
      { left: 4, right: 6, apex: 5, height: 4, area: 4, areaPct: 50 },
    ]);
    const secondEdit = reviseBounds(data, adjusted, 0, [1, 4]);
    expect(reviseBounds(data, secondEdit, 0, null)).toStrictEqual(row);
    expect(reviseBounds(data, adjusted, 0, [0, 4])).toStrictEqual(row);
    const csv = peakCsv(input, { ...report, rows: [adjusted] }, { a: { name: 'test', data } });
    expect(csv.split('\r\n')[1]).toContain('"手动",0,4,10');
    expect(csv.split('\r\n')[2]).toContain('"自动",4,6,4');
  });

  it('rejects crossing apices, out-of-range samples, invalid inputs and adjacent overlaps', () => {
    expect(() => reviseBounds(data, row, 0, [1.8, 4])).toThrow('峰顶');
    expect(() => reviseBounds(data, row, 0, [0, 4], [1, 5])).toThrow('范围');
    expect(() => reviseBounds(data, row, 0, [Infinity, 4])).toThrow('边界');
    expect(() => reviseBounds(data, row, 0, [1, 5])).toThrow('相邻');
    expect(() => reviseBounds(data, row, 2, [1, 4])).toThrow('积分');
    const adjusted = reviseBounds(data, row, 0, [0, 3]);
    expect(() => reviseBounds(data, adjusted, 1, [3, 6])).toThrow('相邻');
    expect(row.totalArea).toBe(14);
  });
});
