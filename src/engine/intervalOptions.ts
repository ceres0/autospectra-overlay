/** Physical windows for the second pass. No reference area is estimated or multiplied in. */
import type { DataPoint } from '../types/curve.ts';
import type { Candidate, IntegrationWindow } from './targeted.ts';

function windowAt(data: DataPoint[], left: number, right: number, lower: boolean): IntegrationWindow {
  const start = data[left][0],
    end = data[right][0];
  const a = data[left][1],
    b = data[right][1],
    low = Math.min(a, b);
  const leftY = lower ? low : a,
    rightY = lower ? low : b;
  let y0 = Math.max(0, a - leftY),
    area = 0;
  for (let i = left + 1; i <= right; i++) {
    const bg = leftY + (rightY - leftY) * ((data[i][0] - start) / (end - start));
    const y1 = Math.max(0, data[i][1] - bg);
    area += (y0 + y1) * 30 * (data[i][0] - data[i - 1][0]);
    y0 = y1;
  }
  return {
    left,
    right,
    start,
    end,
    leftY,
    rightY,
    area,
    baseline: lower ? 'lower' : 'raw',
    scale: 0,
    touchesEdge: left === 0 || right === data.length - 1,
  };
}

export function coreWindows(data: DataPoint[], c: Candidate) {
  const n = data.length;
  const windows = [...c.windows];
  for (const radius of [0.9, 1.25, 1.65]) {
    const find = (dir: number) => {
      const count = dir < 0 ? c.apex : n - 1 - c.apex;
      const lower = Math.max(1, Math.min(count, Math.round(c.width * (radius - 0.2))));
      const upper = Math.min(count, Math.round(c.width * (radius + 0.2)));
      let choice = c.apex + dir * lower;
      for (let i = lower + 1; i <= upper; i++) {
        const k = c.apex + dir * i;
        if (data[k][1] < data[choice][1]) choice = k;
      }
      return choice;
    };
    const left = find(-1),
      right = find(1);
    windows.push(windowAt(data, left, right, true), windowAt(data, left, right, false));
  }
  return windows;
}

export function intervalFeatures(c: Candidate, options: IntegrationWindow[], idx: number) {
  const candidate = options[idx],
    h = c.prominence,
    w = c.width;
  const anchor = options[c.anchor],
    area = Math.max(1e-15, anchor.area);
  const ww = candidate.right - candidate.left;
  const relativeArea = options.map((t) => Math.min(20, candidate.area / Math.max(1e-9 * area, t.area)));
  return [
    ...c.features.slice(0, 31),
    ...c.features.slice(46),
    idx,
    candidate.scale,
    candidate.baseline === 'lower' ? 1 : candidate.baseline === 'raw' ? 0 : 2,
    (c.apex - candidate.left) / w,
    (candidate.right - c.apex) / w,
    ww / w,
    candidate.area / area,
    (candidate.leftY - candidate.rightY) / h,
    (candidate.leftY - anchor.leftY) / h,
    (candidate.rightY - anchor.rightY) / h,
    candidate.area / (60 * h * Math.max(1e-12, c.features[17])),
    (candidate.end - candidate.start) / Math.max(1e-12, c.features[17]),
    ...relativeArea,
  ];
}
