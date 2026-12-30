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
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出靶向结果' }).click();
  const text = await readFile(await (await download).path(), 'utf8');
  expect(text).not.toMatch(/private-unknown|\.csv|"(?:signals|features|data|name)":/);
  const report = JSON.parse(text);
  expect(report.areaUnit).toBe('response*s');
  expect(report.rows[0].result.peak.integral.area).toBeGreaterThan(0);
  await page.getByLabel('原始 X 单位').selectOption('s');
  await expect(result).toHaveCount(0);
  await start.click();
  await expect(result).toContainText('本条未计算');
  await time.fill('0.02');
  await expect(result).toHaveCount(0);
  expect(await measurement.innerText()).toEqual(original);
  expect(unexpected).toEqual([]);
});
