/**
 * Replay the compiled, self-contained Worker on a blank Chromium page.
 * Receives only measurement inputs on stdin. No HTTP server, no references.
 */
import { chromium } from '@playwright/test';
import { readFile, readdir } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { createHash } from 'node:crypto';

const assets = new URL('../dist/assets/', import.meta.url);
const files = (await readdir(assets)).filter((name) => /^targeted\.worker-[A-Za-z0-9_-]+\.js$/.test(name));
if (files.length !== 1) throw new Error('Run npm run build to create one production worker');
const code = await readFile(new URL(files[0], assets), 'utf8');
const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ offline: true, serviceWorkers: 'block' });
  await context.route('**/*', (route) => route.abort());
  const page = await context.newPage();
  await page.evaluate((source) => {
    const url = URL.createObjectURL(new Blob([source], { type: 'application/javascript' }));
    const instance = new Worker(url);
    globalThis.replaySignals = (job) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('worker timed out')), 60000);
        instance.onerror = instance.onmessageerror = () => reject(new Error('worker failed'));
        instance.onmessage = ({ data }) => {
          if (data.kind === 'progress') return;
          clearTimeout(timer);
          if (data.kind === 'done') resolve(data.report);
          else reject(new Error('invalid replay batch'));
        };
        instance.postMessage(job);
      });
  }, code);
  console.log(
    JSON.stringify({
      chromium: browser.version(),
      workerDigest: createHash('sha256').update(code).digest('hex'),
    }),
  );
  const stream = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of stream) {
    const input = JSON.parse(line);
    const report = await page.evaluate((job) => globalThis.replaySignals(job), input);
    console.log(JSON.stringify(report));
  }
} finally {
  await browser.close();
}
