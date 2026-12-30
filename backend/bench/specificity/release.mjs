import { readFileSync } from 'node:fs';
import { reportability } from '../../../src/engine/reportability.ts';
const data = JSON.parse(readFileSync(0, 'utf8'));
process.stdout.write(
  JSON.stringify(
    data.map(([check, peers, history]) => ({
      K0: reportability(check),
      KC: reportability(check, peers),
      KR: reportability(check, undefined, history),
      K: reportability(check, peers, history),
    })),
  ),
);
