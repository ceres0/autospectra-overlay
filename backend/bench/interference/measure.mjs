/** Offline measurement bridge. Each item contains only time, response and method center. */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { candidates, selectTarget } from '../../../src/engine/targeted.ts';
import { assessInterference } from '../../../src/engine/interference.ts';
import { resolveClosePeaks } from '../../../src/engine/closePeaks.ts';
import { adaptiveProposal } from '../../../src/engine/transfer.ts';

const basedir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../src/engine');
const read = (name) => JSON.parse(readFileSync(resolve(basedir, name), 'utf8'));
const model = read('mrm-trees.json');
const trained = { rank: read('mrm-drift.json'), interval: read('mrm-window.json'), fallback: model.window };
const classification = process.argv.includes('--classify');
const forecasts = JSON.parse(readFileSync(0, 'utf8')).map(([times, y, center]) => {
  const data = times.map((x, i) => [x, y[i]]);
  const pool = candidates(data, center);
  const old = selectTarget(pool, model);
  const first = assessInterference(data, center, old);
  const second = adaptiveProposal(data, center, pool, old, first, trained);
  const current = resolveClosePeaks(data, center, old, second);
  if (classification) {
    const rt = old.peak?.rt ?? null;
    return [rt, first.peak?.rt ?? rt, current.peak?.rt ?? rt, current.action, old.score ?? null];
  }
  return [old, first, second, current];
});
process.stdout.write(JSON.stringify(forecasts));
