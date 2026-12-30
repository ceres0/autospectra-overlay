import { readFileSync } from 'node:fs';
import { reportAdvice } from '../../../src/engine/noisePolicy.ts';

const trials = JSON.parse(readFileSync(0, 'utf8')).map(([check, peers, profile]) => ({
  H: reportAdvice(check),
  I: reportAdvice(check, peers),
  HG: reportAdvice(check, undefined, profile),
  J: reportAdvice(check, peers, profile),
}));
process.stdout.write(JSON.stringify(trials));
