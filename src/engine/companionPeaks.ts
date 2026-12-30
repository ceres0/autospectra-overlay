/** Explicit co-elution comparison. Callers must supply distinct, independently measured
 * channels from one acquisition and one target. Missing peers cannot veto a measurement.
 * Use the original E decision throughout. A veto must not cascade between channels. */
import type { NoiseCheck } from './specificity.ts';

export interface CompanionPeak {
  center: number;
  rt: number | null;
  check: NoiseCheck;
}

export interface CompanionEvidence {
  available: number;
  supporting: number;
  anchors: number;
  nearestAnchor: number | null;
  conflict: boolean;
}

export function companionEvidence(item: CompanionPeak, others: CompanionPeak[]): CompanionEvidence {
  const empty = { available: 0, supporting: 0, anchors: 0, nearestAnchor: null, conflict: false };
  if (item.rt === null || item.check.decision === 'absent') return empty;
  const { quality, offsetMinutes, intervalMinutes } = item.check.evidence;
  let available = 0,
    supporting = 0,
    anchors = 0;
  let nearestAnchor: number | null = null;
  const near = Math.max(0.06, 1.6 * intervalMinutes);
  for (const peer of others) {
    if (peer === item || Math.abs(peer.center - item.center) > 0.05) continue;
    available++;
    if (peer.rt === null) continue;
    const gap = Math.abs(peer.rt - item.rt);
    if (gap <= near) supporting++;
    if (peer.check.decision !== 'retain') continue;
    const e = peer.check.evidence;
    if (e.quality === null || e.quality <= 0.5 || e.support < 3 || Math.abs(peer.rt - item.center) >= 0.08)
      continue;
    anchors++;
    if (nearestAnchor === null || gap < Math.abs(nearestAnchor - item.rt)) nearestAnchor = peer.rt;
  }
  const conflict =
    nearestAnchor !== null &&
    supporting === 0 &&
    quality !== null &&
    quality < 0.6 &&
    offsetMinutes > 0.12 &&
    Math.abs(nearestAnchor - item.rt) > Math.max(0.15, 4 * intervalMinutes);
  return { available, supporting, anchors, nearestAnchor, conflict };
}
