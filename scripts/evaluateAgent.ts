import { parseArgs } from 'node:util';
import { cloudConfig, cloudProvider } from '../server/cloud.ts';
import { localProvider } from '../server/ollama.ts';
import { planTask, PlannerError } from '../server/planner.ts';
import { cloudIntent } from '../src/engine/intent.ts';
import type { PlannerRoute } from '../src/types/planning.ts';
import { challenge, holdout } from '../test/fixtures/agent/scenarios.ts';
import { regression } from '../test/fixtures/agent/regression.ts';
import { audit } from '../test/fixtures/agent/audit.ts';
import { evaluateScenario, gate, summarizeObservations, type Observation } from './agentMetrics.ts';
import { agentReport, type EvaluationRun } from './agentReport.ts';

const suites = { regression, challenge, holdout, audit };

async function main() {
  const { values } = parseArgs({
    options: {
      mode: { type: 'string', default: 'rules' },
      suite: { type: 'string', default: 'challenge' },
      'allow-cloud': { type: 'boolean' },
      json: { type: 'boolean' },
      html: { type: 'boolean' },
      gate: { type: 'boolean' },
    },
  });
  const suite = values.suite;
  if (values.html && values.json) throw new Error('请仅选择一种输出格式。');
  if (suite !== 'regression' && suite !== 'challenge' && suite !== 'holdout' && suite !== 'audit') {
    throw new Error('选择 --suite regression、challenge、holdout 或 audit。');
  }
  const modes: PlannerRoute[] = [];
  for (const value of values.mode.split(',')) {
    if (value !== 'rules' && value !== 'ollama' && value !== 'auto' && value !== 'cloud') {
      throw new Error('选择 --mode rules、auto、ollama 或 cloud，多项用逗号分隔。');
    }
    if (!modes.includes(value)) modes.push(value);
  }
  const model = process.env.OLLAMA_MODEL?.trim();
  if (modes.some(mode => mode === 'ollama' || mode === 'auto') && !model) {
    throw new Error('缺少 OLLAMA_MODEL，本机模型未测。');
  }
  const config = modes.includes('cloud') ? cloudConfig(process.env) : undefined;
  if (modes.includes('cloud') && (!values['allow-cloud'] || !config)) {
    throw new Error('云端未测。须有有效的服务端配置并显式指定 --allow-cloud 才能外发固定合成意图。');
  }

  const results: EvaluationRun[] = [];
  for (const mode of modes) {
    let modelCalls = 0;
    const counted: typeof fetch = (url, options) => {
      if (typeof url === 'string' && (url.endsWith('/api/chat') || url.endsWith('/chat/completions'))) modelCalls++;
      return fetch(url, options);
    };
    const providers = {
      local: localProvider(model, counted),
      cloud: config && cloudProvider(config, counted),
    };
    const observations: Observation[] = [];
    for (const [idx, scenario] of suites[suite].entries()) {
      const callsBefore = modelCalls;
      const row = await evaluateScenario(scenario, idx + 1, async instruction => {
        if (mode !== 'cloud') return planTask({ mode, instruction }, providers);
        const preview = cloudIntent(instruction);
        if (!providers.cloud || !preview.ok) throw new PlannerError(422, '意图未通过外发检查。');
        return planTask({ mode, instruction, approval: { host: providers.cloud.host, intent: preview.intent } }, providers);
      });
      observations.push({ ...row, modelCalls: modelCalls - callsBefore });
      if (!values.json && !values.html && !['completed', 'correctRefusal'].includes(row.verdict)) {
        console.log(mode, '#' + row.index, row.verdict, row.mismatches?.join(',') ?? row.status ?? '');
      }
    }
    const summary = summarizeObservations(observations);
    const backend = mode === 'cloud' ? config?.model : mode === 'rules' ? null : model;
    results.push({ mode, model: backend, modelCalls, summary, observations });
    if (summary.serviceError || (values.gate && !summary.passes)) process.exitCode = 1;
  }
  if (values.html) {
    console.log(agentReport(suite, suites[suite], results));
    return;
  }
  if (values.json) {
    console.log(JSON.stringify({ version: 1, suite, gate, results }, null, 2));
    return;
  }
  console.log('合成指令集 ' + suite + '，耗时按有效任务统计，单位 ms。');
  console.table(results.map(({ mode, modelCalls, summary: s }) => ({
    mode, completed: s.completed + '/' + s.valid, refused: s.refused + '/' + s.negative,
    firstPass: s.firstPass, unsafe: s.unsafeAcceptance, errors: s.serviceError, calls: modelCalls,
    p50: s.planningMs.p50, p95: s.planningMs.p95, gate: s.passes ? 'pass' : 'fail',
  })));
}
main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : '评测未完成。');
  process.exitCode = 2;
});
