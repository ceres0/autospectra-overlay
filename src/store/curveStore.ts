import { create } from 'zustand';
import { temporal, TemporalState } from 'zundo';
import type { CurveData, LineStyle, BraceAnnotation, PointLabel } from '@/types';
import { clampScale } from '@/components/chart/curveScaleMath';
import {
  classifyCurve,
  SYSTEM_CATEGORIES,
  isSystemCategory,
  type CategoryEntry,
} from '@/parser/classifyCurve';

export const UNDO_COOL_OFF_MS = 400; // zundo handleSet cool-off window

// Zustand calls zundo's handleSet synchronously. Only edits marked with the
// same key may share the pre-gesture snapshot. Discrete actions never defer.
let editKey: string | undefined;
let lastEdit: { key: string; time: number } | undefined;

function continuous(key: string | undefined, apply: () => void) {
  const previous = editKey;
  editKey = key;
  try {
    apply();
  } finally {
    editKey = previous;
  }
}

export interface CurveOffsets {
  xOffset: number;
  yOffset: number;
}

/**
 * Undo-history model (Direction 1): curve data enters zundo history by
 * reference. The store has no `partialize`, so the whole state — including
 * `curves` (full CurveData) — is tracked by zundo. zundo stores references,
 * not deep copies, so memory cost is bounded by `limit` (50 steps).
 * Deletion/alignment/normalization all go through the tracked `set`, so
 * `temporal.undo()` can revert any of them. Curve ids embed a timestamp
 * (`${name}_${Date.now()}_${i}`) which guarantees uniqueness, so replaying a
 * past state never collides with a curve created later.
 */
interface CurveState {
  curves: Record<string, CurveData>;
  offsets: Record<string, CurveOffsets>;
  visibleCurves: Record<string, boolean>;
  stagingOrder: string[];
  layerSpacing: number;
  curveScales: Record<string, number>;
  curveScaleOffsets: Record<string, number>;
  globalScale: number;
  baselineId: string | null;
  locked: Record<string, boolean>;
  braces: BraceAnnotation[];
  pointLabels: PointLabel[];
  categories: CategoryEntry[];
  curveCategory: Record<string, string>;
  // Actions
  addCurves: (newCurves: CurveData[]) => void;
  removeCurves: (ids: string[]) => void;
  setBaseline: (id: string) => void;
  toggleCurveVisibility: (id: string) => void;
  stageCurves: (ids: string[]) => void;
  setAllCurvesVisibility: (visible: boolean) => void;
  setLayerSpacing: (spacing: number) => void;
  setCurveScale: (id: string, scale: number) => void;
  setCurveScaleOffset: (id: string, offset: number) => void;
  setGlobalScale: (s: number) => void;
  resetGlobalScale: () => void;
  normalizeAllPeak: (xRange: [number, number]) => void;
  resetCurveScales: () => void;
  setCurveLineStyle: (id: string, patch: Partial<LineStyle>) => void;
  clearCurveLineStyle: (id: string) => void;
  setStagingOrder: (order: string[]) => void;
  setDisplayName: (id: string, displayName: string) => void;
  addPointLabel: (label: PointLabel) => void;
  updatePointLabel: (id: string, updates: Partial<PointLabel>) => void;
  removePointLabel: (id: string) => void;
  updateBrace: (id: string, updates: Partial<BraceAnnotation>) => void;
  setCurveOffset: (id: string, offset: Partial<CurveOffsets>) => void;
  applyAlignmentOffsets: (newOffsets: Record<string, CurveOffsets>) => void;
  toggleCurveLocked: (id: string) => void;
  createCategory: (name: string) => string;
  renameCategory: (id: string, name: string) => void;
  deleteCategory: (id: string) => void;
  setCurveCategory: (curveId: string, categoryId: string) => void;
  setCurvesCategory: (curveIds: string[], categoryId: string) => void;
  reorderCategories: (order: string[]) => void;
  resetWorkspace: () => void;
}

// For zundo temporal typing
export type CurveStoreWithTemporal = CurveState & {
  temporal: TemporalState<CurveState>;
};

/**
 * Derive baseline from the last visible curve in stagingOrder.
 * stagingOrder semantics: [0] = top of list = top of chart,
 * [last] = bottom of list = bottom of chart = baseline.
 */
export function deriveBaseline(
  stagingOrder: string[],
  visibleCurves: Record<string, boolean>,
): string | null {
  for (let i = stagingOrder.length - 1; i >= 0; i--) {
    if (visibleCurves[stagingOrder[i]]) return stagingOrder[i];
  }
  return null;
}

export const useCurveStore = create<CurveState>()(
  temporal(
    (set): CurveState => ({
      curves: {},
      offsets: {},
      visibleCurves: {},
      stagingOrder: [],
      layerSpacing: 0,
      curveScales: {},
      curveScaleOffsets: {},
      globalScale: 1,
      baselineId: null,
      locked: {},
      braces: [],
      pointLabels: [],
      categories: [...SYSTEM_CATEGORIES],
      curveCategory: {},

      addCurves: (newCurves) =>
        set((state) => {
          const curves = { ...state.curves };
          const offsets = { ...state.offsets };
          const curveCategory = { ...state.curveCategory };

          for (let i = 0; i < newCurves.length; i++) {
            const prefix = `${newCurves[i].name}_${Date.now()}_`;
            let suffix = i;
            while (Object.prototype.hasOwnProperty.call(curves, prefix + suffix)) suffix++;
            const id = prefix + suffix;
            const curve = { ...newCurves[i] };
            curves[id] = curve;
            offsets[id] = { xOffset: 0, yOffset: 0 };
            // Auto-classify on import. Classifier reads metadata; for the
            // filename fast-path (.asc) it uses the metadata fileName field
            // if present, otherwise the curve name is not a reliable source
            // of the extension — so pass the persisted metadata.fileName.
            const filename = curve.metadata?.fileName ?? '';
            curveCategory[id] = classifyCurve(filename, curve.metadata);
          }

          // baselineId is derived (not set here); it will be set on the next
          // toggleCurveVisibility when the user checks a curve into the overlay.
          return { curves, offsets, curveCategory };
        }),

      removeCurves: (ids) =>
        set((s) => {
          const idSet = new Set(ids.filter((id) => id in s.curves));
          const curves = { ...s.curves };
          const offsets = { ...s.offsets };
          const curveScales = { ...s.curveScales };
          const curveScaleOffsets = { ...s.curveScaleOffsets };
          const visibleCurves = { ...s.visibleCurves };
          const curveCategory = { ...s.curveCategory };
          for (const id of idSet) {
            delete curves[id];
            delete offsets[id];
            delete curveScales[id];
            delete curveScaleOffsets[id];
            delete visibleCurves[id];
            delete curveCategory[id];
          }
          const stagingOrder = s.stagingOrder.filter((oid) => !idSet.has(oid));
          return {
            curves,
            offsets,
            curveScales,
            curveScaleOffsets,
            visibleCurves,
            curveCategory,
            stagingOrder,
            baselineId: deriveBaseline(stagingOrder, visibleCurves),
          };
        }),

      // "Set as baseline" = move to the end of stagingOrder. baselineId is derived.
      setBaseline: (id) =>
        set((state) => {
          const stagingOrder = state.stagingOrder.filter((oid) => oid !== id);
          stagingOrder.push(id);
          return {
            stagingOrder,
            baselineId: deriveBaseline(stagingOrder, state.visibleCurves),
          };
        }),

      toggleCurveVisibility: (id) =>
        set((state) => {
          const visibleCurves = { ...state.visibleCurves };
          let stagingOrder = [...state.stagingOrder];
          if (visibleCurves[id]) {
            delete visibleCurves[id];
            stagingOrder = stagingOrder.filter((oid) => oid !== id);
          } else {
            visibleCurves[id] = true;
            if (!stagingOrder.includes(id)) {
              stagingOrder = [...stagingOrder, id];
            }
          }
          return {
            visibleCurves,
            stagingOrder,
            baselineId: deriveBaseline(stagingOrder, visibleCurves),
          };
        }),

      stageCurves: (ids) =>
        set((state) => {
          const visibleCurves = { ...state.visibleCurves };
          const stagingOrder = [...state.stagingOrder];
          const staged = new Set(stagingOrder);
          let changed = false;
          for (const id of ids) {
            if (!state.curves[id] || visibleCurves[id]) continue;
            visibleCurves[id] = true;
            changed = true;
            if (!staged.has(id)) stagingOrder.push(id);
          }
          if (!changed) return state;
          return { visibleCurves, stagingOrder, baselineId: deriveBaseline(stagingOrder, visibleCurves) };
        }),

      setAllCurvesVisibility: (visible) =>
        set((state) => {
          if (visible) {
            const visibleCurves: Record<string, boolean> = {};
            const stagingOrder: string[] = [];
            for (const id of Object.keys(state.curves)) {
              visibleCurves[id] = true;
              stagingOrder.push(id);
            }
            return {
              visibleCurves,
              stagingOrder,
              baselineId: deriveBaseline(stagingOrder, visibleCurves),
            };
          }
          return { visibleCurves: {}, stagingOrder: [], baselineId: null };
        }),

      setLayerSpacing: (spacing) => continuous('layer', () => set({ layerSpacing: spacing })),

      setCurveScale: (id, scale) =>
        continuous('scale:' + id, () => set((state) => ({
          curveScales: { ...state.curveScales, [id]: scale },
        }))),
      setCurveScaleOffset: (id, offset) =>
        continuous('scale-offset:' + id, () => set((state) => ({
          curveScaleOffsets: { ...state.curveScaleOffsets, [id]: offset },
        }))),

      setGlobalScale: (s) => continuous('global', () => set({ globalScale: clampScale(s) })),

      resetGlobalScale: () => set({ globalScale: 1 }),

      normalizeAllPeak: (xRange) =>
        set((state) => {
          const baselineId = deriveBaseline(state.stagingOrder, state.visibleCurves);
          if (!baselineId) return state;
          const baselineCurve = state.curves[baselineId];
          if (!baselineCurve) return state;
          const baselineOffset = state.offsets[baselineId] ?? { xOffset: 0, yOffset: 0 };
          let baselinePeak = -Infinity;
          for (const [x, y] of baselineCurve.data) {
            if (x + baselineOffset.xOffset >= xRange[0] && x + baselineOffset.xOffset <= xRange[1]) {
              if (y > baselinePeak) baselinePeak = y;
            }
          }
          if (!isFinite(baselinePeak) || baselinePeak <= 0) return state;
          const curveScales = { ...state.curveScales };
          for (const id of state.stagingOrder) {
            if (!state.visibleCurves[id]) continue;
            const curve = state.curves[id];
            if (!curve) continue;
            const offset = state.offsets[id] ?? { xOffset: 0, yOffset: 0 };
            let peak = -Infinity;
            for (const [x, y] of curve.data) {
              if (x + offset.xOffset >= xRange[0] && x + offset.xOffset <= xRange[1]) {
                if (y > peak) peak = y;
              }
            }
            if (isFinite(peak) && peak > 0) {
              curveScales[id] = baselinePeak / peak;
            } else {
              curveScales[id] = 1;
            }
          }
          return { curveScales };
        }),

      resetCurveScales: () => set({ curveScales: {}, curveScaleOffsets: {} }),

      setCurveLineStyle: (id, patch) =>
        set((state) => {
          const curve = state.curves[id];
          if (!curve) return state;
          const nextOverride = { ...(curve.lineStyle ?? {}), ...patch };
          return {
            curves: {
              ...state.curves,
              [id]: { ...curve, lineStyle: nextOverride },
            },
          };
        }),

      clearCurveLineStyle: (id) =>
        set((state) => {
          const curve = state.curves[id];
          if (!curve) return state;
          const { lineStyle: _omit, ...rest } = curve;
          return {
            curves: { ...state.curves, [id]: rest },
          };
        }),

      setStagingOrder: (order) =>
        set((state) => ({
          stagingOrder: order,
          baselineId: deriveBaseline(order, state.visibleCurves),
        })),

      setDisplayName: (id, displayName) =>
        set((state) => {
          const curve = state.curves[id];
          if (!curve) return state;
          const curves = {
            ...state.curves,
            [id]: { ...curve, displayName: displayName || undefined },
          };
          return { curves };
        }),

      addPointLabel: (label) =>
        set((state) => ({
          pointLabels: [...state.pointLabels, label],
        })),

      updatePointLabel: (id, updates) =>
        continuous('x' in updates || 'y' in updates ? 'point:' + id : undefined, () => set((state) => ({
          pointLabels: state.pointLabels.map((pl) =>
            pl.id === id ? { ...pl, ...updates } : pl,
          ),
        }))),

      removePointLabel: (id) =>
        set((state) => ({
          pointLabels: state.pointLabels.filter((pl) => pl.id !== id),
        })),

      updateBrace: (id, updates) =>
        continuous('startX' in updates || 'endX' in updates || 'y' in updates ? 'brace:' + id : undefined, () => set((state) => ({
          braces: state.braces.map((b) => (b.id === id ? { ...b, ...updates } : b)),
        }))),
      setCurveOffset: (id, offset) =>
        continuous('move:' + id, () => set((state) => ({
          offsets: { ...state.offsets, [id]: { ...state.offsets[id], ...offset } },
        }))),
      applyAlignmentOffsets: (newOffsets) =>
        set((state) => ({ offsets: { ...state.offsets, ...newOffsets } })),
      toggleCurveLocked: (id) =>
        set((state) => ({ locked: { ...state.locked, [id]: !state.locked[id] } })),

      createCategory: (name) => {
        const trimmed = name.trim();
        const id = `cat:user_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        set((state) => ({
          categories: [...state.categories, { id, name: trimmed || '新分类' }],
        }));
        return id;
      },

      renameCategory: (id, name) => {
        if (isSystemCategory(id)) return;
        const trimmed = name.trim();
        set((state) => ({
          categories: state.categories.map((c) =>
            c.id === id ? { ...c, name: trimmed || c.name } : c,
          ),
        }));
      },

      deleteCategory: (id) => {
        if (isSystemCategory(id)) return;
        set((state) => {
          const curveCategory = { ...state.curveCategory };
          // Curves in the deleted category lose their assignment → implicitly
          // fall back to cat:uncategorized. Curve data itself is untouched.
          for (const [cid, cat] of Object.entries(curveCategory)) {
            if (cat === id) delete curveCategory[cid];
          }
          return {
            categories: state.categories.filter((c) => c.id !== id),
            curveCategory,
          };
        });
      },

      setCurveCategory: (curveId, categoryId) =>
        set((state) => {
          if (!state.categories.some((c) => c.id === categoryId)) return state;
          return {
            curveCategory: { ...state.curveCategory, [curveId]: categoryId },
          };
        }),

      setCurvesCategory: (curveIds, categoryId) =>
        set((state) => {
          if (!state.categories.some((c) => c.id === categoryId)) return state;
          const curveCategory = { ...state.curveCategory };
          for (const cid of curveIds) {
            if (cid in state.curves) curveCategory[cid] = categoryId;
          }
          return { curveCategory };
        }),

      reorderCategories: (order) =>
        set((state) => {
          // System categories must keep their relative order; user categories
          // may be reordered among themselves and relative to system ones is
          // not permitted to move before system. Implementation: keep system
          // order fixed, reorder only the user subset per `order`.
          const systemOrder = state.categories
            .filter((c) => isSystemCategory(c.id))
            .map((c) => c.id);
          const userById = new Map(
            state.categories
              .filter((c) => !isSystemCategory(c.id))
              .map((c) => [c.id, c] as const),
          );
          const orderedUser = order
            .filter((id) => userById.has(id))
            .map((id) => userById.get(id)!);
          const byId = new Map(state.categories.map((c) => [c.id, c] as const));
          const categories = [
            ...systemOrder.map((id) => byId.get(id)!),
            ...orderedUser,
          ];
          return { categories };
        }),

      resetWorkspace: () =>
        set({
          offsets: {},
          visibleCurves: {},
          stagingOrder: [],
          layerSpacing: 0,
          curveScales: {},
          curveScaleOffsets: {},
          globalScale: 1,
          baselineId: null,
          locked: {},
          braces: [],
          pointLabels: [],
        }),
    }),
    {
      limit: 50,
      handleSet: (save) => (before, _replace, current) => {
        if (before === current) return;
        const now = Date.now();
        if (!editKey || lastEdit?.key !== editKey || now < lastEdit.time || now - lastEdit.time >= UNDO_COOL_OFF_MS) {
          save(before);
        }
        lastEdit = editKey ? { key: editKey, time: now } : undefined;
      },
    },
  ),
);

// Undo, redo and clear all terminate a gesture. Saving the first snapshot also
// triggers this subscription, before handleSet assigns the next edit key.
useCurveStore.temporal.subscribe(() => { lastEdit = undefined; });
