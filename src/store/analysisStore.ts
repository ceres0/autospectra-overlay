import { create } from 'zustand';
import AnalysisWorker from '@/workers/analysis.worker?worker';
import { rawRange, type AnalysisInput, type AnalysisResult, type WorkerResult } from '@/engine/analysis';
import { reviseBounds } from '@/engine/review';
import { defaultPlan, isAnalysisPlan, type AnalysisPlan } from '@/types/analysis';
import { useCurveStore, useUiStore } from './index';
import { track } from '@/lib/track';

interface Session {
  plan: AnalysisPlan;
  workspaceRevision: number;
  pending: boolean;
  result?: AnalysisResult;
  error?: string;
  curveIndex: number;
  peakIndex: number;
  reviewOpen: boolean;
  setReviewOpen: (open: boolean) => void;
  selectPeak: (curveIndex: number, peakIndex: number) => void;
  adjustBounds: (bounds: [number, number] | null) => void;
  configure: (plan: AnalysisPlan) => void;
  run: () => void;
  cancel: () => void;
  resetSession: () => void;
}

export function analysisInput(plan: AnalysisPlan): AnalysisInput {
  const { curves, stagingOrder, visibleCurves, offsets, locked } = useCurveStore.getState();
  return {
    plan, viewport: useUiStore.getState().xRange,
    curves: stagingOrder.filter(id => visibleCurves[id] && curves[id]).map(id => ({
      id, data: curves[id].data, xOffset: offsets[id]?.xOffset ?? 0, locked: !!locked[id],
    })),
  };
}

// This session survives accordion collapse but never enters persistence or undo history.
// It holds only indices and scalar measurements. The raw points stay in curveStore.
export const useAnalysisStore = create<Session>((set, get) => {
  let current: Worker | undefined;

  function clear() {
    current?.terminate();
    current = undefined;
    set({ pending: false, result: undefined, error: undefined, curveIndex: 0, peakIndex: 0 });
  }

  function finish(input: AnalysisInput, message: WorkerResult) {
    clear();
    if ('error' in message) {
      set({ error: message.error });
      return;
    }
    if (input.plan.align) {
      const state = useCurveStore.getState();
      const offsets: typeof state.offsets = {};
      for (const row of message.result.rows) {
        if (!row.error && row.alignment === 'aligned' && state.offsets[row.id]?.xOffset !== row.xOffset) {
          offsets[row.id] = { xOffset: row.xOffset, yOffset: state.offsets[row.id]?.yOffset ?? 0 };
        }
      }
      if (Object.keys(offsets).length) {
        state.applyAlignmentOffsets(offsets);
        track('auto_overlay', { status: 'ok' });
      }
    }
    set({ result: message.result });
  }

  return {
    plan: defaultPlan,
    workspaceRevision: 0,
    pending: false,
    curveIndex: 0,
    peakIndex: 0,
    reviewOpen: false,
    setReviewOpen: reviewOpen => set({ reviewOpen }),
    selectPeak: (curveIndex, peakIndex) => set({ curveIndex, peakIndex }),
    adjustBounds(bounds) {
      const { result, plan, curveIndex, peakIndex } = get();
      const row = result?.rows[curveIndex];
      if (!result || !row) return;
      const data = useCurveStore.getState().curves[row.id].data;
      const roi = plan.scope === 'viewport' ? useUiStore.getState().xRange : undefined;
      const revised = reviseBounds(data, row, peakIndex, bounds, rawRange(roi, row.xOffset));
      const rows = result.rows.map(r => r === row ? revised : r);
      set({ result: { ...result, rows } });
    },
    cancel: clear,
    resetSession() {
      clear();
      set(s => ({ plan: defaultPlan, workspaceRevision: s.workspaceRevision + 1 }));
    },
    configure(plan) {
      clear();
      set({ plan });
    },
    run() {
      clear();
      const input = analysisInput(get().plan);
      if (!isAnalysisPlan(input.plan)) {
        set({ error: '突出度应为 0–100%，最小峰距应为非负数。' });
        return;
      }
      try {
        const worker = new AnalysisWorker();
        current = worker;
        set({ pending: true });
        worker.onmessage = (event: MessageEvent<WorkerResult>) => {
          if (worker === current) finish(input, event.data);
        };
        worker.onerror = worker.onmessageerror = () => {
          if (worker === current) finish(input, { error: '分析中断，请重试。' });
        };
        worker.postMessage(input);
      } catch {
        finish(input, { error: '无法启动分析，请重试。' });
      }
    },
  };
});

useCurveStore.subscribe((state, before) => {
  const session = useAnalysisStore.getState();
  if (state.curves !== before.curves && !Object.keys(state.curves).length) {
    session.configure(defaultPlan);
  } else if (state.stagingOrder !== before.stagingOrder || state.visibleCurves !== before.visibleCurves
    || (session.plan.align && state.locked !== before.locked)
    || ((state.curves !== before.curves || state.offsets !== before.offsets) && state.stagingOrder.some(id =>
      state.curves[id]?.data !== before.curves[id]?.data || state.offsets[id]?.xOffset !== before.offsets[id]?.xOffset))) {
    session.cancel();
  }
});

useUiStore.subscribe(({ xRange }, before) => {
  const session = useAnalysisStore.getState();
  if (session.plan.scope === 'viewport' && (xRange[0] !== before.xRange[0] || xRange[1] !== before.xRange[1])) {
    session.cancel();
  }
});
