import type { CompanionEvidence } from './companionPeaks.ts';
import type { NoiseCheck } from './specificity.ts';
import { matchesBackground, type ProfileEvidence } from './referenceProfile.ts';

export interface Reportability {
  decision: NoiseCheck['decision'];
  reason: 'absent' | 'profile' | 'companion' | 'protected' | 'review' | 'unchanged';
}

/** K: evidence from one noisy trace is insufficient to advise omission.
 * No review action may modify the underlying measurement. */
export function reportability(
  check: NoiseCheck,
  peers?: CompanionEvidence,
  history?: ProfileEvidence,
): Reportability {
  if (check.decision === 'absent') return { decision: 'absent', reason: 'absent' };
  const { offsetMinutes, offsetScans, support } = check.evidence;
  const removed = history?.nearestRemoved;
  const retained = history?.nearestRetained;
  const match = history && matchesBackground(history);
  if (match && removed) {
    const clear =
      removed.wide >= 0.8 && removed.core >= 0.75 && (!retained || removed.wide - retained.wide >= 0.25);
    if (offsetMinutes <= 0.15 || clear) return { decision: 'suppress', reason: 'profile' };
  }
  if (peers?.conflict && offsetMinutes >= 0.15 && offsetScans >= 4 && support >= 1 && support <= 4) {
    return { decision: 'suppress', reason: 'companion' };
  }
  if (match || peers?.conflict || check.decision === 'suppress')
    return { decision: 'review', reason: 'protected' };
  if (check.decision === 'review') return { decision: 'review', reason: 'review' };
  return { decision: 'retain', reason: 'unchanged' };
}
