/** Stage B. Keep stage A's explicit interference decisions. The wider search
 * is a separate proposal only after an abstention, never an override of a report. */
import type { DataPoint } from '../types/curve.ts';
import {
  estimate,
  windowFeatures,
  type TargetDecision,
  type Candidate,
  type TreeModel,
  type IntegrationWindow,
} from './targeted.ts';
import { coreWindows, intervalFeatures } from './intervalOptions.ts';
import { expandedOptions, searchExtent, shapeFeatures } from './transferFeatures.ts';
import type { InterferenceResult, ProposedPeak } from './interference.ts';

export interface TransferModels {
  rank: TreeModel;
  interval: TreeModel;
  fallback: TreeModel;
}

export type ComparisonPeak = Omit<ProposedPeak, 'integral'> & {
  integral: Omit<IntegrationWindow, 'baseline'> & { baseline: IntegrationWindow['baseline'] | 'localFloor' };
};

export type TransferResult =
  | InterferenceResult
  | {
      action: 'expanded' | 'interval';
      peak: ComparisonPeak;
      reviewRequired: true;
      evidence: { deviation: number; widthScans: number; scoreGap: number; extent: number };
    };

function propose(
  c: Candidate,
  integral: IntegrationWindow,
  action: 'expanded' | 'interval',
  center: number,
  scoreGap: number,
  extent: number,
): TransferResult {
  return {
    action,
    reviewRequired: true,
    evidence: { scoreGap, extent, deviation: Math.abs(c.rt - center), widthScans: c.width },
    peak: { apex: c.apex, rt: c.rt, strength: c.prominence, signalToNoise: c.signalToNoise, integral },
  };
}

function valid(w: IntegrationWindow) {
  return Number.isFinite(w.area) && w.area > 0;
}

function recover(data: DataPoint[], center: number, pool: Candidate[], models: TransferModels) {
  const extent = searchExtent(data);
  if (extent === 0.5) return;
  const candidates = expandedOptions(data, center, pool);
  const scores = shapeFeatures(data, center, candidates)
    .map((features, i) => ({
      candidate: candidates[i],
      score: 1 / (1 + Math.exp(-estimate(models.rank, features))),
    }))
    .sort((a, b) => b.score - a.score);
  if (!scores.length || scores[0].score < 0.7) return;
  const c = scores[0].candidate;
  const gap = scores[0].score - (scores[1]?.score ?? 0);
  if (
    Math.abs(c.rt - center) <= 0.5 ||
    gap < 0.35 ||
    c.signalToNoise < 20 ||
    c.contrast <= 0.5 ||
    c.width < 4.5
  )
    return;
  const order = c.windows
    .map((w, i) => ({ w, s: estimate(models.fallback, windowFeatures(c, i)) }))
    .filter(({ w }) => valid(w))
    .sort((a, b) => b.s - a.s);
  const w = order[0]?.w;
  if (!w || w.touchesEdge) return;
  return propose(c, w, 'expanded', center, gap, extent);
}

export function adaptiveProposal(
  data: DataPoint[],
  center: number,
  pool: Candidate[],
  base: TargetDecision,
  initial: InterferenceResult,
  models: TransferModels,
): TransferResult {
  if ('peak' in initial) return initial;
  const peak = base.peak;
  if (!peak) return recover(data, center, pool, models) ?? initial;
  const c = pool.find((q) => q.apex === peak.apex);
  if (!c) return initial;
  const windows = coreWindows(data, c);
  const scores = windows.map((w, i) => {
    if (!valid(w)) return -Infinity;
    const values = intervalFeatures(c, windows, i);
    return values.every(Number.isFinite) ? estimate(models.interval, values) : -Infinity;
  });
  const best = Math.max(...scores);
  const gap = best - scores[peak.index];
  if (!Number.isFinite(gap) || gap < 0.1) return initial;
  const window = windows[scores.indexOf(best)];
  const change = Math.abs(window.area / peak.integral.area - 1);
  if (change < 0.01 || change > 0.5 || window.touchesEdge) return initial;
  return propose(c, window, 'interval', center, gap, 0.5);
}
