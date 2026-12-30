/** Rescue very broad, well-supported signals that the original few-scan detector rejected.
 * A separate span and density test keeps a smoothed impulse from being treated as a broad peak. */
import type { DataPoint } from '../types/curve.ts';
import { detectPeaks } from './peaks.ts';
import { gaussian, halfWidth, percentile, type TargetDecision } from './targeted.ts';
import { vertical, type ProposedPeak } from './interference.ts';
import type { ReviewProposal } from './closePeaks.ts';

export type Resolution =
  | ReviewProposal
  | {
      action: 'broad';
      reviewRequired: true;
      peak: ProposedPeak;
      evidence: { deviation: number; widthScans: number; support: number; residual: number };
    };

export function broadRecovery(
  data: DataPoint[],
  center: number,
  base: TargetDecision,
  previous: ReviewProposal,
): Resolution {
  // No rescoring of a competing prior decision. Need at least fourteen peak widths of context.
  if (base.peak || previous.action !== 'no-signal' || data.length < 28 * 14) return previous;
  const smooth = gaussian(data, 4);
  const values = data.map(([, v]) => v).sort((a, b) => a - b);
  const floor = percentile(values, 0.2);
  const top = smooth.reduce((a, b) => Math.max(a, b[1]), -Infinity);
  const bottom = smooth.reduce((a, b) => Math.min(a, b[1]), Infinity);
  if (top <= bottom) return previous;
  let best = 0,
    proposal: Resolution = previous;
  for (const p of detectPeaks(smooth, { minProminencePct: 1.5, minDistance: 0 })) {
    const j = p.apex,
      rt = data[j][0],
      deviation = Math.abs(rt - center),
      height = smooth[j][1];
    if (deviation > 0.4 || height <= floor || height <= 0) continue;
    const { width, minutes } = halfWidth(smooth, p);
    if (width < 28 || minutes < 0.2 || 14 * width > data.length) continue;
    const signal = height - floor,
      relative = signal / (top - bottom),
      contrast = p.prominence / height;
    if (relative < 0.8 || contrast < 0.6) continue;
    const radius = Math.round(2 * width),
      left = j - radius,
      right = j + radius;
    if (left <= 0 || right >= data.length - 1) continue;
    const half = Math.round(width / 2);
    let supported = 0,
      l = height,
      r = height;
    const noise: number[] = [];
    for (let i = left; i <= right; i++) {
      const raw = data[i][1],
        filtered = smooth[i][1];
      if (i <= j) l = Math.min(l, filtered);
      if (i >= j) r = Math.min(r, filtered);
      if (Math.abs(i - j) <= half && raw > floor + signal * 0.25) supported++;
      noise.push(Math.abs(filtered - raw));
    }
    const support = supported / (2 * half + 1);
    const residual =
      percentile(
        noise.sort((a, b) => a - b),
        0.5,
      ) / signal;
    if (support < 0.7 || residual >= 0.22 || Math.min(height - l, height - r) < 0.55 * signal) continue;
    const wide = gaussian(data.slice(left, right + 1), Math.max(5, width * 0.15));
    if (wide[radius][1] - floor < 0.65 * signal) continue;
    const priority = (relative * contrast * support) / (1 + deviation);
    if (priority <= best) continue;
    const integral = vertical(data, left, j, right, floor, 4, 'localFloor');
    if (!integral) continue;
    best = priority;
    proposal = {
      action: 'broad',
      reviewRequired: true,
      peak: {
        rt,
        apex: j,
        strength: p.prominence,
        signalToNoise: p.prominence / Math.max(residual * signal, signal * 1e-9),
        integral,
      },
      evidence: { deviation, widthScans: width, support, residual },
    };
  }
  return proposal;
}
