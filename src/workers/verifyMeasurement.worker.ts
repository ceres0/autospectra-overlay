import { reproduce, type Reproduction, type ReproductionResult } from '@/engine/verifyMeasurement';

self.onmessage = ({ data }: MessageEvent<Reproduction>) => {
  let verdict: ReproductionResult;
  try {
    verdict = reproduce(data);
  } catch {
    verdict = { ok: false, issue: 'measurement' };
  }
  self.postMessage(verdict);
};
