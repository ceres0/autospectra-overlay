import type { AnalysisPlan } from './analysis.ts';

export type PlannerMode = 'rules' | 'ollama' | 'cloud';
export type PlannerRoute = PlannerMode | 'auto';

export interface CloudApproval {
  host: string;
  /** New clients echo the model shown in the consent preview. */
  model?: string;
  intent: string;
}

export type PlanRequest =
  | { mode: 'rules' | 'ollama' | 'auto'; instruction: string }
  | { mode: 'cloud'; instruction: string; approval: CloudApproval };

export type AssistantRequest = PlanRequest | { mode: 'smart'; instruction: string };

export interface TokenUsage {
  input: number;
  output: number;
}

export interface PlanningReceipt {
  mode: PlannerMode;
  durationMs: number;
  attempts: number;
  usage?: TokenUsage;
  costUsd?: number;
}

export interface PlannedTask {
  plan: AnalysisPlan;
  receipt: PlanningReceipt;
}

export const plannerLabels = { rules: '规则模式', ollama: '本机 Ollama', cloud: '云端 API', auto: '本机自动' };

function natural(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function isReceipt(value: unknown): value is PlanningReceipt {
  if (!value || typeof value !== 'object' || !('mode' in value)
    || !['rules', 'ollama', 'cloud'].some(mode => mode === value.mode)
    || !('attempts' in value) || !natural(value.attempts)
    || !('durationMs' in value) || !natural(value.durationMs)) return false;
  if ('costUsd' in value && (typeof value.costUsd !== 'number' || !Number.isFinite(value.costUsd) || value.costUsd < 0)) return false;
  if ('usage' in value) {
    const usage = value.usage;
    return !!usage && typeof usage === 'object' && 'input' in usage && 'output' in usage
      && natural(usage.input) && natural(usage.output);
  }
  return true;
}
