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
  const same = page.getByLabel(/确认全部待测曲线为同次进样/);
  await expect(same).not.toBeChecked();
  await launch.click();
  const evidence = page.getByLabel('弱峰与噪声判别', { exact: true });
  await expect(evidence).toContainText('连续');
  await evidence.locator('summary').click();
  await expect(evidence).toContainText('有效差分');
  const single = await save();
  expect(single.specificity).toMatchObject({ version: 'L', advisoryOnly: true });
  expect(single.rows[0].specificity.companions).toBeUndefined();
  await same.check();
  await expect(measured).toHaveCount(0);
  await launch.click();
  await expect(evidence).toContainText('1 条可对照');
  const joint = await save();
  expect(joint.specificity).toMatchObject({ version: 'L', mode: 'same-injection', advisoryOnly: true });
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

test('独立历史对照只影响关联曲线的建议，试算和导出保留原序号', async ({ page }) => {
  await page.goto('');
  const files = [600, 605, 610].map((scale, i) => ({
    name: 'private-signal-' + i + '.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      [
        'Time,Value',
        ...Array.from({ length: 201 }, (_, j) => {
          const t = j / 100;
          return t + ',' + (2 + scale * Math.exp(-0.5 * ((t - 1) / 0.047) ** 2)).toFixed(12);
        }),
      ].join('\n'),
    ),
  }));
  await page.locator('input[type=file]').first().setInputFiles(files);
  const include = page.getByTitle('勾选纳入叠图区');
  await expect(include).toHaveCount(3);
  for (let i = 0; i < 3; i++) await include.first().click();
  await page.getByRole('button', { name: '峰分析' }).click();
  await page.locator('summary').filter({ hasText: '靶向峰分析' }).click();
  await page.getByLabel('预期峰顶 (min)').fill('1');
  await page.getByLabel('比较干扰峰和积分边界').check();
  await page.getByLabel('区分弱峰与噪声').check();
  const controls = page.locator('summary').filter({ hasText: '历史对照' });
  await controls.click();
  const target = page.getByRole('combobox', { name: '待测曲线', exact: true });
  await expect(target.locator('option')).toHaveCount(4);
  const chosen = await target.locator('option').allTextContents();
  const index = (k: number) => String(chosen.findIndex((t) => t.includes('private-signal-' + k)));
  const q = index(1);
  expect(Number(q)).toBeGreaterThan(0);
  await target.selectOption(q);
  for (const [k, role] of new Map([
    [0, 'removed'],
    [2, 'removed'],
  ])) {
    await page.getByRole('combobox', { name: '历史参考曲线', exact: true }).selectOption(index(k));
    await page.getByRole('combobox', { name: '该参考的人工结论', exact: true }).selectOption(role);
    await page.getByRole('button', { name: '确认添加对照' }).click();
  }
  await expect(page.getByLabel(/确认全部待测曲线为同次进样/)).toHaveCount(0);
  await page.getByRole('button', { name: '在本机分析 1 条曲线' }).click();
  const panel = page.getByLabel('弱峰与噪声判别', { exact: true });
  await expect(panel).toContainText('建议不报告');
  await expect(panel).toContainText('历史参考');
  await page.getByRole('button', { name: '试算积分边界' }).click();
  await page.getByLabel('左界 (min)').fill('.85');
  await page.getByLabel('右界 (min)').fill('1.15');
  await page.getByRole('button', { name: '查看试算' }).click();
  await page.getByRole('button', { name: '确认保留复核' }).click();
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出靶向结果' }).click();
  const text = await readFile(await (await pending).path(), 'utf8');
  expect(text).not.toMatch(/private-signal|\.csv|"(?:signals|features|name|data)":/);
  const content = JSON.parse(text);
  expect(content.rows).toHaveLength(1);
  expect(content.rows[0].curve).toBe(Number(q));
  expect(content.rows[0].specificity.advice.reason).toBe('profile');
  expect(content.manualReviews[0].curve).toBe(Number(q));
  expect(content.specificity.controls).toHaveLength(2);
  await page.getByRole('button', { name: '移除 ' + index(0) + ' 号对照' }).click();
  await expect(panel).toHaveCount(0);
  await page.getByLabel('预期峰顶 (min)').fill('1.01');
  await expect(controls).toContainText('历史对照（0）');
});
