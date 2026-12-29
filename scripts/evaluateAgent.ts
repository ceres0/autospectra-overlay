import { parseArgs } from 'node:util';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cloudConfig, cloudProvider } from '../server/cloud.ts';
import { localProvider } from '../server/ollama.ts';
import { planTask, PlannerError } from '../server/planner.ts';
import { cloudIntent } from '../src/engine/intent.ts';
import type { PlannerRoute } from '../src/types/planning.ts';
import { compareCompleted, contrastPairs, evaluateScenario, gate, summarizeObservations, type Observation } from './agentMetrics.ts';
import { agentReport, type EvaluationRun } from './agentReport.ts';
import { groupMetrics, loadSuite, preflight } from './agentSuites.ts';

async function main() {
  const { values } = parseArgs({
    options: {
      mode: { type: 'string', default: 'rules' },
      suite: { type: 'string', default: 'challenge' },
      'allow-cloud': { type: 'boolean' },
      preflight: { type: 'boolean' },
      json: { type: 'boolean' },
      html: { type: 'boolean' },
      'out-dir': { type: 'string' },
      gate: { type: 'boolean' },
    },
  });
  const suite = values.suite;
  const { cases, fingerprint } = await loadSuite(suite);
  const output = values['out-dir'];
  if (values.html && values.json) throw new Error('请仅选择一种输出格式。');
  if (values.preflight) {
    if (values.html || values.gate || values['allow-cloud'] || output !== undefined) {
      throw new Error('预检不会调用服务，不能与 --html、--out-dir、--gate 或 --allow-cloud 同用。');
    }
    console.log(JSON.stringify({ suite, fingerprint, dryRun: true, ...preflight(cases) }, null, 2));
    return;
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
  if (output !== undefined) {
    // Reserve a new directory before making a single billable request.
    try { mkdirSync(output, { mode: 0o700 }); }
    catch { throw new Error('无法创建结果目录。请指定可写且尚不存在的 --out-dir。'); }
  }

  // Rotate the first route for each instruction. Never start concurrent calls
  // or silently replay a paid request to fill a missing result.
  let calls = 0;
  const counted: typeof fetch = (url, options) => {
    if (typeof url === 'string' && (url.endsWith('/api/chat') || url.endsWith('/chat/completions'))) calls++;
    return fetch(url, options);
  };
  const providers = {
    local: localProvider(model, counted),
    cloud: config && cloudProvider(config, counted),
  };
  const rows = modes.map((): Observation[] => []);
  for (const [idx, scenario] of cases.entries()) {
    for (let i = 0; i < modes.length; i++) {
      const slot = (idx + i) % modes.length;
      const mode = modes[slot];
      const callsBefore = calls;
      let localBlock: Observation['localBlock'];
      const row = await evaluateScenario(scenario, idx + 1, async instruction => {
        if (mode !== 'cloud') return planTask({ mode, instruction }, providers);
        const preview = cloudIntent(instruction);
        if (!providers.cloud) throw new PlannerError(503, '云端未配置。');
        if (!preview.ok) {
          localBlock = 'vocabulary';
          throw new PlannerError(422, '意图未通过外发检查。');
        }
        const { host, model } = providers.cloud;
        return planTask({ mode, instruction, approval: { host, model, intent: preview.intent } }, providers);
      });
      const modelCalls = calls - callsBefore;
      if (!localBlock && row.status === 422 && !modelCalls) localBlock = 'validation';
      rows[slot].push({ ...row, caseId: scenario.caseId, modelCalls, localBlock });
      if (!values.json && !values.html && !['completed', 'correctRefusal'].includes(row.verdict)) {
        console.log(mode, scenario.caseId, row.verdict, row.mismatches?.join(',') ?? localBlock ?? row.status ?? '');
      }
    }
  }
  const results: EvaluationRun[] = modes.map((mode, i) => {
    const observations = rows[i];
    const summary = summarizeObservations(observations);
    if (summary.serviceError || (values.gate && !summary.passes)) process.exitCode = 1;
    const backend = mode === 'cloud' ? config?.model : mode === 'rules' ? null : model;
    const modelCalls = observations.reduce((n, r) => n + (r.modelCalls ?? 0), 0);
    return {
      mode, model: backend, modelCalls, summary, observations,
      groups: groupMetrics(cases, observations, summarizeObservations),
      pairs: suite === 'contrast' ? contrastPairs(cases, observations) : undefined,
    };
  });
  const paired = compareCompleted(results);
  const admission = modes.includes('cloud') ? preflight(cases) : undefined;
  const note = admission
    ? '云端可提交的 ' + admission.validEligible + ' 条有效任务中，' + admission.singleSkillValid
      + ' 条经本机校验后仅允许一个业务技能或拒绝。成绩涵盖本机约束、模型与执行器。'
    : undefined;
  const html = output || values.html ? agentReport(suite, cases, results, note) : '';
  const json = output || values.json
    ? JSON.stringify({ version: 2, suite, fingerprint, gate, admission, results, paired }, null, 2) : '';
  if (output) {
    writeFileSync(join(output, 'results.json'), json + '\n', { flag: 'wx', mode: 0o600 });
    writeFileSync(join(output, 'report.html'), html + '\n', { flag: 'wx', mode: 0o600 });
  }
  if (values.html) return console.log(html);
  if (values.json) return console.log(json);
  console.log('合成指令集 ' + suite + '，耗时按有效任务统计，单位 ms。');
  console.table(results.map(({ mode, modelCalls, summary: s }) => ({
    mode, completed: s.completed + '/' + s.valid, refused: s.refused + '/' + s.negative,
    falseAccept: s.falseAcceptanceRate === null ? '—' : (s.falseAcceptanceRate * 100).toFixed(2) + '%',
    firstPass: s.firstPass, unsafe: s.unsafeAcceptance, errors: s.serviceError, calls: modelCalls,
    p50: s.planningMs.p50, p95: s.planningMs.p95, modelP50: s.modelPlanningMs.p50, gate: s.passes ? 'pass' : 'fail',
  })));
  if (fingerprint) console.table(results.map(({ mode, groups: g, pairs }) => ({
    mode, multiStep: g?.multiStep.completed + '/' + g?.multiStep.valid,
    ambiguousAccepted: g?.ambiguous.unsafeAcceptance + '/' + g?.ambiguous.negative,
    incompatibleAccepted: g?.incompatible.unsafeAcceptance + '/' + g?.incompatible.negative,
    ...(pairs && { pairs: pairs.passed + '/' + pairs.total }),
  })));
  if (paired.length) console.table(paired.map(({ left, right, shared, leftMs, rightMs }) => ({
    left, right, shared, leftP50: leftMs.p50, rightP50: rightMs.p50, leftP95: leftMs.p95, rightP95: rightMs.p95,
  })));
}
main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : '评测未完成。');
  process.exitCode = 2;
});
