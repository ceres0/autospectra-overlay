import { parseArgs } from 'node:util';
import { cloudConfig } from '../server/cloud.ts';
import { groupMetrics, loadSuite, preflight } from './agentSuites.ts';
import { frozenSelection, observeChoice, summarizeChoices, type ChoiceRow, type ChoiceMode } from './selection.ts';

async function main() {
  const { values } = parseArgs({ options: {
    suite: { type: 'string', default: 'blind' }, mode: { type: 'string', default: 'ollama' },
    preflight: { type: 'boolean' }, json: { type: 'boolean' }, 'allow-cloud': { type: 'boolean' },
    frozen: { type: 'boolean' },
  } });
  const suite = values.suite;
  if (suite !== 'blind' && suite !== 'transfer') throw new Error('仅支持冻结的 blind 或 transfer 合成题。');
  const { cases, fingerprint } = await loadSuite(suite);
  const frozen = values.frozen ? await frozenSelection(suite) : undefined;
  const admission = frozen?.admission ?? preflight(cases);
  if (values.preflight) {
    if (values['allow-cloud']) throw new Error('预检不能授权模型调用。');
    console.log(JSON.stringify({ dryRun: true, suite, fingerprint, admission }, null, 2));
    return;
  }
  const modes: ChoiceMode[] = [];
  for (const mode of values.mode.split(',')) {
    if (mode !== 'ollama' && mode !== 'cloud') throw new Error('选择 --mode ollama、cloud 或 ollama,cloud。');
    if (!modes.includes(mode)) modes.push(mode);
  }
  const localModel = process.env.OLLAMA_MODEL?.trim();
  if (modes.includes('ollama') && !localModel) throw new Error('缺少本机模型 OLLAMA_MODEL。');
  const cloud = modes.includes('cloud') && values['allow-cloud'] ? cloudConfig(process.env) : undefined;
  if (modes.includes('cloud') && !cloud) throw new Error('真实云端评测需要服务端配置和 --allow-cloud。');
  const rows = modes.map((): (ChoiceRow & { caseId: string })[] => []);
  for (const [index, item] of cases.entries()) {
    for (let n = 0; n < modes.length; n++) {
      const k = (index + n) % modes.length;
      const options = { localModel, cloud };
      const row = frozen
        ? await frozen.observe(index + 1, modes[k], options)
        : await observeChoice(item, index + 1, modes[k], options);
      rows[k].push({ ...row, caseId: item.caseId });
    }
  }
  const results = modes.map((mode, index) => {
    const observations = rows[index];
    const summary = summarizeChoices(observations);
    if (summary.invalidReply || summary.serviceError || !summary.eligible) process.exitCode = 1;
    return {
      mode, model: mode === 'cloud' ? cloud?.model : localModel, summary, observations,
      groups: groupMetrics(cases, observations, summarizeChoices),
    };
  });
  if (values.json) {
    console.log(JSON.stringify({ version: 1, task: 'selection-only', suite, fingerprint, admission, results }, null, 2));
    return;
  }
  console.log(frozen ? '按 46196a0 的固定合成意图测量。' : '按当前准入条件测量。');
  console.log('同一外发意图与完整技能菜单。只评选择，不执行工具。未准入的指令不计入成绩。');
  for (const { mode, summary: s, groups } of results) {
    console.table([{
      mode, eligible: s.eligible, skipped: s.skipped, correct: s.correct + '/' + s.valid,
      unsafe: s.unsafeAcceptance + '/' + s.negative, declined: s.refused, invalid: s.invalidReply,
      errors: s.serviceError, calls: s.modelCalls, validP50ms: s.validMs.p50, validP95ms: s.validMs.p95,
      multiStep: groups?.multiStep.correct + '/' + groups?.multiStep.valid,
      ambiguousAccepted: groups?.ambiguous.unsafeAcceptance + '/' + groups?.ambiguous.negative,
      incompatibleAccepted: groups?.incompatible.unsafeAcceptance + '/' + groups?.incompatible.negative,
    }]);
    console.table(s.confusion.map(({ target, total, counts, errors }) => ({ target, total, ...counts, errors })));
  }
}
main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : '选择评测未完成。');
  process.exitCode = 2;
});
