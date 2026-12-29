import { test, expect } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../server/app.ts';
import { cloudProvider } from '../server/cloud.ts';
import { SAMPLE_FIXTURE } from './helpers';

const key = 'test-only-fixture-key';
const url = 'https://tools.example/v1/chat/completions';
const sent: string[] = [];
let db: DatabaseSync;
let gateway: Server;
let local: Server;
let home: string;
let invalid = false;

async function listen(server: Server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('missing local port');
  return 'http://127.0.0.1:' + address.port;
}

test.beforeAll(async () => {
  // Production code requires HTTPS. Only this test transport rewrites the
  // provider destination to a loopback fixture. No real token or external call.
  gateway = createServer(async (req, res) => {
    if (req.headers.authorization !== 'Bearer ' + key || req.url !== '/v1/chat/completions') {
      res.writeHead(401).end();
      return;
    }
    let body = '';
    for await (const chunk of req) body += chunk;
    sent.push(body);
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
      choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: null, tool_calls: [{
        type: 'function', id: 'test-call',
        function: { name: invalid ? 'transfer' : 'report', arguments: '{"scope":"full","align":false}' },
      }] } }],
      usage: { prompt_tokens: 120, completion_tokens: 17 },
    }));
  });
  const receiver = await listen(gateway);
  const cloud = cloudProvider({ endpoint: url, key, model: 'mock', thinking: 'qwen-off', price: { input: 1, output: 2 } }, (input, init) => {
    if (input !== url) throw new Error('Unexpected destination');
    return fetch(receiver + '/v1/chat/completions', init);
  });
  db = new DatabaseSync(':memory:');
  local = createServer(createApp(db, resolve('dist'), undefined, cloud));
  home = await listen(local);
});

test.beforeEach(() => { sent.length = 0; invalid = false; });
test.afterAll(() => {
  local?.close();
  gateway?.close();
  db?.close();
});

test('clarifying a missing goal is local, preserves thresholds and requires fresh approval', async ({ page }) => {
  const posts: string[] = [];
  page.on('request', r => { if (r.method() === 'POST') posts.push(r.url()); });
  await page.goto(home);
  await page.getByRole('button', { name: '峰分析' }).click();
  await page.getByLabel('解析模式').selectOption('cloud');
  const text = page.getByLabel('分析指令');
  const confirm = page.getByLabel('确认本次云端调用');
  const send = page.getByRole('button', { name: '发送并生成计划' });
  await text.fill('计算峰面积');
  await confirm.check();
  await text.fill('全程，突出度 9.75%，峰距 0.52');
  const choices = page.getByRole('group', { name: '补全分析目标' });
  await expect(choices).toBeVisible();
  await expect(confirm).toHaveCount(0);
  await expect(send).toBeDisabled();
  await choices.getByRole('button', { name: '积分并汇总' }).click();
  await expect(text).toHaveValue('全程，最小突出度 9.75%，最小峰距 0.52，积分并汇总');
  await expect(confirm).not.toBeChecked();
  await expect(send).toBeDisabled();
  await expect(page.getByLabel('外发意图')).not.toHaveText(/[0-9]/);
  await expect(page.getByLabel('规划记录')).toHaveCount(0);
  expect(posts).toEqual([]);
  expect(sent).toHaveLength(0);
  await confirm.check();
  await send.click();
  await expect(page.getByLabel('规划记录')).toContainText('云端 API');
  await expect(page.getByLabel('最小突出度')).toHaveValue('9.75');
  await expect(page.getByLabel('最小峰距')).toHaveValue('0.52');
  await expect(page.getByLabel('分析结果')).toHaveCount(0);
  expect(sent).toHaveLength(1);
});

test('only the approved intent leaves the local service and a confirmed skill runs on local data', async ({ page }) => {
  const external: string[] = [];
  page.on('request', r => { if (!r.url().startsWith(home) && !r.url().startsWith('blob:')) external.push(r.url()); });
  await page.goto(home);
  expect(await page.content()).not.toContain(key);
  await page.locator('input[type=file]').first().setInputFiles(SAMPLE_FIXTURE);
  await page.getByTitle('勾选纳入叠图区').click();
  await page.getByRole('button', { name: '峰分析' }).click();
  const mode = page.getByLabel('解析模式');
  await expect(mode).toHaveValue('rules');
  await mode.selectOption('cloud');
  await expect(page.getByText('模型 mock', { exact: true })).toBeVisible();
  const text = page.getByLabel('分析指令');
  const confirm = page.getByLabel('确认本次云端调用');
  const send = page.getByRole('button', { name: '发送并生成计划' });
  await text.fill('请分析 sample.csv 批次 5678 的峰');
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(send).toBeDisabled();
  await text.fill('全程积分并汇总');
  await expect(send).toBeDisabled();
  await confirm.check();
  await text.fill('全程积分并汇总，突出度 8.25%，峰距 0.21');
  await expect(confirm).not.toBeChecked();
  expect(sent).toHaveLength(0);
  const preview = await page.getByLabel('外发意图').innerText();
  expect(preview).toContain('指定突出度');
  await confirm.check();
  await send.click();
  await expect(page.getByLabel('规划记录')).toContainText('输入 120 · 输出 17');
  await expect(page.getByLabel('规划记录')).toContainText('估算');
  await expect(confirm).not.toBeChecked();
  await expect(send).toBeDisabled();
  await expect(page.getByLabel('最小突出度')).toHaveValue('8.25');
  await expect(page.getByLabel('最小峰距')).toHaveValue('0.21');
  await expect(page.getByLabel('分析结果')).toHaveCount(0);
  await page.getByRole('button', { name: '运行分析' }).click();
  await expect(page.getByText(/总面积 533/)).toBeVisible();
  await mode.selectOption('edit');
  await text.fill('改为当前视口，峰距 0.4');
  await page.getByRole('button', { name: '应用修改' }).click();
  await expect(page.getByLabel('分析范围')).toHaveValue('viewport');
  await expect(page.getByLabel('最小突出度')).toHaveValue('8.25');
  await expect(page.getByLabel('最小峰距')).toHaveValue('0.4');
  await expect(page.getByLabel('分析结果')).toHaveCount(0);
  expect(external).toEqual([]);
  expect(sent).toHaveLength(1);
  expect(JSON.parse(sent[0]).enable_thinking).toBe(false);
  expect(JSON.parse(sent[0]).messages[1]).toEqual({ role: 'user', content: preview });
  for (const field of ['sample', '5678', '8.25', '0.21', '533', key]) expect(sent[0]).not.toContain(field);
});

test('a local-only call cannot opt in via fallback and unauthorized attempts are blocked before the provider', async ({ request }) => {
  const post = (data: object) => request.post(home + '/api/v1/plan', { headers: { Origin: home }, data });
  const task = { instruction: '全程积分并汇总', mode: 'cloud' };
  expect((await post(task)).status()).toBe(403);
  expect((await post({ ...task, approval: { host: 'tools.example', intent: '伪造' } })).status()).toBe(403);
  expect((await post({ ...task, approval: { host: 'tools.example', model: 'stale', intent: '全程 积分 并 汇总' } })).status()).toBe(403);
  expect((await post({ ...task, approval: { host: 'tools.example', intent: '伪造' }, endpoint: home })).status()).toBe(400);
  expect((await post({ ...task, approval: { host: 'tools.example', intent: '全程 积分 并 汇总' }, enable_thinking: true })).status()).toBe(400);
  expect((await post({ ...task, mode: 'ollama' })).status()).toBe(503);
  expect((await post({ ...task, mode: 'rules' })).status()).toBe(200);
  expect(sent).toHaveLength(0);
});

test('server rejects a fabricated cloud tool call, preserves parameters and offers local mode', async ({ page }) => {
  invalid = true;
  await page.goto(home);
  await page.getByRole('button', { name: '峰分析' }).click();
  await page.getByLabel('最小峰距').fill('2');
  await page.getByLabel('解析模式').selectOption('cloud');
  await page.getByLabel('分析指令').fill('全程积分并汇总');
  await page.getByLabel('确认本次云端调用').check();
  await page.getByRole('button', { name: '发送并生成计划' }).click();
  await expect(page.getByRole('alert')).toContainText('工具契约');
  await expect(page.getByLabel('最小峰距')).toHaveValue('2');
  await page.getByLabel('解析模式').selectOption('rules');
  await page.getByRole('button', { name: '生成计划' }).click();
  await expect(page.getByLabel('最小峰距')).toHaveValue('0');
  expect(sent).toHaveLength(1);
});
