import { create } from 'zustand';
import AnalysisWorker from '@/workers/analysis.worker?worker';
import { rawRange, type AnalysisInput, type AnalysisResult, type WorkerMessage, type WorkerResult,
  type Timings, type ToolProgress } from '@/engine/analysis';
import { reviseBounds } from '@/engine/review';
import { defaultPlan, isAnalysisPlan, type AnalysisPlan } from '@/types/analysis';
import { useCurveStore, useUiStore } from './index';
import { track } from '@/lib/track';
import { generatePlan } from '@/lib/assistant';
import type { AssistantRequest, PlanningReceipt } from '@/types/planning';

interface Session {
  plan: AnalysisPlan;
  workspaceRevision: number;
  pending: boolean;
  planning: boolean;
  propose: (request: AssistantRequest) => Promise<boolean>;
  applyTask: (expected: AnalysisInput, plan: AnalysisPlan, result: AnalysisResult) => boolean;
  receipt?: PlanningReceipt;
  cancelPlanning: () => void;
  result?: AnalysisResult;
  progress?: ToolProgress;
  timings?: Timings;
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

export function stillCurrent(expected: AnalysisInput) {
  const live = analysisInput(expected.plan);
  return (expected.plan.scope === 'full' || expected.viewport.every((x, i) => x === live.viewport[i]))
    && expected.curves.length === live.curves.length
    && expected.curves.every((c, i) => c.id === live.curves[i].id && c.data === live.curves[i].data
      && c.xOffset === live.curves[i].xOffset && c.locked === live.curves[i].locked);
}

// This session survives accordion collapse but never enters persistence or undo history.
// It holds only indices and scalar measurements. The raw points stay in curveStore.
export const useAnalysisStore = create<Session>((set, get) => {
  let current: Worker | undefined;
  let planner: AbortController | undefined;

  function cancelPlanning() {
    if (!planner) return;
    planner.abort();
    planner = undefined;
    set({ planning: false });
  }

  function clear() {
    cancelPlanning();
    current?.terminate();
    current = undefined;
    set({ pending: false, result: undefined, error: undefined, progress: undefined,
      timings: undefined, curveIndex: 0, peakIndex: 0 });
  }

  function finish(input: AnalysisInput, message: WorkerResult | { result: AnalysisResult; timings?: Timings }) {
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
    set({ result: message.result, timings: message.timings });
  }

  return {
    plan: defaultPlan,
    workspaceRevision: 0,
    pending: false,
    planning: false,
    cancelPlanning,
    applyTask(expected, plan, result) {
      if (planner || get().pending || !stillCurrent(expected) || !isAnalysisPlan(plan)) return false;
      get().configure(plan);
      finish({ ...expected, plan }, { result });
      return true;
    },
    async propose(task) {
      if (get().pending || planner) return false;
      const request = new AbortController();
      planner = request;
      set({ planning: true });
      try {
        const next = await generatePlan(task, request.signal);
        if (request.signal.aborted) return false;
        planner = undefined;
        set({ planning: false });
        get().configure(next.plan);
        set({ receipt: next.receipt });
        return true;
      } catch (error) {
        if (request.signal.aborted) return false;
        planner = undefined;
        set({ planning: false });
        throw error;
      }
    },
    curveIndex: 0,
    peakIndex: 0,
    reviewOpen: false,
    setReviewOpen: reviewOpen => set({ reviewOpen }),
    selectPeak: (curveIndex, peakIndex) => set({ curveIndex, peakIndex }),
    adjustBounds(bounds) {
      cancelPlanning();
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
      set(s => ({ plan: defaultPlan, receipt: undefined, workspaceRevision: s.workspaceRevision + 1 }));
    },
    configure(plan) {
      clear();
      set({ plan, receipt: undefined });
    },
    run() {
      if (planner) return;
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
        worker.onmessage = ({ data }: MessageEvent<WorkerMessage>) => {
          if (worker !== current) return;
          if ('progress' in data) set({ progress: data.progress });
          else finish(input, data);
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
