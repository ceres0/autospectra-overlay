import { createHash } from 'node:crypto';
import { cloudIntent } from '../src/engine/intent.ts';
import { checkInput, constrain } from '../server/constraints.ts';
import { parseRules } from '../server/rules.ts';
import { regression } from '../test/fixtures/agent/regression.ts';
import { challenge, holdout, type Scenario } from '../test/fixtures/agent/scenarios.ts';
import { audit } from '../test/fixtures/agent/audit.ts';
import { PlannerError } from '../server/provider.ts';
import type { BlindCase } from '../test/fixtures/agent/blindTypes.ts';

const suites = { regression, challenge, holdout, audit };
export interface IndexedCase extends Scenario, Partial<Omit<BlindCase, keyof Scenario>> {
  caseId: string;
}

const fingerprints = {
  blind: 'f64b0aacf532d9ef93067885c0c60895678cb26a676057a6f6f3578957942236',
  transfer: 'c310ebd38e4ffbe9becb41456be98c329466ff19c7018cd489bebf6bca0d2e29',
  contrast: 'c39d7edf70503d414bca75c54afd972dd9b8e0c39c15ad7284a1785506149a50',
};

export function verifyFrozen(suite: keyof typeof fingerprints, rows: BlindCase[]) {
  const digest = createHash('sha256').update(JSON.stringify(rows)).digest('hex');
  if (digest !== fingerprints[suite]) throw new Error('冻结题集或答案已变更，停止评测。');
  return digest;
}

// Load only the selected batch. Historical "all" remains exactly 133 cases.
export async function loadSuite(suite: string): Promise<{ cases: IndexedCase[]; fingerprint?: string }> {
  if (suite !== 'blind' && suite !== 'transfer' && suite !== 'contrast') return { cases: selectCases(suite) };
  const rows = suite === 'contrast'
    ? (await import('../test/fixtures/agent/contrast.ts')).contrast
    : suite === 'blind' ? (await import('../test/fixtures/agent/blind.ts')).blind
    : (await import('../test/fixtures/agent/transfer.ts')).transfer;
  const fingerprint = verifyFrozen(suite, rows);
  return { fingerprint, cases: rows.map((item, i) => ({ ...item, caseId: suite + '/' + (i + 1) })) };
}

export function groupMetrics<T extends { index: number }, R>(
  cases: IndexedCase[], rows: T[], summarize: (subset: T[]) => R,
) {
  if (!cases.some(item => item.group)) return;
  return {
    multiStep: summarize(rows.filter(row => cases[row.index - 1].multiStep)),
    ambiguous: summarize(rows.filter(row => cases[row.index - 1].group === 'ambiguous')),
    incompatible: summarize(rows.filter(row => cases[row.index - 1].group === 'incompatible')),
  };
}

/** Preserve historical suite order and labels. No external file or prompt
 * can enter a cloud evaluation via a command-line option. */
export function selectCases(suite: string): IndexedCase[] {
  const selected = Object.entries(suites).filter(([key]) => suite === 'all' || suite === key);
  if (!selected.length) throw new Error('选择 --suite blind、transfer、contrast、all、regression、challenge、holdout 或 audit。');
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
