import { isAnalysisPlan, type AnalysisPlan } from '@/types/analysis';
import { isReceipt, type PlannedTask, type AssistantRequest } from '@/types/planning';

export function hasAgentService(): boolean {
  return !!assistantMode() && document.querySelector('meta[name="autospectra-assistant"]')
    ?.getAttribute('data-agent-service') === 'v2';
}

export class RouteAdvice extends Error {
  readonly route: 'cloud' | 'auto' | 'rules';
  constructor(message: string, route: 'cloud' | 'auto' | 'rules') {
    super(message);
    this.route = route;
  }
}

export function assistantMode(): 'rules' | 'ollama' | undefined {
  if (typeof window === 'undefined' || window.location.protocol !== 'http:'
    || window.location.hostname !== '127.0.0.1' || '__TAURI_INTERNALS__' in window) return;
  const mode = document.querySelector('meta[name="autospectra-assistant"]')?.getAttribute('content');
  if (mode === 'rules' || mode === 'ollama') return mode;
}

export function configuredCloudHost() {
  if (!assistantMode()) return;
  return document.querySelector('meta[name="autospectra-assistant"]')?.getAttribute('data-cloud-host') || undefined;
}

export function configuredCloudModel() {
  if (!assistantMode()) return;
  const encoded = document.querySelector('meta[name="autospectra-assistant"]')?.getAttribute('data-cloud-model');
  if (encoded) return decodeURIComponent(encoded);
}

interface SavedMethod {
  id: number;
  createdAt: number;
  plan: AnalysisPlan;
}

function isMethod(value: unknown): value is SavedMethod {
  return !!value && typeof value === 'object'
    && 'plan' in value && isAnalysisPlan(value.plan)
    && 'id' in value && Number.isSafeInteger(value.id)
    && 'createdAt' in value && Number.isSafeInteger(value.createdAt);
}

async function call(path: string, method: 'GET' | 'POST' | 'DELETE', body?: object, signal?: AbortSignal) {
  if (!assistantMode()) throw new Error('请在本机助手中使用此功能。');
  let response: Response;
  try {
    const timeout = AbortSignal.timeout(path === 'plan' ? 95_000 : 5_000);
    response = await fetch('/api/v1/' + path, {
      method, mode: 'same-origin', credentials: 'omit', redirect: 'error',
      referrerPolicy: 'no-referrer', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error('本机服务未响应，请检查服务或使用手动分析。');
  }
  if (response.status === 204) return;
  const data: unknown = await response.json().catch(() => null);
  if (!data || typeof data !== 'object') throw new Error('本机服务返回格式异常。');
  if (!response.ok) {
    const message = 'error' in data && typeof data.error === 'string' ? data.error : '请求失败。';
    if (path === 'plan' && 'recommend' in data &&
      (data.recommend === 'cloud' || data.recommend === 'auto' || data.recommend === 'rules')) {
      throw new RouteAdvice(message, data.recommend);
    }
    throw new Error(message);
  }
  if (path === 'plan') {
    const encoded = response.headers.get('X-Analysis-Receipt');
    if (!encoded) return;
    try {
      const receipt: unknown = JSON.parse(encoded);
      return { ...data, receipt };
    } catch { return; }
  }
  return data;
}

export async function generatePlan(request: AssistantRequest, signal: AbortSignal): Promise<PlannedTask> {
  const data = await call('plan', 'POST', request, signal);
  if (!data || !('mode' in data) || data.mode !== request.mode || !('plan' in data) || !isAnalysisPlan(data.plan)
    || !('receipt' in data) || !isReceipt(data.receipt)
    || (request.mode === 'smart' ? data.receipt.mode !== 'rules'
      : request.mode === 'auto' ? data.receipt.mode === 'cloud' : data.receipt.mode !== request.mode)) {
    throw new Error('收到无效计划，请检查服务配置。');
  }
  return { plan: data.plan, receipt: data.receipt };
}

export async function loadMethods(): Promise<SavedMethod[]> {
  const data = await call('methods', 'GET');
  if (!data || !('methods' in data) || !Array.isArray(data.methods) || !data.methods.every(isMethod)) {
    throw new Error('无法读取已存方法。');
  }
  return data.methods;
}

export async function saveMethod(plan: AnalysisPlan) {
  if (!isAnalysisPlan(plan)) throw new Error('请检查分析参数。');
  const data = await call('methods', 'POST', plan);
  if (!data || !('method' in data) || !isMethod(data.method)) throw new Error('无法保存方法。');
  return data.method;
}

export async function removeMethod(id: number) {
  await call('methods/' + id, 'DELETE');
}
