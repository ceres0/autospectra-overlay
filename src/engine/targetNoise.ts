/** Optional, post-measurement annotations. No changes to the D decision or its integral. */
import type { DataPoint } from '../types/curve';
import { companionEvidence, type CompanionEvidence, type CompanionPeak } from './companionPeaks';
import { checkNoise, type NoiseCheck } from './specificity';
import { compareProfiles, sameTrace, type ProfileEvidence, type ReviewProfiles } from './referenceProfile';
import type { Reportability } from './reportability';
import { weakPeakReview } from './weakPeakReview';
import type { TargetRow } from './targetBatch';

export type SpecificityMode = 'single' | 'same-injection';
export interface SpecificityAnnotation {
  basis: 'original' | 'proposal';
  rt: number | null;
  check: NoiseCheck;
  companions?: CompanionEvidence;
  profile?: ProfileEvidence;
  advice: Reportability;
}

export interface ControlAssignment {
  curve: number;
  target: number;
  role: 'retained' | 'removed';
}

/** Only query curves enter detection and review. Exports keep the original visible ordinals. */
export function splitControls(signals: DataPoint[][], references: ControlAssignment[], unit: 's' | 'min') {
  const valid = (n: number) => Number.isSafeInteger(n) && n >= 1 && n <= signals.length;
  const reserved = new Set(references.map((a) => a.curve));
  if (reserved.size !== references.length) throw new Error('同一参考曲线只能指定一次。');
  const groups = new Map<number, ReviewProfiles>();
  for (const { curve, target, role } of references) {
    if (
      !valid(curve) ||
      !valid(target) ||
      reserved.has(target) ||
      (role !== 'retained' && role !== 'removed')
    ) {
      throw new Error('参考曲线必须来自其他进样，且只能关联未用作参考的待测曲线。');
    }
    const pool = groups.get(target) ?? { retained: [], removed: [] };
    const data = signals[curve - 1];
    const minutes: DataPoint[] = unit === 'min' ? data : data.map(([x, y]) => [x / 60, y]);
    pool[role].push(minutes);
    groups.set(target, pool);
  }
  const queries = signals.flatMap((data, i) => (reserved.has(i + 1) ? [] : [{ curve: i + 1, data }]));
  return { groups, queries };
}

type Measured = Extract<TargetRow, { result: unknown }>;

export function annotate(
  points: DataPoint[],
  center: number,
  row: Measured,
  controls?: ReviewProfiles,
): Measured {
  if (!row.proposal) return row;
  const proposed = 'peak' in row.proposal;
  const peak = 'peak' in row.proposal ? row.proposal.peak : row.result.peak;
  try {
    const check = checkNoise(points, center, row.result, peak);
    const rt = peak?.rt ?? null;
    let profile: ProfileEvidence | undefined;
    let specificityError: string | undefined;
    if (controls) {
      try {
        profile = compareProfiles(points, center, rt, controls);
      } catch {
        specificityError = '参考曲线无法读取。当前判别未使用历史参考。';
      }
    }
    return {
      ...row,
      specificityError,
      specificity: {
        basis: proposed ? 'proposal' : 'original',
        rt,
        check,
        profile,
        advice: weakPeakReview(check, undefined, profile),
      },
    };
  } catch {
    return { ...row, specificityError: '无法估计局部背景，已保留原测量和候选。' };
  }
}

/** Only called after explicit same-injection confirmation. Drop identical traces as peers. */
export function withCompanions(rows: TargetRow[], signals: DataPoint[][], center: number): TargetRow[] {
  const unique = new Map<number, CompanionPeak>();
  const representative = new Map<number, number>();
  for (const [i, r] of rows.entries()) {
    if (!('result' in r) || !r.specificity) continue;
    const points = signals[i];
    if (!points.some((p) => p[1] !== points[0][1])) continue;
    const repeated = Array.from(unique.keys()).find((j) => sameTrace(signals[j], points));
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
    const { check, profile } = row.specificity;
    return {
      ...row,
      specificity: { ...row.specificity, companions, advice: weakPeakReview(check, companions, profile) },
    };
  });
}

export function noiseDecision(s: SpecificityAnnotation) {
  return s.advice.decision;
}
