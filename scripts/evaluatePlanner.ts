import { isDeepStrictEqual } from 'node:util';
import { planInstruction, PlannerError } from '../server/planner.ts';
import type { AnalysisPlan } from '../src/types/analysis.ts';
import { regression } from '../test/fixtures/agent/regression.ts';

// Small, public smoke suite for a real local model. Never read workspace curves or prompts.
const model = process.env.OLLAMA_MODEL;
if (!model) {
  console.error('请指定 OLLAMA_MODEL 并启动本机 Ollama。');
  process.exit(1);
}

let passed = 0;
for (const { text, expected } of regression) {
  let actual: AnalysisPlan | null | string;
  try {
    actual = await planInstruction(text, 'ollama', model);
  } catch (error) {
    actual = error instanceof PlannerError && error.status === 422 ? null : '服务错误或计划冲突';
  }
  const ok = isDeepStrictEqual(expected, actual);
  if (ok) passed++;
  console.log(JSON.stringify({ text, expected, actual, ok }));
}
console.log(model + ' 规划样例通过 ' + passed + '/' + regression.length);
if (passed !== regression.length) process.exitCode = 1;
