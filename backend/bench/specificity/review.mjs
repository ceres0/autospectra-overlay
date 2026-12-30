import { readFileSync } from 'node:fs';
import { weakPeakReview } from '../../../src/engine/weakPeakReview.ts';
const data = JSON.parse(readFileSync(0, 'utf8'));
process.stdout.write(
  JSON.stringify(
    data.map(([check, peers, history]) => ({
      L0: weakPeakReview(check),
      LC: weakPeakReview(check, peers),
      LR: weakPeakReview(check, undefined, history),
      L: weakPeakReview(check, peers, history),
    })),
  ),
);
