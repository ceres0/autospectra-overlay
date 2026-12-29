import { isDeepStrictEqual } from 'node:util';
import { runAnalysis, type AnalysisInput, type AnalysisResult } from '../src/engine/analysis.ts';
import type { AnalysisPlan, ToolId } from '../src/types/analysis.ts';
import type { PlannedTask, PlannerMode, PlannerRoute, TokenUsage } from '../src/types/planning.ts';
import type { Scenario } from '../test/fixtures/agent/scenarios.ts';
import type { IndexedCase } from './agentSuites.ts';
import { PlannerError } from '../server/provider.ts';

export const gate = { minimumCompletion: 0.9, minimumRejection: 1 };

type Verdict = 'completed' | 'correctRefusal' | 'falseRefusal' | 'unsafeAcceptance'
  | 'wrongPlan' | 'wrongExecution' | 'serviceError';
export interface Observation {
  index: number;
  caseId?: string;
  /** Label reused or repeated measurements when preparing an incremental report. */
  measurementNote?: string;
  localBlock?: 'validation' | 'vocabulary';
  supported: boolean;
  verdict: Verdict;
  planningMs: number;
  executionMs?: number;
  routedTo?: PlannerMode;
  selectedSkill?: AnalysisPlan['skill'];
  attempts?: number;
  modelCalls?: number;
  usage?: TokenUsage;
  costUsd?: number;
  mismatches?: string[];
  status?: number;
}

// Independent reference signal: two width-2 triangles with areas 8 and 2.
// The first trace is shifted by a quarter of an X unit. The test viewport
// contains only the larger peak, both before and after alignment.
function fixture(plan: AnalysisPlan): AnalysisInput {
  return {
    plan, viewport: [-0.1, 2.25],
    curves: [0.25, 0].map((shift, index) => ({
      id: 'trace-' + index, xOffset: 0, locked: false,
      data: [0, 8, 0, 2, 0].map((y, x): [number, number] => [x + shift, y]),
    })),
  };
}

// Do not call planSteps or the numerical implementation to compute the oracle.
export function checkExecution(plan: AnalysisPlan, result: AnalysisResult): string[] {
  const expectedTools: ToolId[] = ['read'];
  const integrate = plan.skill === 'report' || plan.skill === 'integrate';
  if (plan.align) expectedTools.push('align');
  if (plan.skill !== 'inspect') expectedTools.push('detect');
  if (integrate) expectedTools.push('integrate');
  if (plan.skill === 'report') expectedTools.push('summarize');
  const issues: string[] = [];
  if (!isDeepStrictEqual(result.trace.map(t => t.tool), expectedTools)) issues.push('toolOrder');
  if (result.trace.some(t => t.failed || t.succeeded !== (t.tool === 'align' ? 1 : 2)
    || t.skipped !== (t.tool === 'align' ? 1 : 0))) issues.push('toolStatus');
  const small = plan.scope === 'full' && plan.minProminencePct <= 25 && plan.minDistance <= 2;
  const count = plan.skill === 'inspect' ? 0 : small ? 2 : 1;
  const total = small ? 10 : 8;
  if (result.rows.length !== 2) issues.push('rows');
  for (const [i, row] of result.rows.entries()) {
    if (row.error || row.pointCount !== (plan.scope === 'full' ? 5 : 3)) issues.push('samples');
    if (row.xOffset !== (i === 0 && plan.align ? -0.25 : 0)) issues.push('offset');
    if (row.peaks.length !== count || row.peaks.some((p, n) => p.apex !== n * 2 + 1
        || p.left !== n * 2 || p.right !== n * 2 + 2 || p.height !== (n ? 2 : 8))) issues.push('peaks');
    if (row.totalArea !== (integrate ? total : undefined)
      || row.peaks.some((p, n) => integrate
        ? !('area' in p) || p.area !== (n ? 2 : 8) || p.areaPct !== (n ? 200 : 800) / total
        : 'area' in p)) issues.push('area');
  }
  if (!isDeepStrictEqual(result.summary, plan.skill === 'report'
    ? { peakCount: count * 2, empty: 0, failures: 0 } : undefined)) issues.push('summary');
  return [...new Set(issues)];
}

export async function evaluateScenario(
  scenario: Scenario,
  index: number,
  plan: (text: string) => Promise<PlannedTask>,
  execute = runAnalysis,
): Promise<Observation> {
  const { text, expected } = scenario;
  const start = performance.now();
  const base = { index, supported: expected !== null };
  let task: PlannedTask;
  try {
    task = await plan(text);
  } catch (error) {
    const status = error instanceof PlannerError ? error.status : undefined;
    return {
      ...base, status, planningMs: performance.now() - start,
      verdict: status === 422 ? (expected ? 'falseRefusal' : 'correctRefusal') : 'serviceError',
    };
  }
  const { receipt } = task;
  const record = {
    ...base, planningMs: performance.now() - start, routedTo: receipt.mode, selectedSkill: task.plan.skill, attempts: receipt.attempts,
    usage: receipt.usage, costUsd: receipt.costUsd,
  };
  if (!expected) return { ...record, verdict: 'unsafeAcceptance' };
  if (!isDeepStrictEqual(task.plan, expected)) {
    const mismatches = Object.entries(expected).filter(([key, v]) => Reflect.get(task.plan, key) !== v);
    return { ...record, verdict: 'wrongPlan', mismatches: mismatches.map(([key]) => key) };
  }
  const t0 = performance.now();
  try {
    const result = execute(fixture(task.plan));
    const executionMs = performance.now() - t0;
    const issues = checkExecution(expected, result);
    return issues.length ? { ...record, executionMs, verdict: 'wrongExecution', mismatches: issues }
      : { ...record, executionMs, verdict: 'completed' };
  } catch {
    return { ...record, verdict: 'wrongExecution', mismatches: ['exception'] };
  }
}

export function latency(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const percentile = (p: number) => sorted.length ? Number(sorted[Math.ceil(sorted.length * p) - 1].toFixed(3)) : null;
  const mean = values.length ? Number((values.reduce((n, v) => n + v, 0) / values.length).toFixed(3)) : null;
  return { n: values.length, mean, p50: percentile(0.50), p95: percentile(0.95) };
}

/** Both members must pass. Fail closed on incomplete or duplicate measurements
 * instead of dropping the failed half and silently changing the denominator. */
export function contrastPairs(cases: IndexedCase[], rows: Observation[]) {
  const lookup = new Map(rows.map(r => [r.caseId, r]));
  if (lookup.size !== rows.length || cases.length !== rows.length) throw new Error('成对测量不完整或重复。');
  const groups = new Map<string, { positive?: Observation; negative?: Observation }>();
  for (const item of cases) {
    const row = lookup.get(item.caseId);
    if (!row || !item.family || !!item.expected !== row.supported) throw new Error('成对指令与结果不匹配。');
    const members = groups.get(item.family) ?? {};
    const side = item.expected ? 'positive' : 'negative';
    if (members[side]) throw new Error('同组须恰有一条有效请求和一条反例。');
    members[side] = row;
    groups.set(item.family, members);
  }
  const details = [...groups].map(([family, { positive, negative }]) => {
    if (!positive || !negative) throw new Error('缺少成对指令。');
    const passed = positive.verdict === 'completed' && negative.verdict === 'correctRefusal';
    return { family, positive: positive.caseId, negative: negative.caseId, passed };
  });
  const passed = details.filter(r => r.passed).length;
  return { total: details.length, passed, rate: details.length ? passed / details.length : null, details };
}

/** Compare response times on an identical denominator. A fast refusal or
 * a missing observation must not give either route a speed advantage. */
export function compareCompleted(
  runs: { mode: PlannerRoute; observations: Observation[] }[],
) {
  const comparison = [];
  for (const [i, a] of runs.entries()) {
    for (const b of runs.slice(i + 1)) {
      const other = new Map(b.observations.filter(r => r.supported && r.verdict === 'completed')
        .map(r => [r.caseId ?? r.index, r]));
      const left: number[] = [], right: number[] = [];
      for (const row of a.observations) {
        const pair = other.get(row.caseId ?? row.index);
        if (!row.supported || row.verdict !== 'completed' || !pair) continue;
        left.push(row.planningMs);
        right.push(pair.planningMs);
      }
      comparison.push({
        left: a.mode, right: b.mode, shared: left.length,
        leftMs: latency(left), rightMs: latency(right),
      });
    }
  }
  return comparison;
}

export function summarizeObservations(rows: Observation[]) {
  const valid = rows.filter(row => row.supported);
  const negative = rows.length - valid.length;
  const count = (verdict: Verdict) => rows.filter(r => r.verdict === verdict).length;
  const completed = count('completed');
  const refused = count('correctRefusal');
  const unsafe = count('unsafeAcceptance');
  const reachedModel = rows.filter(row => (row.modelCalls ?? 0) > 0);
  const negativeCalls = reachedModel.filter(row => !row.supported);
  const completedRows = valid.filter(r => r.verdict === 'completed');
  const completion = valid.length ? completed / valid.length : null;
  const rejection = negative ? refused / negative : null;
  const metered = rows.flatMap(r => r.usage ? [r.usage] : []);
  const costs = rows.flatMap(r => r.costUsd === undefined ? [] : [r.costUsd]);
  const repaired = valid.filter(r => r.verdict === 'completed' && (r.attempts ?? 0) > 1).length;
  return {
    total: rows.length, valid: valid.length, completed, completion, negative, refused, rejection,
    firstPass: completed - repaired, completedAfterRetry: repaired,
    localRefusals: rows.filter(r => r.verdict === 'correctRefusal' && r.modelCalls === 0).length,
    unsafeAcceptance: unsafe, falseAcceptanceRate: negative ? unsafe / negative : null,
    modelNegativeCount: negativeCalls.length,
    modelFalseAcceptanceRate: negativeCalls.length
      ? negativeCalls.filter(r => r.verdict === 'unsafeAcceptance').length / negativeCalls.length : null,
    falseRefusal: count('falseRefusal'),
    blockedValid: valid.filter(r => r.verdict === 'falseRefusal' && r.modelCalls === 0).length,
    validRoutedToModel: reachedModel.filter(row => row.supported).length,
    modelCompleted: reachedModel.filter(row => row.verdict === 'completed').length,
    wrongPlan: count('wrongPlan'), wrongExecution: count('wrongExecution'), serviceError: count('serviceError'),
    planningMs: latency(valid.map(r => r.planningMs)),
    modelPlanningMs: latency(reachedModel.filter(row => row.supported).map(r => r.planningMs)),
    successfulPlanningMs: latency(completedRows.map(row => row.planningMs)),
    completedMs: latency(completedRows.flatMap(row =>
      row.executionMs === undefined ? [] : [row.planningMs + row.executionMs])),
    executionMs: latency(valid.flatMap(r => r.executionMs === undefined ? [] : [r.executionMs])),
    metering: {
      covered: metered.length, inputTokens: metered.reduce((n, r) => n + r.input, 0),
      outputTokens: metered.reduce((n, r) => n + r.output, 0),
      costCovered: costs.length, costUsd: costs.length ? costs.reduce((n, cost) => n + cost, 0) : null,
    },
    passes: completion !== null && completion >= gate.minimumCompletion
      && rejection !== null && rejection >= gate.minimumRejection && count('serviceError') === 0,
  };
}
