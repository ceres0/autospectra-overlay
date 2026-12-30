import type { CompanionEvidence } from './companionPeaks.ts';
import type { NoiseCheck } from './specificity.ts';
import type { ProfileEvidence } from './referenceProfile.ts';
import { reportability, type Reportability } from './reportability.ts';

/** The same report threshold as the existing targeted quality model.
 * A well-supported or unscored peak needs two distinct, highly similar
 * historical removals before we advise omission. Never change its measurement. */
export const qualityCutoff = 0.4;

export function weakPeakReview(
  check: NoiseCheck,
  peers?: CompanionEvidence,
  history?: ProfileEvidence,
): Reportability {
  const proposal = reportability(check, peers, history);
  if (proposal.decision !== 'suppress' || check.decision === 'absent') return proposal;
  const quality = check.evidence.quality;
  const repeated =
    proposal.reason === 'profile' &&
    history?.decision === 'repeated' &&
    history.repeatMatches >= 2 &&
    history.usableRetained === 0;
  if (repeated || (quality !== null && quality < qualityCutoff)) return proposal;
  return { decision: 'review', reason: 'protected' };
}
