import type { AnalysisPlan } from '../src/types/analysis.ts';
import type { PlannerMode, TokenUsage } from '../src/types/planning.ts';

export class PlannerError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'PlannerError';
    this.status = status;
  }
}

export function unsupported() {
  return new PlannerError(422, '无法确定完整分析步骤，请明确指定读取曲线、对齐、识别峰、积分或汇总。');
}

export function invalidPlan() {
  return new PlannerError(502, '模型计划与指令或工具契约不一致，请检查需求或手动设置。');
}

export interface Constraints {
  align: boolean;
  scope: AnalysisPlan['scope'];
  permitted: AnalysisPlan['skill'][];
  settings: Pick<AnalysisPlan, 'minDistance' | 'minProminencePct'>;
  selectionOnly?: boolean;
}

export interface Proposal {
  plan: AnalysisPlan;
  usage?: TokenUsage;
  costUsd?: number;
  attempts: number;
}

export interface ModelProvider {
  mode: Exclude<PlannerMode, 'rules'>;
  propose(text: string, constraints: Constraints, cancellation?: AbortSignal): Promise<Proposal>;
}

export function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function tokenUsage(input: unknown, output: unknown): TokenUsage | undefined {
  if (typeof input !== 'number' || !Number.isSafeInteger(input) || input < 0
    || typeof output !== 'number' || !Number.isSafeInteger(output) || output < 0) return;
  return { input, output };
}

export function requireDirectConnection() {
  const useProxy = process.env.NODE_USE_ENV_PROXY === '1' || process.execArgv.includes('--use-env-proxy')
    || process.env.NODE_OPTIONS?.includes('--use-env-proxy');
  if (useProxy && (process.env.HTTP_PROXY || process.env.http_proxy || process.env.HTTPS_PROXY || process.env.https_proxy)) {
    throw new PlannerError(503, '请关闭此服务的 Node 环境代理后再使用模型。');
  }
}

export function requestSignal(timeoutMs: number, cancellation?: AbortSignal) {
  const timeout = AbortSignal.timeout(timeoutMs);
  return cancellation ? AbortSignal.any([timeout, cancellation]) : timeout;
}
