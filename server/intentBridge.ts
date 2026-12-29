// Private, line-oriented adapter. No network, files, environment secrets or execution.
import { createInterface } from 'node:readline';
import { cloudIntent } from '../src/engine/intent.ts';
import { isSkill } from '../src/types/analysis.ts';
import { compileIntent, PlannerError } from './planner.ts';
import { object } from './provider.ts';
import { localSpec } from './ollama.ts';
import { cloudSpec } from './cloud.ts';

function compile(input: unknown) {
  if (!object(input) || typeof input.instruction !== 'string') throw new PlannerError(400, '请检查分析指令。');
  const { instruction, mode, previous } = input;
  const automatic = mode === 'smart' || mode === 'auto';
  const { constraints, direct } = compileIntent(instruction, automatic);
  const preview = cloudIntent(instruction);
  return {
    constraints, direct,
    intent: preview.ok ? preview.intent : undefined,
    cloud: preview.ok && mode === 'cloud' ? cloudSpec(preview.intent, constraints) : undefined,
    local: ['ollama', 'auto'].includes(String(mode))
      ? localSpec({ ...constraints, selectionOnly: automatic }, isSkill(previous) ? previous : undefined)
      : undefined,
  };
}
for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  try {
    const input: unknown = JSON.parse(line);
    process.stdout.write(JSON.stringify(compile(input)) + '\n');
  } catch (e) {
    const fault = e instanceof PlannerError ? e : new PlannerError(400, '请求格式无效。');
    process.stdout.write(JSON.stringify({ status: fault.status, error: fault.message }) + '\n');
  }
}
