import { expect, test, type APIRequestContext, type APIResponse } from '@playwright/test';
import type { AnalysisPlan } from '../src/types/analysis';

const origin = 'http://127.0.0.1:5181';
const api = origin + '/api/v1';
const planning = api + '/plan';
const methods = api + '/methods';
const privateText = 'private-sample-123.csv';
const command = {
  instruction: '先对齐，再对当前视口积分并汇总，突出度 8%，最小峰距 0.25',
  mode: 'rules',
};
const plan: AnalysisPlan = {
  skill: 'report', align: true, scope: 'viewport', minProminencePct: 8, minDistance: 0.25,
};

test.use({ extraHTTPHeaders: { Origin: origin } });

async function rejected(response: APIResponse, status: number) {
  expect(response.status()).toBe(status);
  const body = await response.json();
  expect(body).toEqual({ error: expect.stringMatching(/\S/) });
  expect(body.error).not.toContain(privateText);
}

async function list(request: APIRequestContext) {
  const response = await request.get(methods);
  expect(response.status()).toBe(200);
  const body = await response.json();
  expect(body).toEqual({ methods: expect.any(Array) });
  return body.methods;
}

test('planning returns only the requested skill and parameters without saving a method', async ({ request }) => {
  const before = await list(request);
  const result = await request.post(planning, { data: command });
  expect(result.status()).toBe(200);
  expect(await result.json()).toEqual({ mode: 'rules', plan });
  expect(await list(request)).toEqual(before);
});

test('invalid requests and unsupported instructions cannot silently select another mode', async ({ request }) => {
  for (const data of [
    {}, { ...command, mode: 'remote' }, { ...command, instruction: '  ' },
    { ...command, instruction: '字'.repeat(301) }, { ...command, instruction: [privateText] },
    { ...command, curveId: privateText }, { ...command, curves: [[0, 1]] },
  ]) {
    await rejected(await request.post(planning, { data }), 400);
  }
  for (const instruction of ['积分并删除曲线', '不要积分再汇总', '识别峰，突出度 101%', privateText]) {
    await rejected(await request.post(planning, { data: { ...command, instruction } }), 422);
  }
  await rejected(await request.post(planning, { data: { ...command, mode: 'ollama' } }), 503);
  await rejected(await request.post(planning, {
    data: { ...command, mode: 'cloud', approval: { host: 'tools.example', intent: '全程 积分' } },
  }), 503);
});

test('the loopback API validates the request origin, host, encoding and size', async ({ request }) => {
  const other = 'http://127.0.0.1:5180';
  const crossOrigin = await request.post(planning, { headers: { Origin: other }, data: command });
  await rejected(crossOrigin, 403);
  expect(crossOrigin.headers()['access-control-allow-origin']).toBeUndefined();
  await rejected(await request.get(methods, { headers: { Host: 'invalid.example:5181' } }), 403);
  await rejected(await request.post(planning, {
    headers: { 'Content-Type': 'text/plain' }, data: JSON.stringify(command),
  }), 415);
  await rejected(await request.post(planning, {
    headers: { 'Content-Type': 'application/json' }, data: '{"instruction":"' + privateText,
  }), 400);
  await rejected(await request.post(planning, {
    data: { ...command, instruction: '字'.repeat(1500) }, // > 4 KiB in UTF-8
  }), 413);
});

test('methods reject non-whitelisted fields and invalid parameters before insertion', async ({ request }) => {
  const before = await list(request);
  for (const data of [
    { plan }, { ...plan, skill: 'delete' }, { ...plan, scope: 'all' }, { ...plan, align: 'false' },
    { ...plan, minProminencePct: -1 }, { ...plan, minProminencePct: 101 },
    { ...plan, minDistance: -0.5 }, { ...plan, minDistance: null },
    { ...plan, instruction: privateText }, { ...plan, metadata: { fileName: privateText } },
    { ...plan, results: [{ area: 42 }] },
  ]) {
    await rejected(await request.post(methods, { data }), 400);
  }
  expect(await list(request)).toEqual(before);
});

test('saving a plan is idempotent and deletion is scoped to its generated ID', async ({ request }) => {
  const saved = await request.post(methods, { data: plan });
  expect(saved.status()).toBe(201);
  const body = await saved.json();
  expect(body).toEqual({ method: { id: expect.any(Number), createdAt: expect.any(Number), plan } });
  const url = methods + '/' + body.method.id;
  try {
    const duplicate = await request.post(methods, { data: plan });
    expect(duplicate.status()).toBe(200);
    expect(await duplicate.json()).toEqual(body);
    expect(await list(request)).toContainEqual(body.method);
    await rejected(await request.delete(url, { headers: { Origin: 'http://127.0.0.1:5180' } }), 403);
    expect(await list(request)).toContainEqual(body.method);
  } finally {
    expect((await request.delete(url)).status()).toBe(204);
  }
  expect(await list(request)).not.toContainEqual(body.method);
  await rejected(await request.delete(url), 404);
});
