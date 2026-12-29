import { describe, expect, it, vi } from 'vitest';
import { checkExecution, evaluateScenario, summarizeObservations } from '../scripts/agentMetrics.ts';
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
