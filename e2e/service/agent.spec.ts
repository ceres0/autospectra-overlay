import { expect, test, type Page } from '@playwright/test';

async function loadSignal(page: Page) {
  await page.goto('./');
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'private-specimen-42.csv', mimeType: 'text/csv', buffer: Buffer.from('0,0\n1,8\n2,6\n3,10\n'),
  });
  await page.getByTitle('勾选纳入叠图区').click();
  await page.getByRole('button', { name: '峰分析' }).click();
}

test('smart plans locally and recommends the cloud without sending anything until confirmed', async ({ page }) => {
  const posts: string[] = [];
  page.on('request', req => { if (req.method() === 'POST') posts.push(req.postData() ?? ''); });
  await loadSignal(page);
  const mode = page.getByLabel('解析模式');
  await expect(mode).toHaveValue('smart');
  const text = page.getByLabel('分析指令');
  await text.fill('全程积分并汇总');
  await page.getByRole('button', { name: '生成计划', exact: true }).click();
  await expect(page.getByLabel('规划记录')).toContainText('规则模式');
  await text.fill('把各条曲线全部跑一遍积分，最后汇总');
  await page.getByRole('button', { name: '生成计划', exact: true }).click();
  await expect(mode).toHaveValue('cloud');
  await expect(page.getByText('模型 qwen3.8-flash', { exact: true })).toBeVisible();
  const send = page.getByRole('button', { name: '发送并生成计划' });
  await expect(send).toBeDisabled();
  expect(posts).toHaveLength(2);
  expect(posts.every(s => JSON.parse(s).mode === 'smart')).toBeTruthy();
  await page.getByLabel('确认本次云端调用').check();
  await send.click();
  await expect(page.getByLabel('规划记录')).toContainText('云端 API');
  expect(posts).toHaveLength(3);
  expect(posts.join('')).not.toContain('private-specimen');
  await text.fill('查看曲线概况');
  await page.getByLabel('确认本次云端调用').check();
  await send.click();
  await expect(page.getByRole('button', { name: /切换到本机自动/ })).toBeVisible();
  expect(posts).toHaveLength(4);
  await page.getByRole('button', { name: /切换到本机自动/ }).click();
  await expect(mode).toHaveValue('auto');
  expect(posts).toHaveLength(4);
});

test('local task pauses, survives reload, preserves both estimates and requires explicit application', async ({ page }) => {
  const requests: string[] = [];
  const streams: string[] = [];
  page.on('request', r => {
    if (r.method() === 'POST') requests.push(r.postData() ?? '');
    if (r.url().includes('/events?')) streams.push(r.url());
  });
  await loadSignal(page);
  await page.getByLabel('最小突出度').fill('50');
  await page.getByText('本机闭环分析', { exact: true }).click();
  const submit = page.getByRole('button', { name: '提交闭环任务' });
  await expect(submit).toBeDisabled();
  await page.getByLabel('确认本次本机闭环计算').check();
  await submit.click();
  await expect(page.getByLabel('调整确认')).toContainText('50% → 10%');
  expect(requests).toHaveLength(1);
  expect(requests[0]).not.toContain('private-specimen');
  expect(Object.keys(JSON.parse(requests[0]).analysis.curves[0]).sort()).toEqual(['data', 'locked', 'xOffset']);
  await expect(page.getByLabel('分析结果')).toHaveCount(0);
  await page.waitForTimeout(650);
  await page.reload();
  await page.getByRole('button', { name: '峰分析' }).click();
  await page.getByText('本机闭环分析', { exact: true }).click();
  await expect(page.getByLabel('调整确认')).toBeVisible();
  await page.getByRole('button', { name: '确认调整并继续' }).click();
  const detail = page.getByLabel('本机任务详情');
  await expect(detail.getByRole('status')).toContainText('已完成');
  await detail.getByText(/第 1 次修订/).click();
  await expect(detail).toContainText('面积变化 5');
  await detail.getByText(/执行轨迹/).click();
  await expect(detail.getByLabel('本机执行轨迹')).toContainText('已确认调整');
  await expect(page.getByLabel('分析结果')).toHaveCount(0);
  await page.getByRole('button', { name: '载入测量结果' }).click();
  await expect(page.getByLabel('最小突出度')).toHaveValue('10');
  await expect(page.getByText(/总面积 5/).first()).toBeVisible();
  expect(streams.length).toBeGreaterThan(0);
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: '清除记录' }).click();
  await expect(detail).toHaveCount(0);
});

test('a completed task cannot write to a different workspace', async ({ page }) => {
  await loadSignal(page);
  await page.getByText('本机闭环分析', { exact: true }).click();
  await page.getByLabel('确认本次本机闭环计算').check();
  await page.getByRole('button', { name: '提交闭环任务' }).click();
  const apply = page.getByRole('button', { name: '载入测量结果' });
  await expect(apply).toBeVisible();
  await page.getByTitle('移出叠图区（曲线回到原文件夹，不删除）').first().click();
  await apply.click();
  await expect(page.getByRole('alert')).toContainText('工作区');
  await expect(page.getByLabel('分析结果')).toHaveCount(0);
});

test('cloud feedback has independent single-use consent and cannot approve its own revision', async ({ page }) => {
  const posts: string[] = [];
  const external: string[] = [];
  page.on('request', req => {
    if (req.method() === 'POST') posts.push(req.postData() ?? '');
    if (req.url().startsWith('http') && !req.url().startsWith('http://127.0.0.1:5182/')) external.push(req.url());
  });
  await loadSignal(page);
  await page.getByLabel('最小突出度').fill('55');
  await page.getByText('本机闭环分析', { exact: true }).click();
  const policy = page.getByLabel('执行决策');
  await expect(policy).toHaveValue('deterministic');
  const create = page.getByRole('button', { name: '提交闭环任务' });
  const consent = page.getByLabel('确认本次本机闭环计算');
  await consent.check();
  await policy.selectOption('cloud');
  await expect(consent).not.toBeChecked();
  await expect(page.getByLabel('逐步选择')).not.toBeChecked();
  await consent.check();
  await create.click();
  const preview = page.getByLabel('本次反馈预览');
  await expect(preview).toContainText('低于阈值的候选峰');
  const serialized = await preview.innerText();
  expect(serialized).not.toMatch(/[0-9]|private|csv/);
  expect(posts.length).toEqual(1);
  expect(JSON.parse(posts[0])).toMatchObject({ policy:'cloud',cadence:'branch' });
  const ask = page.getByRole('button', { name: '发送并选择下一步' });
  const authorize = page.getByLabel('确认仅发送本次反馈');
  await expect(ask).toBeDisabled();
  await authorize.check();
  await page.reload();
  await page.getByRole('button', { name: '峰分析' }).click();
  await page.getByText('本机闭环分析', { exact: true }).click();
  await expect(authorize).not.toBeChecked();
  await authorize.check();
  await ask.click();
  await expect(page.getByLabel('调整确认')).toContainText('55% → 10%');
  expect(posts.length).toEqual(2);
  expect(JSON.parse(posts[1])).toMatchObject({ preview: serialized, command:'ask', model:'qwen3.8-flash', host:'tools.example' });
  expect(posts[1]).not.toContain('minProminencePct');
  await expect(page.getByLabel('执行阶段模型用量')).toContainText('244 tokens');
  await expect(page.getByLabel('分析结果')).toHaveCount(0);
  await page.getByRole('button', { name: '确认调整并继续' }).click();
  await expect(page.getByRole('button', { name: '载入测量结果' })).toBeVisible();
  await expect(page.getByLabel('最小突出度')).toHaveValue('5');
  await page.getByRole('button', { name: '载入测量结果' }).click();
  await expect(page.getByLabel('最小突出度')).toHaveValue('10');
  expect(external).toEqual([]);
});

test('step mode shows new feedback before every call and stops on refusal',async ({page})=>{
  await loadSignal(page);
  await page.getByText('本机闭环分析', { exact: true }).click();
  await page.getByLabel('执行决策').selectOption('cloud');
  await page.getByLabel('逐步选择').check();
  await page.getByLabel('确认本次本机闭环计算').check();
  await page.getByRole('button', { name: '提交闭环任务' }).click();
  const preview=page.getByLabel('本次反馈预览');
  await expect(preview).toContainText('已完成：读取');
  const consent=page.getByLabel('确认仅发送本次反馈');
  await consent.check();
  await page.getByRole('button',{name:'发送并选择下一步'}).click();
  await expect(preview).toContainText('已完成：读取、检测峰');
  await expect(consent).not.toBeChecked();
  await page.getByRole('button',{name:'不发送，停止'}).click();
  await expect(page.getByLabel('本机任务详情')).toContainText('未授权');
  await expect(page.getByLabel('执行阶段模型用量')).toContainText('1 次请求');
  await expect(page.getByRole('button',{name:'载入测量结果'})).toHaveCount(0);
});

test('local decisions run automatically after local consent but still require measurement approval', async ({page}) => {
  await loadSignal(page);
  await page.getByLabel('最小突出度').fill('55');
  await page.getByText('本机闭环分析', {exact:true}).click();
  await page.getByLabel('执行决策').selectOption('ollama');
  await page.getByLabel('确认本次本机闭环计算').check();
  await page.getByRole('button',{name:'提交闭环任务'}).click();
  await expect(page.getByLabel('调整确认')).toContainText('55% → 10%');
  await expect(page.getByLabel('单次反馈授权')).toHaveCount(0);
  await expect(page.getByLabel('执行阶段模型用量')).toContainText('131 tokens');
  await page.getByRole('button',{name:'保留原结果'}).click();
  await expect(page.getByLabel('本机任务详情')).toContainText('待复核');
  await expect(page.getByLabel('最小突出度')).toHaveValue('55');
});
