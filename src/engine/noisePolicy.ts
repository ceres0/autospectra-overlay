import type { CompanionEvidence } from './companionPeaks.ts';
import { matchesBackground, type ProfileEvidence } from './referenceProfile.ts';
import type { NoiseCheck } from './specificity.ts';

export type ReportAdvice = {
  decision: NoiseCheck['decision'];
  reason: 'absent' | 'profile' | 'companion' | 'background' | 'protected' | 'review' | 'unchanged';
};

/** Evidence close to the method time may be a weak but correctly located peak.
 * Keep it in the report unless independent controls match its response. */
export function reportAdvice(
  check: NoiseCheck,
  peers?: CompanionEvidence,
  profile?: ProfileEvidence,
): ReportAdvice {
  if (check.decision === 'absent') return { decision: 'absent', reason: 'absent' };
  if (profile && matchesBackground(profile)) return { decision: 'suppress', reason: 'profile' };
  if (peers?.conflict || check.decision === 'suppress') {
    const { offsetScans, offsetMinutes } = check.evidence;
    if (offsetScans < 4 || offsetMinutes < 0.15) return { decision: 'review', reason: 'protected' };
    return { decision: 'suppress', reason: peers?.conflict ? 'companion' : 'background' };
  }
  return check.decision === 'review'
    ? { decision: 'review', reason: 'review' }
    : { decision: 'retain', reason: 'unchanged' };
}
