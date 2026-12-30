import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('靶向测量在本机运行，保留原全峰积分，单位和目标变化清除旧测量', async ({ page }) => {
  const unexpected: string[] = [];
  page.on('request', (r) => {
    if (r.method() !== 'GET' || (!r.url().startsWith('http://localhost:5180/') && !r.url().startsWith('data:')))
      unexpected.push(r.url());
  });
  const traces = [
    'Time,Value',
    ...Array.from({ length: 101 }, (_, i) => {
      const x = i / 50;
      return x + ',' + (1000 * Math.exp(-0.5 * ((x - 1) / 0.08) ** 2)).toFixed(9);
    }),
  ];
  await page.goto('');
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles({
      name: 'private-unknown-923.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(traces.join('\n')),
    });
  await page.getByTitle('勾选纳入叠图区').click();
  await page.getByRole('button', { name: '峰分析' }).click();
  await page.getByRole('button', { name: '运行分析' }).click();
  const measurement = page.getByLabel('分析结果', { exact: true });
  await expect(measurement).toContainText('总面积');
  const original = await measurement.innerText();
  await page.locator('summary').filter({ hasText: '靶向峰分析' }).click();
  const start = page.getByRole('button', { name: '在本机分析 1 条曲线' });
  await expect(start).toBeDisabled();
  const time = page.getByLabel('预期峰顶 (min)');
  await time.fill('1');
  await start.click();
  const result = page.getByLabel('靶向测量结果');
  await expect(result).toContainText('已定量 1/1');
  await expect(result).toContainText('峰顶 1 min');
  await expect(result.getByRole('img').first()).toBeVisible();
  const exported = async () => {
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: '导出靶向结果' }).click();
    const text = await readFile(await (await download).path(), 'utf8');
    expect(text).not.toMatch(/private-unknown|\.csv|"(?:signals|features|data|name)":/);
    return JSON.parse(text);
  };
  const report = await exported();
  expect(report.areaUnit).toBe('response*s');
  expect(report.rows[0].result.peak.integral.area).toBeGreaterThan(0);
  await page.getByRole('button', { name: '试算积分边界' }).click();
  const trial = page.getByLabel('试算靶向积分');
  const left = page.getByLabel('左界 (min)');
  const preview = page.getByRole('button', { name: '查看试算' });
  const confirm = page.getByRole('button', { name: '确认保留复核' });
  await left.fill('1.1');
  await preview.click();
  await expect(trial.getByRole('alert')).toContainText('两侧');
  await left.fill('0.799');
  await page.getByLabel('右界 (min)').fill('1.161');
  await preview.click();
  await expect(confirm).toBeVisible();
  expect((await exported()).manualReviews).toEqual([]);
  await left.fill('0.8');
  await expect(confirm).toHaveCount(0);
  await preview.click();
  await confirm.click();
  const adjusted = await exported();
  expect(adjusted.rows).toEqual(report.rows);
  expect(adjusted.manualReviews).toHaveLength(1);
  expect(adjusted.manualReviews[0].integral.start).toEqual(0.8);
  expect(adjusted.manualReviews[0].difference).toBeLessThan(0);
  await page.getByRole('button', { name: '撤回复核' }).click();
  expect((await exported()).manualReviews).toEqual([]);
  await page.getByLabel('原始 X 单位').selectOption('s');
  await expect(result).toHaveCount(0);
  await start.click();
  await expect(result).toContainText('本条未计算');
  await time.fill('0.02');
  await expect(result).toHaveCount(0);
  expect(await measurement.innerText()).toEqual(original);
  expect(unexpected).toEqual([]);
});

test('近邻干扰结果显式单列，试算与采纳不可冲突', async ({ page }) => {
  const source = [
    'Time,Value',
    ...Array.from({ length: 501 }, (_, i) => {
      const x = i * 0.004;
      const b = (t: number) => Math.exp(-0.5 * ((x - t) / 0.01) ** 2);
      return x + ',' + (100 * b(1) + 350 * b(1.06));
    }),
  ];
  const sent: string[] = [];
  page.on('request', (r) => {
    if (r.method() !== 'GET' || (!r.url().startsWith('http://localhost:5180/') && !r.url().startsWith('data:')))
      sent.push(r.url());
  });
  await page.goto('');
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles({
      name: 'nondisclosure-184.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(source.join('\n')),
    });
  await page.getByTitle('勾选纳入叠图区').click();
  await page.getByRole('button', { name: '峰分析' }).click();
  await page.locator('summary').filter({ hasText: '靶向峰分析' }).click();
  await page.getByLabel('预期峰顶 (min)').fill('1');
  const option = page.getByRole('checkbox', { name: '比较干扰峰和积分边界' });
  await expect(option).not.toBeChecked();
  const launch = page.getByRole('button', { name: '在本机分析 1 条曲线' });
  const comparison = page.getByLabel('干扰峰对照', { exact: true });
  const download = async () => {
    const task = page.waitForEvent('download');
    await page.getByRole('button', { name: '导出靶向结果' }).click();
    const raw = await readFile(await (await task).path(), 'utf8');
    expect(raw).not.toMatch(/nondisclosure|\.csv|"(?:signals|features|data|name)":/);
    return JSON.parse(raw);
  };
  await launch.click();
  await expect(page.getByLabel('靶向测量结果')).toBeVisible();
  await expect(comparison).toHaveCount(0);
  const standard = await download();
  await option.check();
  await expect(page.getByLabel('靶向测量结果')).toHaveCount(0);
  await launch.click();
  await expect(comparison).toContainText('近邻双峰');
  await expect(comparison.getByRole('img')).toBeVisible();
  await comparison.getByRole('button', { name: '放大建议峰' }).click();
  await expect(comparison.getByRole('img', { name: '建议峰原始采样放大图' })).toBeVisible();
  await comparison.getByRole('button', { name: '恢复对照范围' }).click();
  const draft = await download();
  expect(draft.acceptedInterferenceCurves).toEqual([]);
  expect(draft.rows[0].result).toEqual(standard.rows[0].result);
  expect(draft.rows[0].proposal.peak.rt).toBeCloseTo(1);
  const adopt = comparison.getByRole('button', { name: '确认单列此建议' });
  await adopt.click();
  expect((await download()).acceptedInterferenceCurves).toEqual([1]);
  await expect(page.getByRole('button', { name: '试算积分边界' })).toHaveCount(0);
  await comparison.getByRole('button', { name: '撤回建议确认' }).click();
  await page.getByRole('button', { name: '试算建议峰边界' }).click();
  await page.getByRole('button', { name: '查看试算' }).click();
  await page.getByRole('button', { name: '确认保留复核' }).click();
  const audited = await download();
  expect(audited.rows[0].result).toEqual(standard.rows[0].result);
  expect(audited.acceptedInterferenceCurves).toEqual([]);
  expect(audited.manualReviews[0].source).toBe('interference');
  await expect(adopt).toHaveCount(0);
  await page.getByRole('button', { name: '撤回复核' }).click();
  await adopt.click();
  await page.getByLabel('预期峰顶 (min)').fill('1.001');
  await expect(comparison).toHaveCount(0);
  await launch.click();
  expect((await download()).acceptedInterferenceCurves).toEqual([]);
  expect(sent).toEqual([]);
});
