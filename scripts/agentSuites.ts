import { cloudIntent } from '../src/engine/intent.ts';
import { checkInput, constrain } from '../server/constraints.ts';
import { parseRules } from '../server/rules.ts';
import { regression } from '../test/fixtures/agent/regression.ts';
import { challenge, holdout, type Scenario } from '../test/fixtures/agent/scenarios.ts';
import { audit } from '../test/fixtures/agent/audit.ts';
import { PlannerError } from '../server/provider.ts';

const suites = { regression, challenge, holdout, audit };
export interface IndexedCase extends Scenario {
  caseId: string;
}

/** Preserve historical suite order and labels. No external file or prompt
 * can enter a cloud evaluation via a command-line option. */
export function selectCases(suite: string): IndexedCase[] {
  const selected = Object.entries(suites).filter(([key]) => suite === 'all' || suite === key);
  if (!selected.length) throw new Error('选择 --suite all、regression、challenge、holdout 或 audit。');
  return selected.flatMap(([name, cases]) =>
    cases.map((item, i) => ({ ...item, caseId: name + '/' + (i + 1) })));
}

/** Dry run the same two admission checks as the UI and the server. No
 * credentials or model calls, and no claims about model completion. */
export function preflight(cases: IndexedCase[]) {
  const blocked: { caseId: string; supported: boolean; reason: 'vocabulary' | 'validation' }[] = [];
  let validEligible = 0;
  let singleSkillEligible = 0;
  let singleSkillValid = 0;
  for (const { text, caseId, expected } of cases) {
    const supported = expected !== null;
    if (!cloudIntent(text).ok) {
      blocked.push({ caseId, supported, reason: 'vocabulary' });
      continue;
    }
    try {
      const normalized = checkInput(text);
      const { permitted } = constrain(normalized, parseRules(normalized));
      if (permitted.length === 1) {
        singleSkillEligible++;
        if (supported) singleSkillValid++;
      }
      if (supported) validEligible++;
    } catch (error) {
      if (!(error instanceof PlannerError) || error.status !== 422) throw error;
      blocked.push({ caseId, supported, reason: 'validation' });
    }
  }
  const eligible = cases.length - blocked.length;
  return {
    total: cases.length, eligible, validEligible, negativeEligible: eligible - validEligible,
    singleSkillEligible, singleSkillValid, maxRequests: 2 * eligible, blocked,
  };
}
