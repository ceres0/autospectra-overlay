import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

async function prepare(page: Page, other = 19) {
  await page.goto('./');
  const file = page.locator('input[type=file]').first();
  if (other === 19) await file.setInputFiles('test/fixtures/peak-protection.csv');
  else {
    const source = await readFile('test/fixtures/peak-protection.csv', 'utf8');
    await file.setInputFiles({ name: 'local-protection.csv', mimeType: 'text/csv',
      buffer: Buffer.from(source.replace('5,12,19','5,12,' + other)) });
  }
  await page.getByTitle('将该文件夹全部曲线纳入叠图区').click();
  await page.getByRole('button', { name: '峰分析' }).click();
  await page.getByLabel('最小突出度').fill('55');
  await page.getByText('本机闭环分析', { exact: true }).click();
  await page.getByLabel('按恢复偏好选择').check();
  await page.getByLabel('优先目标').fill('优先找回弱峰');
  await page.getByLabel('启用单次自动修订').check();
  await page.getByLabel('允许降低突出度').check();
  await page.getByLabel('最低突出度').fill('5');
  await page.getByLabel('仅授权本任务按上述范围自动修订').check();
  await page.getByLabel('确认本次本机闭环计算').check();
}

async function submit(page: Page) {
  await page.getByRole('button',{ name: '提交闭环任务' }).click();
  await expect(page.getByLabel('测量核验记录')).toBeVisible();
}

test('adjusted cutoff is explained, export is minimal and worker checks before import', async ({page}) => {
  const posts: string[] = [];
  page.on('request', r => { if (r.method() === 'POST') posts.push(r.url()); });
  await prepare(page);
  await submit(page);
  const details = page.getByLabel('测量核验记录');
  await expect(details).toContainText('原建议 12.5% → 核验值 22%');
  await expect(details).toContainText('试算面积 100 → 119');
  await expect(details).toContainText('最终测量核验 · 通过');
  const download = page.waitForEvent('download');
  await details.getByRole('button', { name: '下载核验记录' }).click();
  const report = await download;
  expect(report.suggestedFilename()).toBe('autospectra-checks.json');
  const json = await readFile(await report.path(), 'utf8');
  expect(json).not.toMatch(/peak-protection|requestId|sessionId|decisionId|\.csv|优先找回弱峰|"(?:id|data|brief|message|preview|reason)"/);
  const record = JSON.parse(json);
  expect(record.verification[0].findings[0]).toMatchObject({ curve: 2, candidateArea: 119, originalArea: 100 });
  expect(record.measurements[1].rows[1].totalArea).toBe(100);
  expect(posts).toHaveLength(1);
  const worker = page.waitForEvent('worker', { predicate: w => w.url().includes('verifyMeasurement') });
  await page.getByRole('button', { name: '载入测量结果' }).click();
  await worker;
  await expect(page.getByLabel('最小突出度')).toHaveValue('22');
  await expect(page.getByLabel('分析结果')).toContainText('共 2 个峰');
  await expect(page.getByText('浏览器已独立复算并载入测量结果。')).toBeVisible();
  expect(posts).toHaveLength(1);
});

test('overlapping requirements leave the original cutoff in place before adjustment', async ({page}) => {
  await prepare(page, 28);
  await submit(page);
  const task = page.getByLabel('本机任务详情');
  await expect(task.getByRole('status')).toContainText('待复核');
  await expect(task.getByLabel('测量核验记录')).toContainText('不存在能兼顾');
  await expect(task).toContainText('自动修订 0 次');
  await expect(task).toContainText('试算面积 100 → 128');
  await expect(page.getByLabel('最小突出度')).toHaveValue('55');
  await expect(page.getByLabel('分析结果')).toHaveCount(0);
});

test('a changed self-consistent response cannot replace the current workspace', async ({page}) => {
  await page.route(/\/tasks\/[a-z0-9]+$/, async route => {
    const response = await route.fetch();
    const value = await response.json();
    if (value.status === 'succeeded') {
      const row = value.snapshots.at(-1).measurement.rows[1];
      row.peaks[0].area = row.totalArea = 101;
    }
    await route.fulfill({ response, json: value });
  });
  await prepare(page);
  await submit(page);
  await page.getByRole('button', { name: '载入测量结果' }).click();
  await expect(page.getByRole('alert')).toContainText('曲线 2 的面积或占比与浏览器复算不符');
  await expect(page.getByLabel('最小突出度')).toHaveValue('55');
  await expect(page.getByLabel('分析结果')).toHaveCount(0);
});

test('cancelling a pending browser recheck is safe and can be retried', async ({page}) => {
  await prepare(page);
  await submit(page);
  const apply = page.getByRole('button', { name: '载入测量结果' });
  await page.route('**/verifyMeasurement.worker-*.js', async route => {
    await route.fulfill({ contentType: 'application/javascript', body: 'self.onmessage = () => {};' });
  }, { times: 1 });
  await apply.click();
  await page.getByRole('button', { name: '取消复算' }).click();
  await expect(page.getByRole('alert')).toContainText('已取消复算');
  await expect(page.getByLabel('最小突出度')).toHaveValue('55');
  await apply.click();
  await expect(page.getByLabel('最小突出度')).toHaveValue('22');
});

test('changing the workspace during a pending recheck drops the old verdict', async ({page}) => {
  await prepare(page);
  await submit(page);
  await page.route('**/verifyMeasurement.worker-*.js', route => route.fulfill({
    contentType: 'application/javascript', body: 'self.onmessage=()=>setTimeout(()=>self.postMessage({ok:true,curves:2,peaks:2}),2400)'
  }));
  await page.getByRole('button', { name: '载入测量结果' }).click();
  await expect(page.getByRole('button', { name: '取消复算' })).toBeVisible();
  await page.getByTitle('移出叠图区（曲线回到原文件夹，不删除）').first().click();
  await expect(page.getByRole('alert')).toContainText(/取消复算|已变化/);
  await expect(page.getByLabel('最小突出度')).toHaveValue('55');
  await expect(page.getByLabel('分析结果')).toHaveCount(0);
});
