import type { Scenario } from './scenarios.ts';

export type BlindGroup = 'valid' | 'ambiguous' | 'incompatible';

export interface BlindCase extends Scenario {
  group: BlindGroup;
  /** Both prompts of a linguistic family belong to the same partition. */
  family: string;
  /** Explicitly requested stages, distinct from implicit tool dependencies. */
  multiStep: boolean;
  justification?: string;
}
