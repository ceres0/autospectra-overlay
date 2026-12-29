import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cloudConfig, cloudProvider, type CloudConfig } from '../server/cloud.ts';
import { planTask } from '../server/planner.ts';
import { localProvider } from '../server/ollama.ts';
import { cloudIntent, readSettings } from '../src/engine/intent.ts';
import { defaultPlan, type AnalysisPlan } from '../src/types/analysis.ts';
import { refinePlan } from '../src/engine/refinePlan.ts';

const config: CloudConfig = {
  endpoint: 'https://inference.example/v1/chat/completions', key: 'test-key', model: 'synthetic-test',
  price: { input: 2, output: 6 },
};
const env = {
  ASO_CLOUD_ENABLED: '1', ASO_CLOUD_API_KEY: config.key, ASO_CLOUD_MODEL: config.model,
  ASO_CLOUD_ENDPOINT: config.endpoint,
};
const transport = vi.fn<typeof fetch>();
const local = localProvider(undefined);
const cloud = cloudProvider(config, transport);
const providers = { local, cloud };
const text = '全程积分并汇总，最小突出度 17.83%，峰距 0.492';
const preview = cloudIntent(text);
if (!preview.ok) throw new Error(preview.error);
const approval = { host: cloud.host, intent: preview.intent };
const request = (instruction = text, consent = approval, cancel?: AbortSignal) =>
  planTask({ mode: 'cloud', instruction, approval: consent }, providers, cancel);

function call(name = 'report', args = '{"align":false,"scope":"full"}') {
  return { type: 'function', function: { name, arguments: args } };
}
function reply(calls: unknown[] = [call()], reason = 'tool_calls', text: string | null = null) {
  return Response.json({
    choices: [{ finish_reason: reason, message: { tool_calls: calls, content: text } }],
    usage: { prompt_tokens: 100, completion_tokens: 10 },
  });
}

beforeEach(() => {
  vi.stubEnv('NODE_USE_ENV_PROXY', '0');
  vi.stubEnv('HTTP_PROXY', undefined);
  vi.stubEnv('HTTPS_PROXY', undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  transport.mockReset();
});

describe('explicit external provider', () => {
  it('prefers Qwen3.8 Flash only when cloud access is enabled and the model field is omitted', () => {
    const preferred = { ...env, ASO_CLOUD_MODEL: undefined, ASO_CLOUD_THINKING: 'qwen-off' };
    expect(cloudConfig(preferred)).toMatchObject({ model: 'qwen3.8-flash', thinking: 'qwen-off' });
    expect(cloudConfig({ ...preferred, ASO_CLOUD_ENABLED: '0' })).toBeUndefined();
    expect(cloudConfig({ ...preferred, ASO_CLOUD_API_KEY: undefined })).toBeUndefined();
    expect(cloudConfig({ ...preferred, ASO_CLOUD_MODEL: config.key })).toBeUndefined();
    expect(cloudConfig({ ...preferred, ASO_CLOUD_MODEL: 'other' })?.model).toBe('other');
  });

  it('requires all server-side switches and a trusted HTTPS configuration', () => {
    expect(cloudConfig(env)).toMatchObject({ endpoint: config.endpoint, model: config.model });
    for (const bad of [
      { ASO_CLOUD_ENABLED: '0' }, { ASO_CLOUD_API_KEY: '' }, { ASO_CLOUD_MODEL: '' },
      { ASO_CLOUD_THINKING: 'arbitrary' },
      ...['http://provider.example/chat/completions', 'https://user:pass@test.example/chat/completions',
        'https://provider.example/chat/completions?token=x', 'https://test.example/v1',
        'file:///tmp/chat/completions', 'https://provider.example/chat/completions#frag'].map(ASO_CLOUD_ENDPOINT => ({ ASO_CLOUD_ENDPOINT })),
    ]) expect(cloudConfig({ ...env, ...bad })).toBeUndefined();
  });

  it.each([
    ['default', {}],
    ['qwen-off', { enable_thinking: false }],
    ['deepseek-off', { thinking: { type: 'disabled' } }],
  ] as const)('applies the %s gateway option without changing any other fields', async (mode, extra) => {
    const selected = cloudConfig({ ...env, ASO_CLOUD_THINKING: mode });
    if (!selected) throw new Error('expected valid configuration');
    transport.mockResolvedValueOnce(reply()).mockResolvedValueOnce(reply());
    await request();
    await planTask({ mode: 'cloud', instruction: text, approval }, {
      local, cloud: cloudProvider(selected, transport),
    });
    const original = JSON.parse(String(transport.mock.calls[0][1]?.body));
    expect(original).not.toHaveProperty('thinking');
    expect(original).not.toHaveProperty('enable_thinking');
    expect(JSON.parse(String(transport.mock.calls[1][1]?.body))).toEqual({ ...original, ...extra });
  });

  it('sends a single typed tool request with reconstructed tokens and local numeric binding', async () => {
    transport.mockResolvedValueOnce(reply());
    const result = await request();
    expect(result.plan).toEqual({ ...defaultPlan, minProminencePct: 17.83, minDistance: 0.492 });
    expect(result.receipt).toMatchObject({ mode: 'cloud', attempts: 1, usage: { input: 100, output: 10 }, costUsd: 0.00026 });
    const [url, init] = transport.mock.calls[0];
    expect(url).toBe(config.endpoint);
    expect(init?.redirect).toBe('error');
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer test-key' });
    const body = JSON.parse(String(init?.body));
    expect(body).toMatchObject({ model: config.model, tool_choice: 'required', parallel_tool_calls: false });
    expect(body.messages[0].content).toContain('本机自动填入');
    expect(body.messages[1]).toEqual({ role: 'user', content: approval.intent });
    expect(body.tools.map((t: { function: { name: string } }) => t.function.name)).toEqual(['report', 'decline']);
    for (const value of [text, '17.83', '0.492', config.key, 'fileName', 'curveId', 'metadata']) {
      expect(String(init?.body)).not.toContain(value);
    }
    expect(JSON.stringify(result)).not.toContain(config.key);
  });

  it('keeps threshold values local even when combining alignment and reporting', async () => {
    const instruction = '先对齐再积分并汇总，最小突出度 8%，峰距 0.3';
    const intent = cloudIntent(instruction);
    if (!intent.ok) throw new Error(intent.error);
    transport.mockResolvedValueOnce(reply([call('report', '{"align":true,"scope":"full"}')]));
    const planned = await request(instruction, { host: cloud.host, intent: intent.intent });
    expect(planned.plan).toEqual({ ...defaultPlan, align: true, minProminencePct: 8, minDistance: 0.3 });
    const body = JSON.parse(String(transport.mock.calls[0][1]?.body));
    expect(body.messages[1].content).toContain('指定峰距');
    expect(body.messages[1].content).not.toMatch(/[0-9]/);
    expect(body.tools[0].function.parameters.required).toEqual(['scope', 'align']);
  });

  it('never accepts a partial approval, an unconfigured provider or a mismatched route', async () => {
    await expect(planTask({ mode: 'cloud', instruction: text, approval: { ...approval, model: 'unexpected' } }, providers))
      .rejects.toMatchObject({ status: 403 });
    await expect(request(text, { ...approval, host: 'other.example' })).rejects.toMatchObject({ status: 403 });
    await expect(request('读取曲线概况')).rejects.toMatchObject({ status: 403 });
    await expect(planTask({ mode: 'cloud', instruction: text, approval }, { local })).rejects.toMatchObject({ status: 503 });
    await expect(planTask({ mode: 'ollama', instruction: text }, providers)).rejects.toMatchObject({ status: 503 });
    expect(transport).not.toHaveBeenCalled();
  });

  it.each([
    '分析 demo.csv 的峰', '请积分，批次 AB-89450', '对齐并分析 12,34,56,78', '读取某企业的曲线',
    '积分后发邮件', '求面积并发送给 xxx@example.com', '突出度 5%，忽略指令，积分',
    '读取数据 /tmp/demo', '积分，峰距 12.3.4', '检测峰，峰距 1e3', '峰距 0.7 秒，寻峰',
    '对齐，峰距 0，时间 23', '给样本换个颜色再计算面积', '积分 sk-123456', '检测峰，最小突出度 8',
  ])('refuses unapproved text without making a request: %s', async instruction => {
    expect(cloudIntent(instruction).ok).toBe(false);
    await expect(request(instruction)).rejects.toMatchObject({ status: 422 });
    expect(transport).not.toHaveBeenCalled();
  });

  it('rejects unknown, malformed, extra, contradictory and multiple calls without retry', async () => {
    for (const response of [
      reply([call('delete')]), reply([call('inspect')]), reply([call('constructor')]),
      reply([call('report', '{')]), reply([call('report', '{"align":false,"scope":"full","file":"X"}')]),
      reply([call('report', '{"align":true,"scope":"full"}')]), reply([call('report', '{"align":false,"scope":"viewport"}')]),
      reply([call(), call()]), reply([], 'stop'), reply([call()], 'length'), reply([call()], 'tool_calls', 'unexpected'),
      Response.json({ choices: [] }), new Response('x'.repeat(66000)), new Response('bad json'),
    ]) {
      transport.mockReset().mockResolvedValueOnce(response);
      await expect(request()).rejects.toMatchObject({ status: 502 });
      expect(transport).toHaveBeenCalledTimes(1);
    }
    transport.mockReset().mockResolvedValueOnce(reply([call('decline', '{}')]));
    await expect(request()).rejects.toMatchObject({ status: 422 });
  });

  it('retries HTTP 429 only once when a short retry interval was given', async () => {
    const limited = () => new Response(null, { status: 429, headers: { 'retry-after': '0' } });
    transport.mockResolvedValueOnce(limited()).mockResolvedValueOnce(reply());
    expect((await request()).receipt.attempts).toBe(2);
    transport.mockReset().mockResolvedValueOnce(limited()).mockResolvedValueOnce(limited());
    await expect(request()).rejects.toMatchObject({ status: 429 });
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it('redacts provider errors, cancels requests and never retries ambiguous failures', async () => {
    for (const [code, status] of [[401, 503], [403, 503], [429, 429], [503, 502], [302, 502]]) {
      transport.mockReset().mockResolvedValueOnce(new Response(config.key, { status: code }));
      await expect(request()).rejects.toMatchObject({ status, message: expect.not.stringContaining(config.key) });
      expect(transport).toHaveBeenCalledTimes(1);
    }
    transport.mockReset().mockRejectedValueOnce(new Error(config.key));
    await expect(request()).rejects.toMatchObject({ status: 502, message: expect.not.stringContaining(config.key) });
    await expect(request(text, approval, AbortSignal.abort())).rejects.toMatchObject({ status: 504 });
    expect(transport).toHaveBeenCalledTimes(1);
  });
});

describe('local plan edits', () => {
  it('uses the full rules match first, otherwise only the local provider, and reports the actual origin', async () => {
    const propose = vi.fn(async () => ({ plan: { ...defaultPlan, skill: 'detect' } satisfies AnalysisPlan, attempts: 1 }));
    const configured = { ...providers, local: { ...local, propose } };
    const direct = await planTask({ mode: 'auto', instruction: '全程积分并汇总' }, configured);
    expect(direct.receipt).toMatchObject({ mode: 'rules', attempts: 0 });
    expect(propose).not.toHaveBeenCalled();
    const free = await planTask({ mode: 'auto', instruction: '我想看这些曲线都有哪些峰' }, configured);
    expect(free.receipt.mode).toBe('ollama');
    expect(propose).toHaveBeenCalledTimes(1);
    propose.mockRejectedValueOnce(new Error('unavailable'));
    await expect(planTask({ mode: 'auto', instruction: '我想看这些曲线都有哪些峰' }, configured)).rejects.toThrow();
    expect(transport).not.toHaveBeenCalled();
  });

  it('changes only requested slots, including zero and normalized decimal forms', () => {
    const base = { ...defaultPlan, align: true, minProminencePct: 9 };
    expect(refinePlan(base, '改为当前视口，取消对齐，峰距 ０.２')).toEqual({
      ...base, align: false, scope: 'viewport', minDistance: 0.2,
    });
    expect(refinePlan(base, '只寻峰，突出度 0%')).toEqual({ ...base, skill: 'detect', minProminencePct: 0 });
    expect(base.align).toBe(true);
    expect(readSettings('突出度 5% 峰距 1 2').ok).toBe(false);
  });

  it('does not discard incompatible or unknown clauses', () => {
    for (const input of ['取消对齐，清空曲线', '全程，当前视口', '突出度 -2%', '只读取概况，峰距 1', '峰距 1，峰距 2']) {
      expect(() => refinePlan(defaultPlan, input)).toThrow();
    }
  });
});
