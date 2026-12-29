import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnalysisInput, WorkerMessage } from '@/engine/analysis';
import { runAnalysis } from '@/engine/analysis';
import { defaultPlan } from '@/types/analysis';
import { useCurveStore } from '../curveStore';
import { useAnalysisStore } from '../analysisStore';

const harness = vi.hoisted(() => {
  class WorkerDouble {
    onmessage?: (event: { data: WorkerMessage }) => void;
    onerror?: () => void;
    input?: AnalysisInput;
    stopped = false;
    postMessage(input: AnalysisInput) {
      this.input = input;
      workers.push(this);
    }
    terminate() { this.stopped = true; }
    report() {
      this.onmessage?.({ data: { progress: { tool: 'align', step: 2, steps: 5, processed: 1, total: 2 } } });
    }
    complete() {
      if (!this.input) throw new Error('not started');
      this.onmessage?.({ data: { result: runAnalysis(this.input), timings: { durationMs: 9, tools: { align: 3 } } } });
    }
  }
  const workers: WorkerDouble[] = [];
  return { WorkerDouble, workers };
});
vi.mock('@/workers/analysis.worker?worker', () => ({ default: harness.WorkerDouble }));

const analysis = useAnalysisStore.getState;
const curves = useCurveStore.getState;

describe('worker progress lifetime', () => {
  beforeEach(() => {
    vi.stubGlobal('__TRACKING_ENABLED__', false);
    useCurveStore.setState(useCurveStore.getInitialState(), true);
    curves().addCurves([
      { name: 'target', data: [[0, 0], [1, 0], [2, 6], [3, 0]] },
      { name: 'base', data: [[0, 0], [1, 6], [2, 0], [3, 0]] },
    ]);
    curves().setAllCurvesVisibility(true);
    analysis().configure({ ...defaultPlan, align: true });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    analysis().resetSession();
    harness.workers.length = 0;
  });

  it('cancels in progress and rejects all late progress and offset updates', () => {
    analysis().run();
    const old = harness.workers[0];
    old.report();
    expect(analysis().progress?.tool).toBe('align');
    analysis().cancel();
    expect(old.stopped).toBe(true);
    analysis().run();
    old.complete();
    old.report();
    expect(analysis().pending).toBe(true);
    expect(analysis().progress).toBeUndefined();
    const [target] = curves().stagingOrder;
    expect(curves().offsets[target].xOffset).toBe(0);
    harness.workers[1].complete();
    expect(analysis().timings?.durationMs).toBe(9);
    expect(analysis().progress).toBeUndefined();
    expect(curves().offsets[target].xOffset).toBe(-1);
  });

  it('invalidates pending results if an input is removed and makes worker failures retryable', () => {
    analysis().run();
    const first = harness.workers[0];
    first.onerror?.();
    expect(analysis().error).toContain('中断');
    expect(analysis().pending).toBe(false);
    analysis().run();
    const next = harness.workers[1];
    const [target] = curves().stagingOrder;
    curves().removeCurves([target]);
    next.complete();
    expect(next.stopped).toBe(true);
    expect(analysis().result).toBeUndefined();
    expect(curves().offsets[target]).toBeUndefined();
  });
});
