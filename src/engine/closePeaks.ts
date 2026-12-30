/** Post-transfer candidate. These measurements remain opt-in and reviewable. */
import type { DataPoint } from '../types/curve.ts';
import { detectPeaks } from './peaks.ts';
import { gaussian, halfWidth, percentile, type TargetDecision } from './targeted.ts';
import { vertical, type ProposedPeak } from './interference.ts';
import type { TransferResult, ComparisonPeak } from './transfer.ts';

export type ReviewProposal =
  | TransferResult
  | {
      action: 'adjacent' | 'tail' | 'compact';
      peak: ProposedPeak;
      reviewRequired: true;
      evidence: {
        deviation: number;
        widthScans: number;
        valleyDrop?: number;
        asymmetry?: number;
        consecutive?: number;
      };
    };

/** Look for a smaller but stable local maximum much closer to the prior.
 * The intervening valley is required even if the stronger maximum looks credible. */
function adjacent(data: DataPoint[], center: number, old: ComparisonPeak, noise: number) {
  const priorGap = Math.abs(old.rt - center);
  if (priorGap < 0.02 || priorGap > 0.17) return;
  const smooth = gaussian(data, 1.15);
  const peaks = detectPeaks(smooth, { minProminencePct: 0, minDistance: 0 });
  const fine = new Set(
    detectPeaks(gaussian(data, 0.65), { minProminencePct: 0, minDistance: 0 }).map((p) => p.apex),
  );
  let nearest = 0.030000000001;
  let proposal: ReviewProposal | undefined;
  for (const crest of peaks) {
    const j = crest.apex,
      rt = data[j][0],
      deviation = Math.abs(rt - center),
      gap = Math.abs(rt - old.rt);
    if (
      deviation >= nearest ||
      deviation > priorGap * 0.55 ||
      gap < 0.008 ||
      gap >= 0.14 ||
      Math.abs(j - old.apex) < 4
    )
      continue;
    if (!fine.has(j - 1) && !fine.has(j) && !fine.has(j + 1)) continue;
    const { width, minutes } = halfWidth(smooth, crest);
    if (width <= 2.5 || deviation >= 0.75 * minutes || gap < 0.8 * minutes || gap >= 4 * minutes) continue;
    const { left, right } = crest;
    const maximum = smooth[j][1];
    const strength = maximum - Math.max(smooth[left][1], smooth[right][1]);
    if (
      maximum <= 0 ||
      maximum <= 0.05 * smooth[old.apex][1] ||
      strength <= 2 * noise ||
      strength <= 0.08 * maximum
    )
      continue;
    let valley = maximum;
    for (let i = Math.min(j, old.apex); i <= Math.max(j, old.apex); i++)
      valley = Math.min(valley, smooth[i][1]);
    const valleyDrop = (maximum - valley) / maximum;
    if (valleyDrop <= 0.1) continue;
    const integral = vertical(data, left, j, right, Math.min(data[left][1], data[right][1]), 1.15, 'lower');
    if (!integral || integral.touchesEdge || (left < old.apex && right > old.apex)) continue;
    nearest = deviation;
    proposal = {
      action: 'adjacent',
      reviewRequired: true,
      peak: { apex: j, rt, integral, strength, signalToNoise: strength / noise },
      evidence: { deviation, widthScans: width, valleyDrop },
    };
  }
  return proposal;
}

function tailLimit(
  data: DataPoint[],
  center: number,
  old: ComparisonPeak,
  floor: number,
  span: number,
  noise: number,
): ReviewProposal | undefined {
  const j = old.apex,
    n = data.length;
  if (old.integral.right - old.integral.left < 40) return;
  const smooth = gaussian(data, 0.95);
  const amplitude = smooth[j][1] - floor;
  if (amplitude <= 20 * noise || amplitude <= 0.5 * span || floor >= 0.1 * amplitude) return;
  function cross(dir: number, fraction: number) {
    const cutoff = floor + fraction * amplitude;
    let k = j;
    while (k > 0 && k < n - 1 && smooth[k][1] >= cutoff) k += dir;
    return k;
  }
  const lo = cross(-1, 0.5),
    hi = cross(1, 0.5);
  const minutes = data[hi][0] - data[lo][0];
  if (hi - lo <= 10 || minutes > 0.1 || old.integral.end - old.integral.start <= 4 * minutes) return;
  const leading = old.rt - data[cross(-1, 0.1)][0],
    trailing = data[cross(1, 0.1)][0] - old.rt;
  if (leading <= 0.45 * minutes || trailing <= 1.15 * minutes || trailing <= 1.5 * leading) return;
  const left = cross(-1, 0.02),
    right = cross(1, 0.02);
  if (left === 0 || right === n - 1 || right - left >= old.integral.right - old.integral.left) return;
  const integral = vertical(
    data,
    left,
    j,
    right,
    Math.min(smooth[left][1], smooth[right][1]),
    0.95,
    'localFloor',
  );
  if (!integral || integral.area >= old.integral.area || integral.area < 0.5 * old.integral.area) return;
  return {
    action: 'tail',
    reviewRequired: true,
    peak: { apex: j, rt: old.rt, strength: old.strength, signalToNoise: old.signalToNoise, integral },
    evidence: { deviation: Math.abs(old.rt - center), widthScans: hi - lo, asymmetry: trailing / leading },
  };
}

/** In sparse data a single positive scan is not enough to rescue a rejected peak. */
function compact(
  data: DataPoint[],
  center: number,
  maximum: number,
  noise: number,
): ReviewProposal | undefined {
  if (maximum <= 0 || maximum <= noise * 15) return;
  let best = 0,
    choice: ReviewProposal | undefined;
  for (const p of detectPeaks(data, { minProminencePct: 20, minDistance: 0 })) {
    const j = p.apex,
      rt = data[j][0],
      deviation = Math.abs(rt - center),
      height = data[j][1];
    if (deviation > 0.06 || height < 0.5 * maximum || p.prominence < 0.5 * height) continue;
    let left = j,
      right = j;
    while (left > p.left && data[left - 1][1] >= height * 0.1) left--;
    while (right < p.right && data[right + 1][1] >= height * 0.1) right++;
    const consecutive = right - left + 1;
    if (consecutive < 3 || left === j || right === j) continue;
    const rank = height / (1 + (deviation / 0.03) ** 2);
    if (rank <= best) continue;
    const integral = vertical(
      data,
      p.left,
      j,
      p.right,
      Math.min(data[p.left][1], data[p.right][1]),
      0,
      'lower',
    );
    if (!integral || integral.touchesEdge) continue;
    best = rank;
    choice = {
      action: 'compact',
      reviewRequired: true,
      peak: { apex: j, rt, integral, strength: p.prominence, signalToNoise: p.prominence / noise },
      evidence: { deviation, widthScans: halfWidth(data, p).width, consecutive },
    };
  }
  return choice;
}

export function resolveClosePeaks(
  data: DataPoint[],
  center: number,
  standard: TargetDecision,
  earlier: TransferResult,
): ReviewProposal {
  if (earlier.action !== 'unchanged' && earlier.action !== 'interval' && earlier.action !== 'no-signal')
    return earlier;
  const old = earlier.action === 'interval' ? earlier.peak : standard.peak;
  const y = data.map((p) => p[1]).sort((a, b) => a - b);
  const span = y[y.length - 1] - y[0];
  if (!span) return earlier;
  const curvature = data
    .slice(1, -1)
    .map((p, i) => Math.abs(data[i][1] + data[i + 2][1] - 2 * p[1]))
    .sort((a, b) => a - b);
  const noise = Math.max(1e-9 * span, percentile(curvature, 0.5));
  if (!old)
    return y[0] === 0 && percentile(y, 0.5) === 0
      ? (compact(data, center, y[y.length - 1], noise) ?? earlier)
      : earlier;
  return (
    adjacent(data, center, old, noise) ??
    tailLimit(data, center, old, percentile(y, 0.2), span, noise) ??
    earlier
  );
}
