import { expect, test } from '@playwright/test';

test('invalid rows stay out of the chart and accepted files retain their channel labels', async ({ page }) => {
  await page.goto('');
  const upload = page.locator('input[type=file]').first();
  await upload.setInputFiles({
    name: 'bad.csv', mimeType: 'text/csv', buffer: Buffer.from('# export\nTime,A,B\n0,1,2\n1,3\n2,4,5\n'),
  });
  await expect(page.getByText('解析错误')).toBeVisible();
  await expect(page.getByText(/第 4 行列数不符/)).toBeVisible();
  await expect(page.getByTitle('勾选纳入叠图区')).toHaveCount(0);
  await upload.setInputFiles('test/fixtures/demo.csv');
  await expect(page.getByText('demo_Shifted', { exact: true })).toBeVisible();
  await expect(page.getByText('demo_Reference', { exact: true })).toBeVisible();
  await expect(page.getByText('解析错误')).toHaveCount(0);
  await page.getByRole('button', { name: '峰分析' }).click();
  await expect(page.getByRole('button', { name: '运行分析' })).toBeDisabled();
  await expect(page.getByLabel('分析指令')).toHaveCount(0);
  await page.getByTitle('勾选纳入叠图区').first().click();
  await page.getByRole('button', { name: '运行分析' }).click();
  await expect(page.getByRole('region', { name: '分析结果' })).toContainText('共 3 个峰');
});
