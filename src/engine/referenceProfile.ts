/** Compare independent, explicitly reviewed profiles for one measurement channel.
 * No reference times, areas or fitted backgrounds can replace the measured peak.
 * Curves must all be in minutes, with the same response scale. */
import type { DataPoint } from '../types/curve.ts';
import { percentile } from './targeted.ts';
import { validateData } from './peaks.ts';

export interface ReviewProfiles {
  retained: DataPoint[][];
  removed: DataPoint[][];
}

export interface ProfileMatch {
  wide: number;
  core: number;
}
export interface ProfileEvidence {
  usableRetained: number;
  usableRemoved: number;
  nearestRetained: ProfileMatch | null;
  bestRetainedCore: number | null;
  nearestRemoved: ProfileMatch | null;
  repeatMatches: number;
  decision: 'no-candidate' | 'insufficient' | 'unchanged' | 'like-removed' | 'repeated';
}

export function sameTrace(a: DataPoint[], b: DataPoint[]) {
  return a === b || (a.length === b.length && a.every(([x, y], i) => x === b[i][0] && y === b[i][1]));
}

/** Fixed time grid. Never pad or interpolate across unobserved edges. */
function sample(data: DataPoint[], center: number, radius: number) {
  const lo = center - radius,
    hi = center + radius;
  const local = data.filter(([t]) => t >= lo && t <= hi);
  if (local.length < 5) return null;
  const series: (number | null)[] = [];
  const observed: number[] = [];
  let j = 0;
  for (let k = -48; k <= 48; k++) {
    const time = center + k * (radius / 48);
    while (j + 1 < data.length && data[j + 1][0] < time) j++;
    const a = data[j],
      b = data[j + 1];
    if (!a || !b || time < a[0] || time > b[0] || b[0] - a[0] > radius * 0.5) {
      series.push(null);
      continue;
    }
    const v = a[1] + (b[1] - a[1]) * ((time - a[0]) / (b[0] - a[0]));
    if (!Number.isFinite(v)) return null;
    series.push(v);
    observed.push(v);
  }
  if (observed.length < 81) return null;
  const floor = percentile(
    observed.sort((a, b) => a - b),
    0.1,
  );
  return series.map((x) => (x === null ? null : Math.sqrt(Math.max(0, x - floor))));
}

type Sample = ReturnType<typeof sample>;

function similarity(a: Sample, b: Sample) {
  if (!a || !b) return null;
  let common = 0,
    aa = 0,
    bb = 0,
    ab = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i],
      y = b[i];
    if (x === null || y === null) continue;
    common++;
    aa += x * x;
    bb += y * y;
    ab += x * y;
  }
  if (common < 81 || aa <= 0 || bb <= 0) return null;
  // Unlike a correlation alone, this score penalizes differences in amplitude.
  const score = (2 * ab) / (aa + bb);
  return Number.isFinite(score) ? Math.min(1, score) : null;
}

export function compareProfiles(
  data: DataPoint[],
  center: number,
  rt: number | null,
  profiles: ReviewProfiles,
): ProfileEvidence {
  const empty = {
    usableRetained: 0,
    usableRemoved: 0,
    nearestRetained: null,
    bestRetainedCore: null,
    nearestRemoved: null,
    repeatMatches: 0,
  };
  if (rt === null) return { ...empty, decision: 'no-candidate' };
  if (Math.abs(rt - center) > 0.5) return { ...empty, decision: 'insufficient' };
  const wide = sample(data, center, 0.5);
  const peakTime = rt;
  const core = sample(data, peakTime, 0.15);
  if (!wide || !core) return { ...empty, decision: 'insufficient' };
  const seen = [data];
  function measure(group: DataPoint[][], opposite: DataPoint[][]) {
    const matches: ProfileMatch[] = [];
    for (const ref of group) {
      if (seen.some((a) => sameTrace(a, ref)) || opposite.some((a) => sameTrace(a, ref))) continue;
      seen.push(ref);
      validateData(ref);
      const w = similarity(wide, sample(ref, center, 0.5));
      const c = similarity(core, sample(ref, peakTime, 0.15));
      if (w !== null && c !== null) matches.push({ wide: w, core: c });
    }
    return matches.sort((a, b) => b.wide - a.wide || b.core - a.core);
  }
  const retained = measure(profiles.retained, profiles.removed);
  const removed = measure(profiles.removed, profiles.retained);
  const keep = retained[0] ?? null;
  const discard = removed[0] ?? null;
  const repeatMatches = removed.filter((x) => x.wide >= 0.8 && x.core >= 0.8).length;
  const bestCore = retained.reduce((high, v) => Math.max(high, v.core), 0);
  const summary = {
    usableRetained: retained.length,
    usableRemoved: removed.length,
    nearestRetained: keep,
    bestRetainedCore: keep ? bestCore : null,
    nearestRemoved: discard,
    repeatMatches,
  };
  if (!discard || (!keep && (removed.length < 2 || profiles.retained.length > 0)))
    return { ...summary, decision: 'insufficient' };
  if (keep) {
    // Both windows must agree on the same negative reference. Any plausible
    // retained profile protects the candidate, even if another retained run is poor.
    if (
      discard.wide >= 0.7 &&
      discard.core >= 0.65 &&
      discard.wide - keep.wide >= 0.2 &&
      discard.core >= bestCore - 0.1
    )
      return { ...summary, decision: 'like-removed' };
  } else if (profiles.retained.length === 0 && repeatMatches >= 2) {
    return { ...summary, decision: 'repeated' };
  }
  return { ...summary, decision: 'unchanged' };
}

export function matchesBackground(value: ProfileEvidence) {
  return value.decision === 'like-removed' || value.decision === 'repeated';
}
