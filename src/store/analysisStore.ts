import { create } from 'zustand';
import AnalysisWorker from '@/workers/analysis.worker?worker';
import type { AnalysisInput, AnalysisResult, WorkerResult } from '@/engine/analysis';
import { defaultPlan, isAnalysisPlan, type AnalysisPlan } from '@/types/analysis';
import { useCurveStore, useUiStore } from './index';
import { track } from '@/lib/track';

interface Session {
  plan: AnalysisPlan;
  workspaceRevision: number;
  pending: boolean;
  result?: AnalysisResult;
  error?: string;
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
    set({ pending: false, result: undefined, error: undefined });
  }

  function finish(input: AnalysisInput, message: WorkerResult) {
    clear();
    if ('error' in message) {
      set({ error: message.error });
      return;
    }
    if (input.plan.align) {
      const state = useCurveStore.getState();
      const offsets = { ...state.offsets };
      let changed = false;
      for (const row of message.result.rows) {
        if (!row.error && row.alignment === 'aligned' && offsets[row.id]?.xOffset !== row.xOffset) {
          offsets[row.id] = { xOffset: row.xOffset, yOffset: offsets[row.id]?.yOffset ?? 0 };
          changed = true;
        }
      }
      if (changed) {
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
  } else if (state.curves !== before.curves || state.offsets !== before.offsets
    || state.stagingOrder !== before.stagingOrder || state.visibleCurves !== before.visibleCurves
    || (session.plan.align && state.locked !== before.locked)) {
    session.cancel();
  }
});

useUiStore.subscribe(({ xRange }, before) => {
  const session = useAnalysisStore.getState();
  if (session.plan.scope === 'viewport' && (xRange[0] !== before.xRange[0] || xRange[1] !== before.xRange[1])) {
    session.cancel();
  }
});
