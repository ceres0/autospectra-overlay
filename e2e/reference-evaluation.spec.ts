import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

async function importJson(page: Page, json: string) {
  const choosing = page.waitForEvent('filechooser');
  await page.getByRole('button',{ name: '导入标注并核对' }).click();
  const chooser = await choosing;
  await chooser.setFiles({ name: 'private-reference-017.json', mimeType: 'application/json', buffer: Buffer.from(json) });
}

async function exported(page: Page, name: string) {
  const event = page.waitForEvent('download');
  await page.getByRole('button', { name }).click();
  const file = await event;
  return readFile(await file.path(), 'utf8');
}

test('standalone reference stays local, gives CLI results and handles incomplete input', async ({page}) => {
  const posts: string[] = [];
  page.on('request', req => { if (req.method() !== 'GET') posts.push(req.url()); });
  await page.goto('');
  await page.getByRole('button',{ name:'峰分析' }).click();
  await page.getByText('人工标注评测',{ exact:true }).click();
  await expect(page.getByRole('button',{name:'导出空白标注模板'})).toBeDisabled();
  await importJson(page,await readFile('test/fixtures/peaks-example.json','utf8'));
  const scores=page.getByLabel('人工标注核对结果');
  await expect(scores).toContainText('标注 2 · 检出 3 · 命中 2');
  await expect(scores).toContainText('误检 1 · 漏检 0');
  await expect(scores).toContainText('精确率 66.67%');
  await expect(scores).toContainText('自动面积一致率 50%');
  const report=await exported(page,'下载评测统计');
  expect(report).not.toMatch(/"(?:data|labels|fingerprint)"\s*:|private-reference/);
  expect(JSON.parse(report).automatic.summary.f1).toBe(.8);
  await importJson(page,'invalid');
  await expect(page.getByRole('alert')).toContainText('JSON');
  await expect(scores).toHaveCount(0);
  expect(posts).toEqual([]);
});

test('workspace references require independent labels, original samples and full measurement', async ({page}) => {
  const posts:string[]=[];
  page.on('request',req=>{if(req.method()!=='GET')posts.push(req.url());});
  await page.goto('');
  await page.locator('input[type=file]').first().setInputFiles('e2e/fixtures/sample.csv');
  await page.getByTitle('勾选纳入叠图区').click();
  await page.getByRole('button',{name:'峰分析'}).click();
  await page.getByText('人工标注评测',{exact:true}).click();
  const blank=await exported(page,'导出空白标注模板');
  expect(blank).not.toMatch(/sample|filename|\.csv|"(?:data|apex|area)"\s*:/);
  const reference=JSON.parse(blank);
  expect(Object.keys(reference.curves[0]).sort()).toEqual(['curve', 'fingerprint', 'labels', 'points']);
  expect(reference.curves[0].labels).toBeNull();
  expect(reference.curves[0].fingerprint).toMatch(/^[0-9a-f]{64}$/);
  await page.getByRole('button',{name:'运行分析'}).click();
  const measurement=page.getByLabel('分析结果');
  await expect(measurement).toContainText('总面积 533');
  await importJson(page,blank);
  await expect(page.getByRole('alert')).toContainText('尚未标注');
  reference.rtTolerance=0.01;
  reference.areaTolerancePct=5;
  reference.curves[0].labels=[{rt:22,area:227}];
  await importJson(page,JSON.stringify(reference));
  const scores=page.getByLabel('人工标注核对结果');
  await expect(scores).toContainText('自动面积一致率 0%');
  await measurement.getByRole('button',{name:'调整边界'}).click();
  await measurement.getByLabel('左界（原始 X）').fill('17');
  await measurement.getByLabel('右界（原始 X）').fill('26');
  await measurement.getByRole('button',{name:'应用并重算'}).click();
  await expect(scores).toHaveCount(0);
  await importJson(page,JSON.stringify(reference));
  await expect(scores).toContainText('自动面积一致率 0%');
  await expect(scores).toContainText('调整后 100%');
  const output=await exported(page,'下载评测统计');
  expect(output).not.toMatch(/fingerprint|sample.csv|labels|private-reference/);
  expect(JSON.parse(output).edits).toBe(1);
  reference.curves[0].fingerprint='0'.repeat(64);
  await importJson(page,JSON.stringify(reference));
  await expect(page.getByRole('alert')).toContainText('顺序不匹配');
  await expect(scores).toHaveCount(0);
  expect(posts).toEqual([]);
});

test('the three-channel demo binds the independent reference to the actual measurement', async ({page}) => {
  await page.goto('');
  await page.locator('input[type=file]').first().setInputFiles('test/fixtures/agent-assurance.csv');
  await page.getByTitle('将该文件夹全部曲线纳入叠图区').click();
  await page.getByRole('button',{name:'峰分析'}).click();
  await page.getByLabel('最小突出度').fill('22');
  await page.getByRole('button',{name:'运行分析'}).click();
  await expect(page.getByLabel('分析结果')).toContainText('共 3 个峰');
  await page.getByText('人工标注评测',{exact:true}).click();
  const references=await readFile('test/fixtures/agent-assurance.labels.json','utf8');
  await importJson(page,references);
  const panel=page.getByLabel('人工标注核对结果');
  await expect(panel).toContainText('自动面积一致率 100%（3/3）');
  await page.getByLabel('最小突出度').fill('12.5');
  await expect(panel).toHaveCount(0);
  await page.getByRole('button',{name:'运行分析'}).click();
  await expect(page.getByLabel('分析结果')).toContainText('共 4 个峰');
  await importJson(page,references);
  await expect(panel).toContainText('精确率 75%');
  await expect(panel).toContainText('曲线 3 · 误检 1 · 漏检 0');
  await expect(panel).toContainText('自动面积一致率 100%（3/3）');
});
