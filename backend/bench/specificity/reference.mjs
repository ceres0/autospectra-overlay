/** Local-only reference comparison. Inputs are time series, an independent expected time,
 * an already measured peak time, and prior, explicitly reviewed controls. */
import { readFileSync } from 'node:fs';
import { compareProfiles } from '../../../src/engine/referenceProfile.ts';

const { profiles, queries } = JSON.parse(readFileSync(0, 'utf8'));
function points([x, y]) {
  return x.map((t, i) => [t, y[i]]);
}
const groups = profiles.map(([kept, removed]) => ({
  retained: kept.map(points),
  removed: removed.map(points),
}));
const result = queries.map(([trace, center, rt, index]) =>
  compareProfiles(points(trace), center, rt, groups[index]),
);
process.stdout.write(JSON.stringify(result));
