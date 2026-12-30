import {
  estimate,
  percentile,
  windowFeatures,
  type Candidate,
  type TargetDecision,
  type TreeModel,
} from './targeted.ts';

export interface ReviewPriority {
  /** Higher values mean a higher priority for review. This is not a calibrated probability. */
  score: number;
  flagged: boolean;
}

export function reviewPriority(
  options: Candidate[],
  result: TargetDecision,
  model: TreeModel,
): ReviewPriority | undefined {
  const { peak, score } = result;
  if (!peak || score === undefined) return;
  const candidate = options.find((c) => c.apex === peak.apex);
  if (!candidate) throw new Error('找不到已测量的候选峰。');
  const spread = candidate.windows.map((w) => Math.abs(w.area / peak.integral.area - 1)).sort((a, b) => a - b);
  const features = [
    score,
    ...[0.25, 0.5, 0.75, 1].map((p) => percentile(spread, p)),
    ...windowFeatures(candidate, peak.index),
  ];
  const correct = 1 / (1 + Math.exp(-estimate(model, features)));
  return { score: 1 - correct, flagged: correct < 0.85 };
}
