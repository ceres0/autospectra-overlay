import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('弱峰判别单独导出，同次进样授权只对当前选择有效', async ({ page }) => {
  const unexpected: string[] = [];
  page.on('request', (r) => {
    if (r.method() !== 'GET' || (!r.url().startsWith('http://localhost:5180/') && !r.url().startsWith('data:')))
      unexpected.push(r.url());
  });
  const files = [1, 1.04].map((center, i) => ({
    name: 'synthetic-sensitive-' + i + '.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      [
        'Time,Value',
        ...Array.from({ length: 101 }, (_, k) => {
          const t = k / 50;
          return t + ',' + (500 * Math.exp(-0.5 * ((t - center) / 0.08) ** 2)).toFixed(9);
        }),
      ].join('\n'),
    ),
  }));
  await page.goto('');
  await page.locator('input[type=file]').first().setInputFiles(files);
  const include = page.getByTitle('勾选纳入叠图区');
  await expect(include).toHaveCount(2);
  await include.first().click();
  await include.first().click();
  await page.getByRole('button', { name: '峰分析' }).click();
  await page.locator('summary').filter({ hasText: '靶向峰分析' }).click();
  const time = page.getByLabel('预期峰顶 (min)');
  await time.fill('1');
  await page.getByLabel('比较干扰峰和积分边界').check();
  const noise = page.getByLabel('区分弱峰与噪声');
  await expect(noise).not.toBeChecked();
  const launch = page.getByRole('button', { name: '在本机分析 2 条曲线' });
  const measured = page.getByLabel('靶向测量结果');
  const save = async () => {
    const waiting = page.waitForEvent('download');
    await page.getByRole('button', { name: '导出靶向结果' }).click();
    const result = await readFile(await (await waiting).path(), 'utf8');
    expect(result).not.toMatch(/synthetic-sensitive|\.csv|"(?:signals|features|name|pointsArray|data)":/);
    return JSON.parse(result);
  };
  await launch.click();
  const original = await save();
  expect(original.specificity).toBeUndefined();
  await noise.check();
  await expect(measured).toHaveCount(0);
  const same = page.getByLabel(/确认全部为同次进样/);
  await expect(same).not.toBeChecked();
  await launch.click();
  const evidence = page.getByLabel('弱峰与噪声判别', { exact: true });
  await expect(evidence).toContainText('连续');
  await evidence.locator('summary').click();
  await expect(evidence).toContainText('有效差分');
  const single = await save();
  expect(single.specificity).toMatchObject({ version: 'E', advisoryOnly: true });
  expect(single.rows[0].specificity.companions).toBeUndefined();
  await same.check();
  await expect(measured).toHaveCount(0);
  await launch.click();
  await expect(evidence).toContainText('1 条可对照');
  const joint = await save();
  expect(joint.specificity).toMatchObject({ version: 'F', mode: 'same-injection', advisoryOnly: true });
  expect(joint.manualReviews).toEqual([]);
  expect(joint.acceptedInterferenceCurves).toEqual([]);
  for (let i = 0; i < 2; i++) {
    expect(joint.rows[i].result).toEqual(original.rows[i].result);
    expect(joint.rows[i].proposal).toEqual(original.rows[i].proposal);
    expect(joint.rows[i].specificity.check).toEqual(single.rows[i].specificity.check);
    expect(joint.rows[i].specificity.companions.available).toBe(1);
  }
  await time.fill('1.02');
  await expect(same).not.toBeChecked();
  await expect(measured).toHaveCount(0);
  expect(unexpected).toEqual([]);
});
