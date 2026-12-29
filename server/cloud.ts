import { setTimeout as delay } from 'node:timers/promises';
import { isSkill, type AnalysisPlan } from '../src/types/analysis.ts';
import { PlannerError, invalidPlan, object, requestSignal, requireDirectConnection, tokenUsage,
  unsupported, type Constraints, type ModelProvider } from './provider.ts';

export interface CloudConfig {
  endpoint: string;
  key: string;
  model: string;
  thinking?: 'default' | 'qwen-off' | 'deepseek-off';
  price?: { input: number; output: number };
}

export const preferredCloudModel = 'qwen3.8-flash';

/** Only the server environment determines the destination. A bad optional
 * configuration disables this provider without disabling local analysis. */
export function cloudConfig(env: NodeJS.ProcessEnv): CloudConfig | undefined {
  if (env.ASO_CLOUD_ENABLED !== '1') return;
  const key = env.ASO_CLOUD_API_KEY?.trim();
  const model = env.ASO_CLOUD_MODEL?.trim() ?? preferredCloudModel;
  const raw = env.ASO_CLOUD_ENDPOINT?.trim();
  const thinking = env.ASO_CLOUD_THINKING?.trim() || 'default';
  if (thinking !== 'default' && thinking !== 'qwen-off' && thinking !== 'deepseek-off') return;
  if (!raw || !model || !key || model === key || !/^[\x21-\x7e]+$/.test(key) || !/^[a-zA-Z0-9._:/-]{1,160}$/.test(model)) return;
  let url: URL;
  try { url = new URL(raw); } catch { return; }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash
    || !/^[a-z0-9.-]+(:[0-9]+)?$/i.test(url.host) || !url.pathname.endsWith('/chat/completions')) return;
  const input = env.ASO_CLOUD_INPUT_USD_PER_M?.trim();
  const output = env.ASO_CLOUD_OUTPUT_USD_PER_M?.trim();
  const price = input && output && [input, output].every(v => Number.isFinite(Number(v)) && Number(v) >= 0)
    ? { input: Number(input), output: Number(output) } : undefined;
  return { endpoint: url.href, key, model, price, thinking };
}

// Gateways use different wire formats. Do not infer capabilities from a
// model alias or forward arbitrary provider options from browser input.
function thinkingOptions(mode: CloudConfig['thinking']) {
  if (mode === 'qwen-off') return { enable_thinking: false };
  if (mode === 'deepseek-off') return { thinking: { type: 'disabled' } };
  return {};
}

const descriptions: Record<AnalysisPlan['skill'], string> = {
  inspect: '读取可见曲线概况或采样点数。只要求对齐时也选它。',
  detect: '识别峰及其边界，不积分。',
  integrate: '识别峰并计算每个峰的面积，不做汇总。',
  report: '识别、积分并汇总全部可见曲线。要求汇总或报告时使用。',
};

const planningPrompt = '选择一个色谱分析工具，只提出计划。指定峰距和突出度由本机应用。明确要求汇总才选 report。若不能满足所有条件，调用 decline。';
const boundParameters = '“指定突出度”和“指定峰距”表示本机已校验并保存了对应数值。执行时由本机自动填入，无需索取数值或样本。只提交工具定义允许的参数。';

function functionsFor({ align, scope, permitted }: Constraints) {
  const functions = permitted.map(name => ({
    type: 'function',
    function: {
      name, description: descriptions[name], strict: true,
      parameters: {
        type: 'object', additionalProperties: false, required: ['scope', 'align'],
        properties: {
          scope: { type: 'string', enum: [scope] },
          align: { type: 'boolean', enum: [align] },
        },
      },
    },
  }));
  return [...functions, {
    type: 'function',
    function: {
      name: 'decline', description: '请求含糊、冲突或不能完整实现时拒绝。', strict: true,
      parameters: { type: 'object', properties: {}, required: [], additionalProperties: false },
    },
  }];
}

function parseCall(payload: unknown) {
  if (!object(payload) || !Array.isArray(payload.choices) || payload.choices.length !== 1) throw invalidPlan();
  const choice: unknown = payload.choices[0];
  if (!object(choice) || choice.finish_reason !== 'tool_calls' || !object(choice.message)) throw invalidPlan();
  const { tool_calls: calls, refusal, content } = choice.message;
  if (refusal || content || !Array.isArray(calls) || calls.length !== 1) throw invalidPlan();
  const call: unknown = calls[0];
  if (!object(call) || call.type !== 'function' || !object(call.function)) throw invalidPlan();
  const { name, arguments: raw } = call.function;
  if (typeof raw !== 'string' || raw.length > 512) throw invalidPlan();
  let args: unknown;
  try { args = JSON.parse(raw); } catch { throw invalidPlan(); }
  if (!object(args) || (!isSkill(name) && name !== 'decline')) throw invalidPlan();
  return { name, args };
}

function validateCall({ name, args }: ReturnType<typeof parseCall>, constraints: Constraints): AnalysisPlan {
  if (name === 'decline' && Object.keys(args).length === 0) throw unsupported();
  if (!isSkill(name) || !constraints.permitted.includes(name) || Object.keys(args).length !== 2
    || args.scope !== constraints.scope || args.align !== constraints.align) throw invalidPlan();
  return { skill: name, scope: constraints.scope, align: constraints.align, ...constraints.settings };
}

// Cap the response before parsing it. Never echo the upstream body, URL, or
// credentials into logs or Express errors.
async function readReply(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw invalidPlan();
  const decoder = new TextDecoder();
  let total = 0;
  let json = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > 64 * 1024) {
        await reader.cancel();
        throw invalidPlan();
      }
      json += decoder.decode(value, { stream: true });
    }
    return JSON.parse(json + decoder.decode());
  } finally {
    reader.releaseLock();
  }
}

/** Common strict tool transport. Callers supply only code-defined tools and
 * a locally approved intent. Neither the endpoint nor the tools come from the UI. */
export async function requestNamedTool(
  config: CloudConfig, transport: typeof fetch, system: string, intent: string,
  tools: { type: string; function: { name: string; description: string; strict: boolean; parameters: object } }[],
  cancellation?: AbortSignal,
) {
  requireDirectConnection();
  const signal = requestSignal(30_000, cancellation);
  const body = JSON.stringify({
    model: config.model,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: intent },
    ],
    tools,
    tool_choice: 'required', parallel_tool_calls: false, stream: false, max_tokens: 256,
    ...thinkingOptions(config.thinking),
  });
  try {
    let attempts = 0;
    for (;;) {
      signal.throwIfAborted();
      attempts++;
      const response = await transport(config.endpoint, {
        method: 'POST', redirect: 'error', signal,
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + config.key },
        body,
      });
      if (response.redirected) throw invalidPlan();
      if (!response.ok) {
        await response.body?.cancel();
        const wait = response.headers.get('Retry-After');
        // Only repeat a request that was explicitly rate-limited, never an
        // ambiguous timeout or a completed but invalid billable generation.
        if (response.status === 429 && attempts === 1 && wait !== null && /^[0-2]$/.test(wait)) {
          await delay(Number(wait) * 1000, undefined, { signal });
          continue;
        }
        if (response.status === 429) throw new PlannerError(429, '云端请求受限，请稍后重试。');
        if (response.status === 401 || response.status === 403) throw new PlannerError(503, '云端授权失败，请检查服务端配置。');
        throw new PlannerError(502, '云端暂不可用，请检查服务端配置或改用本机模式。');
      }
      const payload = await readReply(response);
      const call = parseCall(payload);
      const usage = object(payload) && object(payload.usage)
        ? tokenUsage(payload.usage.prompt_tokens, payload.usage.completion_tokens) : undefined;
      const costUsd = usage && config.price
        ? (config.price.input * usage.input + config.price.output * usage.output) / 1_000_000 : undefined;
      return { call, usage, attempts, costUsd: Number.isFinite(costUsd) ? costUsd : undefined };
    }
  } catch (error) {
    if (error instanceof PlannerError) throw error;
    if (signal.aborted) throw new PlannerError(504, '云端规划超时或已取消。');
    throw new PlannerError(502, '云端调用失败，未载入新计划。');
  }
}

export function cloudSpec(intent: string, constraints: Constraints) {
  const system = /指定突出度|指定峰距/.test(intent) ? planningPrompt + boundParameters : planningPrompt;
  return { system, tools: functionsFor(constraints) };
}

export function cloudProvider(config: CloudConfig, transport: typeof fetch = fetch) {
  const provider: ModelProvider = {
    mode: 'cloud',
    async propose(intent, constraints, cancellation) {
      const { system, tools } = cloudSpec(intent, constraints);
      const { call, ...receipt } = await requestNamedTool(
        config, transport, system, intent, tools, cancellation,
      );
      return { plan: validateCall(call, constraints), ...receipt };
    },
  };
  return { host: new URL(config.endpoint).host, model: config.model, provider };
}
