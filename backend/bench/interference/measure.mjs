/** Offline measurement bridge. Each item contains only time, response and method center. */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { candidates, selectTarget } from '../../../src/engine/targeted.ts';
import { alternatives } from '../../../src/engine/resolution.ts';

const basedir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../src/engine');
const read = (name) => JSON.parse(readFileSync(resolve(basedir, name), 'utf8'));
const model = read('mrm-trees.json');
const trained = { rank: read('mrm-drift.json'), interval: read('mrm-window.json'), fallback: model.window };
const classification = process.argv.includes('--classify');
const forecasts = JSON.parse(readFileSync(0, 'utf8')).map(([times, y, center]) => {
  const data = times.map((x, i) => [x, y[i]]);
  const pool = candidates(data, center);
  const old = selectTarget(pool, model);
  const { first, second, third, suggestion } = alternatives(data, center, pool, old, trained);
  if (classification) {
    const rt = old.peak?.rt ?? null;
    // The original EIC evaluation was sealed at stage C.
    return [rt, first.peak?.rt ?? rt, third.peak?.rt ?? rt, third.action, old.score ?? null];
  }
  return [old, first, second, third, suggestion];
});
process.stdout.write(JSON.stringify(forecasts));
