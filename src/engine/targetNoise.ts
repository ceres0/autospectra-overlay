/** Optional, post-measurement annotations. No changes to the D decision or its integral. */
import type { DataPoint } from '../types/curve';
import { companionEvidence, type CompanionEvidence, type CompanionPeak } from './companionPeaks';
import { checkNoise, type NoiseCheck } from './specificity';
import type { TargetRow } from './targetBatch';

export type SpecificityMode = 'single' | 'same-injection';
export interface SpecificityAnnotation {
  basis: 'original' | 'proposal';
  rt: number | null;
  check: NoiseCheck;
  companions?: CompanionEvidence;
}

type Measured = Extract<TargetRow, { result: unknown }>;

export function annotate(points: DataPoint[], center: number, row: Measured): Measured {
  if (!row.proposal) return row;
  const proposed = 'peak' in row.proposal;
  const peak = 'peak' in row.proposal ? row.proposal.peak : row.result.peak;
  try {
    const check = checkNoise(points, center, row.result, peak);
    return { ...row, specificity: { basis: proposed ? 'proposal' : 'original', rt: peak?.rt ?? null, check } };
  } catch {
    return { ...row, specificityError: '无法估计局部背景，已保留原测量和候选。' };
  }
}

function identical(a: DataPoint[], b: DataPoint[]) {
  return a === b || (a.length === b.length && a.every(([x, y], i) => x === b[i][0] && y === b[i][1]));
}

/** Only called after explicit same-injection confirmation. Drop identical traces as peers. */
export function withCompanions(rows: TargetRow[], signals: DataPoint[][], center: number): TargetRow[] {
  const unique = new Map<number, CompanionPeak>();
  const representative = new Map<number, number>();
  for (const [i, r] of rows.entries()) {
    if (!('result' in r) || !r.specificity) continue;
    const points = signals[i];
    if (!points.some((p) => p[1] !== points[0][1])) continue;
    const repeated = Array.from(unique.keys()).find((j) => identical(signals[j], points));
    representative.set(i, repeated ?? i);
    if (repeated === undefined) unique.set(i, { center, rt: r.specificity.rt, check: r.specificity.check });
  }
  const evidence = new Map<number, CompanionEvidence>();
  const peers = Array.from(unique.values());
  for (const [i, item] of unique) evidence.set(i, companionEvidence(item, peers));
  return rows.map((row, i) => {
    if (!('result' in row) || !row.specificity) return row;
    const companions = evidence.get(representative.get(i) ?? i);
    if (!companions) return row;
    return { ...row, specificity: { ...row.specificity, companions } };
  });
}

export function noiseDecision(s: SpecificityAnnotation) {
  return s.companions?.conflict ? 'suppress' : s.check.decision;
}
