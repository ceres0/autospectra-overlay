import { expect, it } from 'vitest';
import { summarizeObservations, type Observation } from '../scripts/agentMetrics.ts';
import { agentReport } from '../scripts/agentReport.ts';

it('renders only the chosen modes, escapes all labels and separates a repaired success from a refusal', () => {
  const rows: Observation[] = [
    { index: 1, supported: true, verdict: 'completed', planningMs: 17, attempts: 2, modelCalls: 2, routedTo: 'ollama', measurementNote: '复用 <test>' },
    { index: 2, supported: false, verdict: 'correctRefusal', planningMs: 0, status: 422, modelCalls: 0 },
    { index: 3, supported: true, verdict: 'wrongPlan', planningMs: 18, attempts: 1, modelCalls: 1, mismatches: ['skill'] },
  ];
  const summary = summarizeObservations(rows);
  expect(summary).toMatchObject({ completed: 1, firstPass: 0, completedAfterRetry: 1, localRefusals: 1, passes: false });
  const html = agentReport('test', [
    { text: '<script>ignore</script>', expected: { skill: 'report', scope: 'full', align: false, minProminencePct: 0, minDistance: 0 } },
    { text: '拒绝', expected: null },
    { text: '检查', expected: { skill: 'inspect', scope: 'full', align: false, minProminencePct: 5, minDistance: 0 } },
  ], [{ mode: 'auto', model: '<b>demo</b>', modelCalls: 3, summary, observations: rows }]);
  expect(html).toContain('1 条需复核');
  expect(html).toContain('重试后完成 1 条');
  expect(html).toContain('&lt;script&gt;ignore');
  expect(html).not.toContain('<script>');
  expect(html).not.toContain('云端 API');
  expect(html).not.toContain('https://');
  expect(html).toContain('模型误接收率');
  expect(html).toContain('未测');
  expect(html).toContain('仅模型请求');
  expect(html).toContain('复用 &lt;test&gt;');
});
