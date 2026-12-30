/** No labels, runs, names, channel identities or cohort membership enter the engine. */
import { readFileSync } from 'node:fs';
import { candidates, selectTarget } from '../../../src/engine/targeted.ts';
import { alternatives } from '../../../src/engine/resolution.ts';
import { companionEvidence } from '../../../src/engine/companionPeaks.ts';
import { checkNoise } from '../../../src/engine/specificity.ts';

const read = (name) =>
  JSON.parse(readFileSync(new URL('../../../src/engine/' + name, import.meta.url), 'utf8'));
const model = read('mrm-trees.json');
const trained = { rank: read('mrm-drift.json'), interval: read('mrm-window.json'), fallback: model.window };
function measure([times, signal, center]) {
  const data = times.map((t, i) => [t, signal[i]]);
  const options = candidates(data, center);
  const standard = selectTarget(options, model);
  const { first, suggestion } = alternatives(data, center, options, standard, trained);
  const peak = suggestion.peak ?? first.peak ?? standard.peak;
  if (peak !== (suggestion.peak ?? standard.peak)) throw Error('Unexpected D fallback');
  return { peak, action: suggestion.action, check: checkNoise(data, center, standard, peak) };
}
const rows = JSON.parse(readFileSync(0, 'utf8'));
if (process.argv.includes('--compare')) {
  const { items, peers } = rows;
  process.stdout.write(
    JSON.stringify(
      items.map(([target, others]) =>
        companionEvidence(
          target,
          others.map((i) => peers[i]),
        ),
      ),
    ),
  );
} else {
  process.stdout.write(JSON.stringify(rows.map(measure)));
}
