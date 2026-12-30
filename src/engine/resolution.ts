import type { DataPoint } from '../types/curve.ts';
import type { Candidate, TargetDecision } from './targeted.ts';
import { assessInterference } from './interference.ts';
import { adaptiveProposal, type TransferModels } from './transfer.ts';
import { resolveClosePeaks } from './closePeaks.ts';
import { broadRecovery } from './broadPeaks.ts';

/** Same explicit sequence in the browser Worker and in all externally graded runs. */
export function alternatives(
  data: DataPoint[],
  center: number,
  pool: Candidate[],
  standard: TargetDecision,
  models: TransferModels,
) {
  const first = assessInterference(data, center, standard);
  const second = adaptiveProposal(data, center, pool, standard, first, models);
  const third = resolveClosePeaks(data, center, standard, second);
  const suggestion = broadRecovery(data, center, standard, third);
  return { first, second, third, suggestion };
}
