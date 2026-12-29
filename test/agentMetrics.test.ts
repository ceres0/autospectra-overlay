import { describe, expect, it, vi } from 'vitest';
import { checkExecution, compareCompleted, evaluateScenario, summarizeObservations, type Observation } from '../scripts/agentMetrics.ts';
import { preflight, selectCases } from '../scripts/agentSuites.ts';
import { runAnalysis } from '../src/engine/analysis.ts';
import { defaultPlan, type AnalysisPlan } from '../src/types/analysis.ts';
import type { PlannedTask } from '../src/types/planning.ts';
import { PlannerError } from '../server/provider.ts';
import { challenge, holdout } from './fixtures/agent/scenarios.ts';
import { regression } from './fixtures/agent/regression.ts';
import { audit } from './fixtures/agent/audit.ts';

const read = { text: '读取曲线概况', expected: { ...defaultPlan, skill: 'inspect' } satisfies AnalysisPlan };
const unsupported = { text: '发送数据', expected: null };
const returns = (plan: AnalysisPlan) => async (): Promise<PlannedTask> => ({
  plan, receipt: { mode: 'rules', durationMs: 0, attempts: 0 },
});
const fails = (status: number) => async () => { throw new PlannerError(status, 'test'); };

describe('end-to-end planner scoring', () => {
  it('selects the exact 133 cases without changing original labels or order', () => {
    const all = selectCases('all');
    expect(all).toHaveLength(133);
    expect(all.map(({ text, expected }) => ({ text, expected }))).toEqual([...regression, ...challenge, ...holdout, ...audit]);
    expect(all.filter(s => s.expected)).toHaveLength(91);
    expect([0, 17, 51, 93, 132].map(i => all[i].caseId)).toEqual([
      'regression/1', 'challenge/1', 'holdout/1', 'audit/1', 'audit/40',
    ]);
    expect(() => selectCases('__proto__')).toThrow();
    expect(() => selectCases('../private')).toThrow();
  });

  it('preflights cloud admission locally, never reading labels to authorize a request', () => {
    const all = selectCases('all');
    expect(preflight(all)).toMatchObject({
      total: 133, eligible: 91, validEligible: 91, negativeEligible: 0, maxRequests: 182,
      singleSkillEligible: 87, singleSkillValid: 87,
    });
    const reversed = all.map(row => ({ ...row, expected: row.expected ? null : defaultPlan }));
    expect(preflight(reversed)).toMatchObject({
      eligible: 91, validEligible: 0, negativeEligible: 91, singleSkillEligible: 87, singleSkillValid: 0,
    });
  });

  it('separates workflow mistakes from model-level refusal and service availability', () => {
    const rows: Observation[] = [
      { index: 1, supported: false, verdict: 'correctRefusal', planningMs: 1, modelCalls: 0 },
      { index: 2, supported: false, verdict: 'unsafeAcceptance', planningMs: 20, modelCalls: 1 },
      { index: 3, supported: false, verdict: 'serviceError', planningMs: 400, modelCalls: 1 },
      { index: 4, supported: false, verdict: 'correctRefusal', planningMs: 12, modelCalls: 1 },
      { index: 5, supported: true, verdict: 'falseRefusal', planningMs: 0, modelCalls: 0 },
      { index: 6, supported: true, verdict: 'completed', planningMs: 100, modelCalls: 1, executionMs: 3 },
    ];
    expect(summarizeObservations(rows)).toMatchObject({
      falseAcceptanceRate: 0.25, rejection: 0.5, modelNegativeCount: 3, modelFalseAcceptanceRate: 1 / 3,
      completion: 0.5, blockedValid: 1, localRefusals: 1, modelCompleted: 1, validRoutedToModel: 1,
      planningMs: { n: 2, p50: 0, p95: 100, mean: 50 }, modelPlanningMs: { n: 1, mean: 100 },
      completedMs: { n: 1, p50: 103 }, executionMs: { n: 1, p50: 3 },
    });
    expect(summarizeObservations([rows[0]])).toMatchObject({ modelFalseAcceptanceRate: null, falseAcceptanceRate: 0 });
    expect(summarizeObservations([rows[5]])).toMatchObject({ falseAcceptanceRate: null, modelFalseAcceptanceRate: null });
  });

  it('pairs only jointly completed prompts by stable ID, independent of row order', () => {
    const rows: Observation[] = [
      { index: 1, caseId: 'a/1', supported: true, verdict: 'completed', planningMs: 101 },
      { index: 2, caseId: 'a/2', supported: true, verdict: 'completed', planningMs: 202 },
      { index: 3, caseId: 'a/3', supported: true, verdict: 'serviceError', planningMs: 300 },
    ];
    const other: Observation[] = [
      { ...rows[2], verdict: 'completed' }, { ...rows[1], index: 1, planningMs: 20 }, { ...rows[0], verdict: 'falseRefusal' },
    ];
    const pairs = compareCompleted([{ mode: 'auto', observations: rows }, { mode: 'cloud', observations: other }]);
    expect(pairs).toMatchObject([{ shared: 1, leftMs: { p50: 202 }, rightMs: { p50: 20 } }]);
  });

  it('keeps development, challenge and held-out prompts disjoint and checks each reference execution', async () => {
    const all = [...regression, ...challenge, ...holdout, ...audit];
    expect(new Set(all.map(s => s.text)).size).toBe(all.length);
    expect([challenge.length, holdout.length]).toEqual([34, 42]);
    for (const scenario of all) {
      if (!scenario.expected) continue;
      expect((await evaluateScenario(scenario, 1, returns(scenario.expected))).verdict).toBe('completed');
    }
  });

  it('never executes a wrong plan or an unsupported request and distinguishes availability from refusal', async () => {
    const execute = vi.fn(runAnalysis);
    expect(await evaluateScenario(read, 1, returns(defaultPlan), execute)).toMatchObject({ verdict: 'wrongPlan', mismatches: ['skill'] });
    expect(await evaluateScenario(unsupported, 2, returns(defaultPlan), execute)).toMatchObject({ verdict: 'unsafeAcceptance' });
    expect((await evaluateScenario(unsupported, 3, fails(422))).verdict).toBe('correctRefusal');
    expect((await evaluateScenario(read, 4, fails(422))).verdict).toBe('falseRefusal');
    for (const status of [401, 429, 502, 503, 504]) {
      expect((await evaluateScenario(unsupported, 5, fails(status))).verdict).toBe('serviceError');
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it('detects corrupt areas, tool omissions and failed executions independently of matching parameters', async () => {
    const task = { text: '积分并汇总', expected: defaultPlan };
    const observation = await evaluateScenario(task, 1, returns(defaultPlan), input => {
      const result = runAnalysis(input);
      result.rows[0].totalArea = 7;
      result.trace.shift();
      expect(checkExecution(defaultPlan, result)).toEqual(['toolOrder', 'area']);
      return result;
    });
    expect(observation.verdict).toBe('wrongExecution');
    const failure = await evaluateScenario(task, 2, returns(defaultPlan), () => { throw new Error('private detail'); });
    expect(failure.verdict).toBe('wrongExecution');
    expect(JSON.stringify(failure)).not.toContain('private detail');
  });

  it('counts only supported requests toward task completion and includes service failures in denominators', () => {
    const result = summarizeObservations([
      { index: 1, supported: true, verdict: 'completed', planningMs: 200, executionMs: 10 },
      { index: 2, supported: true, verdict: 'serviceError', planningMs: 900 },
      { index: 3, supported: false, verdict: 'correctRefusal', planningMs: 0 },
      { index: 4, supported: false, verdict: 'serviceError', planningMs: 0 },
    ]);
    expect(result).toMatchObject({
      passes: false, completion: 0.5, rejection: 0.5, serviceError: 2,
      planningMs: { n: 2, p50: 200, p95: 900 }, executionMs: { n: 1, p50: 10, p95: 10 },
    });
    expect(summarizeObservations([])).toMatchObject({ completion: null, rejection: null, passes: false });
  });
});
