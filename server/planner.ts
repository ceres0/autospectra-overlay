import { isAnalysisPlan, type AnalysisPlan } from '../src/types/analysis.ts';
import type { PlannedTask, PlanRequest } from '../src/types/planning.ts';
import { cloudIntent } from '../src/engine/intent.ts';
import { localProvider } from './ollama.ts';
import { checkInput, constrain } from './constraints.ts';
import { parseConversationalCommand, parseRules } from './rules.ts';
import { PlannerError, unsupported, invalidPlan, type Constraints, type ModelProvider } from './provider.ts';

export { PlannerError } from './provider.ts';

export interface Providers {
  local: ModelProvider;
  cloud?: { host: string; model: string; provider: ModelProvider };
}

function matchesIntent(plan: AnalysisPlan, constraints: Constraints) {
  return isAnalysisPlan(plan) && constraints.permitted.includes(plan.skill)
    && constraints.scope === plan.scope && constraints.align === plan.align
    && plan.minProminencePct === constraints.settings.minProminencePct
    && plan.minDistance === constraints.settings.minDistance;
}

export function compileIntent(instruction: string, auto: boolean) {
  const text = checkInput(instruction);
  const expected = parseRules(text);
  const constraints = constrain(text, expected);
  const direct = expected ?? (auto ? parseConversationalCommand(text) : undefined);
  return { constraints, direct: direct && matchesIntent(direct, constraints) ? direct : undefined };
}

export async function planTask(
  request: PlanRequest, providers: Providers, cancellation?: AbortSignal,
): Promise<PlannedTask> {
  const start = performance.now();
  const { instruction } = request;
  const { constraints, direct } = compileIntent(instruction, request.mode === 'auto');
  const mode = request.mode === 'auto' ? 'ollama' : request.mode;
  const duration = () => Math.round(performance.now() - start);
  if (mode === 'rules' || request.mode === 'auto') {
    if (direct) {
      return { plan: direct, receipt: { mode: 'rules', durationMs: duration(), attempts: 0 } };
    }
    if (mode === 'rules') throw unsupported();
  }

  let provider: ModelProvider;
  let message: string;
  if (request.mode === 'cloud') {
    if (!providers.cloud) throw new PlannerError(503, '云端未配置。请使用本机模型或规则模式。');
    const preview = cloudIntent(instruction);
    if (!preview.ok) throw new PlannerError(422, preview.error);
    if (request.approval?.host !== providers.cloud.host || request.approval.intent !== preview.intent
      || (request.approval.model !== undefined && request.approval.model !== providers.cloud.model)) {
      throw new PlannerError(403, '请重新核对并确认本次云端请求。');
    }
    provider = providers.cloud.provider;
    message = preview.intent;
  } else if (mode === 'ollama') {
    provider = providers.local;
    // The auto route owns numeric settings, scope and alignment locally.
    constraints.selectionOnly = request.mode === 'auto';
    message = instruction;
  } else throw new PlannerError(400, '解析模式无效。');

  if (provider.mode !== mode) throw new PlannerError(503, '规划服务与所选模式不符。');
  const { plan, usage, attempts, costUsd } = await provider.propose(message, constraints, cancellation);
  if (!matchesIntent(plan, constraints)) throw invalidPlan();
  return { plan, receipt: { mode, durationMs: duration(), attempts, usage, costUsd } };
}

// Preserve the original local-only command and test entry point.
export async function planInstruction(
  instruction: string, mode: 'rules' | 'ollama', model: string | undefined, cancellation?: AbortSignal,
): Promise<AnalysisPlan> {
  const { plan } = await planTask({ mode, instruction }, { local: localProvider(model) }, cancellation);
  return plan;
}
