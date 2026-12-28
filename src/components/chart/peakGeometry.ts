import type { Peak } from '@/engine/peaks';
import type { DataPoint } from '@/types/curve';

/** Share the profile and baseline between the thumbnail and chart. Only the
 * display is decimated. Integral calculations always use every raw sample. */
export function peakGeometry(
  data: DataPoint[], { left, right, apex }: Peak,
  projectX: (x: number) => number, projectY: (y: number) => number,
) {
  const [x0, y0] = data[left];
  const [x1, y1] = data[right];
  const indices = [left, apex, right];
  const step = Math.ceil((right - left) / 512);
  for (let i = left + step; i < right; i += step) if (i !== apex) indices.push(i);
  indices.sort((a, b) => a - b);
  const line: string[] = [];
  const fill: string[] = [];
  for (const index of indices) {
    const [x, y] = data[index];
    const baseline = y0 + (y1 - y0) * ((x - x0) / (x1 - x0));
    const px = projectX(x);
    line.push(px + ',' + projectY(y));
    fill.push(px + ',' + projectY(Math.max(y, baseline)));
  }
  return {
    line: line.join(' '), fill: fill.join(' '),
    left: { x: projectX(x0), y: projectY(y0) },
    right: { x: projectX(x1), y: projectY(y1) },
    apex: { x: projectX(data[apex][0]), y: projectY(data[apex][1]) },
  };
}
