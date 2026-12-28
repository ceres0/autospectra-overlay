import { expect, test } from '@playwright/test';
import { SAMPLE_FIXTURE } from './helpers';

const home = 'http://127.0.0.1:5181/autospectra-overlay/';

test('plans first, runs locally on confirmation and reuses only saved parameters', async ({ page }) => {
  const posts: unknown[] = [];
  page.on('request', req => {
    if (req.method() === 'POST') posts.push(req.postDataJSON());
  });
  await page.goto(home);
  await page.locator('input[type=file]').first().setInputFiles(SAMPLE_FIXTURE);
  await page.getByTitle('勾选纳入叠图区').click();
  await expect(page.getByText('叠图区 (1)', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '峰分析' }).click();
  const instruction = '全程积分并汇总，最小突出度 8%';
  await page.getByLabel('分析指令').fill(instruction);
  await page.getByRole('button', { name: '生成计划' }).click();
  await expect(page.getByLabel('最小突出度')).toHaveValue('8');
  await expect(page.getByLabel('执行计划')).toHaveText('读取可见曲线 → 识别峰 → 计算面积 → 汇总结果');
  await expect(page.getByLabel('分析结果')).toHaveCount(0);
  await page.getByRole('button', { name: '运行分析' }).click();
  await expect(page.getByText(/总面积 533/)).toBeVisible();
  expect(posts).toEqual([{ mode: 'rules', instruction }]);
  await page.getByRole('button', { name: '保存当前方法' }).click();
  await expect(page.getByText(/仅包含分析参数/)).toBeVisible();
  expect(posts[1]).toEqual({ skill: 'report', scope: 'full', align: false, minProminencePct: 8, minDistance: 0 });

  await page.reload();
  await page.getByRole('button', { name: '峰分析' }).click();
  await page.getByRole('button', { name: '查看方法库' }).click();
  await page.getByRole('button', { name: '载入方法' }).click();
  await expect(page.getByLabel('分析指令')).toBeEmpty();
  await expect(page.getByLabel('最小突出度')).toHaveValue('8');
  await expect(page.getByLabel('分析结果')).toHaveCount(0);
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: '删除方法' }).click();
  await expect(page.getByText('方法已删除。')).toBeVisible();
});

test('invalid service output cannot modify the current plan or start a job', async ({ page }) => {
  await page.goto(home);
  await page.getByRole('button', { name: '峰分析' }).click();
  await page.route('**/api/v1/plan', route => route.fulfill({ json: {
    mode: 'rules', plan: { skill: 'delete', align: true, scope: 'full', minProminencePct: 8, minDistance: 0 },
  } }));
  await page.getByLabel('分析指令').fill('读取曲线概况');
  await page.getByRole('button', { name: '生成计划' }).click();
  await expect(page.getByRole('alert')).toContainText('无效计划');
  await expect(page.getByLabel('分析任务')).toHaveValue('report');
  await expect(page.getByLabel('先按最大峰对齐')).not.toBeChecked();
});

test('an alignment plan updates the overlay only after confirmation and can be undone', async ({ page }) => {
  await page.goto(home);
  await page.locator('input[type=file]').first().setInputFiles('test/fixtures/demo.csv');
  await page.getByTitle('将该文件夹全部曲线纳入叠图区').click();
  await expect(page.getByText('叠图区 (2)', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '峰分析' }).click();
  await page.getByRole('button', { name: '先对齐再积分并汇总' }).click();
  await page.getByRole('button', { name: '生成计划' }).click();
  await expect(page.getByLabel('先按最大峰对齐')).toBeChecked();
  await expect(page.getByLabel('分析结果')).toHaveCount(0);
  await page.getByRole('button', { name: '运行分析' }).click();
  await expect(page.getByText(/共 6 个峰/)).toBeVisible();
  await expect(page.getByText(/已对齐 · 横移 -0.45/)).toBeVisible();
  await page.getByRole('button', { name: '撤销' }).click();
  await expect(page.getByLabel('分析结果')).toHaveCount(0);
  await expect(page.getByText('叠图区 (2)', { exact: true })).toBeVisible();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: '工作区', exact: true }).click();
  await page.getByRole('menuitem', { name: '新建工作区' }).click();
  await expect(page.getByLabel('分析指令')).toBeEmpty();
  await expect(page.getByLabel('先按最大峰对齐')).not.toBeChecked();
});

test('cancelling a plan keeps the prior parameters and blocks late execution', async ({ page }) => {
  await page.goto(home);
  await page.locator('input[type=file]').first().setInputFiles(SAMPLE_FIXTURE);
  await page.getByTitle('勾选纳入叠图区').click();
  await page.getByRole('button', { name: '峰分析' }).click();
  const run = page.getByRole('button', { name: '运行分析' });
  await expect(run).toBeEnabled();
  await page.getByLabel('最小突出度').fill('12');
  let release: () => void = () => {};
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const started = page.waitForRequest('**/api/v1/plan');
  await page.route('**/api/v1/plan', async route => {
    await waiting;
    await route.fulfill({ json: {
      mode: 'rules', plan: { skill: 'detect', scope: 'full', align: false, minProminencePct: 1, minDistance: 0 },
    } });
  });
  await page.getByLabel('分析指令').fill('识别峰，突出度 1%');
  await page.getByRole('button', { name: '生成计划' }).click();
  await started;
  await expect(run).toBeDisabled();
  await page.getByRole('button', { name: '取消规划' }).click();
  release();
  await expect(page.getByRole('status')).toContainText('已取消规划');
  await expect(run).toBeEnabled();
  await expect(page.getByLabel('最小突出度')).toHaveValue('12');
  await expect(page.getByLabel('分析任务')).toHaveValue('report');
  await expect(page.getByLabel('分析结果')).toHaveCount(0);
  await page.unroute('**/api/v1/plan');
  await page.getByRole('button', { name: '生成计划' }).click();
  await expect(page.getByLabel('分析任务')).toHaveValue('detect');
  await run.click();
  const output = page.getByRole('region', { name: '分析结果' });
  await output.getByText('执行记录 · 2 步').click();
  await expect(output.getByText('读取可见曲线')).toBeVisible();
  await expect(output.getByText('识别峰')).toBeVisible();
  await expect(output.getByText('计算面积')).toHaveCount(0);
});
