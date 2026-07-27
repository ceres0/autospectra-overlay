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

let coolOffTimer: ReturnType<typeof setTimeout> | null = null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let coolOffPending: any = null;

export interface CurveOffsets {
  xOffset: number;
  yOffset: number;
}

/**
 * Full snapshot of everything destroyed by a delete operation, captured
 * before removal so a Toast "undo" can restore it exactly. Kept outside
 * zundo history by design (raw curve data must not enter undo history).
 * Held only by the toast closure; released when the toast expires.
 */
export interface DeletionSnapshot {
  curves: Record<string, CurveData>;
  offsets: Record<string, CurveOffsets>;
  curveScales: Record<string, number>;
  curveScaleOffsets: Record<string, number>;
  curveCategory: Record<string, string>;
  visibleCurves: Record<string, boolean>;
  stagingOrder: string[];
}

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
  removeCurvesWithSnapshot: (ids: string[]) => DeletionSnapshot;
  restoreDeletion: (snapshot: DeletionSnapshot) => void;
  setBaseline: (id: string) => void;
  toggleCurveVisibility: (id: string) => void;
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
            const id = `${newCurves[i].name}_${Date.now()}_${i}`;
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

      removeCurvesWithSnapshot: (ids) => {
        const state = useCurveStore.getState();
        const idSet = new Set(ids.filter((id) => id in state.curves));
        // Capture full pre-delete state for the affected curves (reference
        // copies only — no structured clone, memory stays flat).
        const snapshot: DeletionSnapshot = {
          curves: {},
          offsets: {},
          curveScales: {},
          curveScaleOffsets: {},
          curveCategory: {},
          visibleCurves: {},
          stagingOrder: [...state.stagingOrder],
        };
        for (const id of idSet) {
          snapshot.curves[id] = state.curves[id];
          if (state.offsets[id]) snapshot.offsets[id] = state.offsets[id];
          if (id in state.curveScales) snapshot.curveScales[id] = state.curveScales[id];
          if (id in state.curveScaleOffsets) snapshot.curveScaleOffsets[id] = state.curveScaleOffsets[id];
          if (state.curveCategory[id]) snapshot.curveCategory[id] = state.curveCategory[id];
          if (state.visibleCurves[id]) snapshot.visibleCurves[id] = true;
        }

        set((s) => {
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
        });
        return snapshot;
      },

      restoreDeletion: (snapshot) =>
        set((s) => {
          const curves = { ...s.curves };
          const offsets = { ...s.offsets };
          const curveScales = { ...s.curveScales };
          const curveScaleOffsets = { ...s.curveScaleOffsets };
          const visibleCurves = { ...s.visibleCurves };
          const curveCategory = { ...s.curveCategory };
          for (const [id, curve] of Object.entries(snapshot.curves)) {
            // Never clobber a curve that reappeared under the same id.
            if (id in curves) continue;
            curves[id] = curve;
            if (snapshot.offsets[id]) offsets[id] = snapshot.offsets[id];
            if (id in snapshot.curveScales) curveScales[id] = snapshot.curveScales[id];
            if (id in snapshot.curveScaleOffsets) curveScaleOffsets[id] = snapshot.curveScaleOffsets[id];
            if (snapshot.curveCategory[id]) curveCategory[id] = snapshot.curveCategory[id];
            if (snapshot.visibleCurves[id]) visibleCurves[id] = true;
          }
          // Restore staging order in original positions: take the snapshot's
          // order and keep only ids that currently exist (restored + never
          // deleted), then append any ids that were staged after the delete.
          const restoredOrder = snapshot.stagingOrder.filter((id) => id in curves && visibleCurves[id]);
          for (const id of s.stagingOrder) {
            if (!restoredOrder.includes(id) && id in curves) restoredOrder.push(id);
          }
          // baselineId is always derived from stagingOrder + visibleCurves.
          // Restoring the original staging positions automatically restores
          // the pre-delete baseline — and never clobbers a baseline the user
          // explicitly chose after the delete.
          return {
            curves,
            offsets,
            curveScales,
            curveScaleOffsets,
            visibleCurves,
            curveCategory,
            stagingOrder: restoredOrder,
            baselineId: deriveBaseline(restoredOrder, visibleCurves),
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

        setLayerSpacing: (spacing) => set({ layerSpacing: spacing }),

      setCurveScale: (id, scale) =>
        set((state) => ({
          curveScales: { ...state.curveScales, [id]: scale },
        })),
      setCurveScaleOffset: (id, offset) =>
        set((state) => ({
          curveScaleOffsets: { ...state.curveScaleOffsets, [id]: offset },
        })),

      setGlobalScale: (s) =>
        set(() => ({
          globalScale: clampScale(s),
        })),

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
        set((state) => ({
          pointLabels: state.pointLabels.map((pl) =>
            pl.id === id ? { ...pl, ...updates } : pl,
          ),
        })),

      removePointLabel: (id) =>
        set((state) => ({
          pointLabels: state.pointLabels.filter((pl) => pl.id !== id),
        })),

      updateBrace: (id, updates) =>
        set((state) => ({
          braces: state.braces.map((b) => (b.id === id ? { ...b, ...updates } : b)),
        })),
      setCurveOffset: (id, offset) =>
        set((state) => ({
          offsets: { ...state.offsets, [id]: { ...state.offsets[id], ...offset } },
        })),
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
          curveCategory: {},
        }),
    }),
    {
      limit: 50,
      handleSet: (handleSet) => (state) => {
        if (coolOffTimer) {
          coolOffPending = state;
          clearTimeout(coolOffTimer);
        } else {
          handleSet(state);
        }
        coolOffTimer = setTimeout(() => {
          coolOffTimer = null;
          if (coolOffPending) {
            handleSet(coolOffPending);
            coolOffPending = null;
          }
        }, UNDO_COOL_OFF_MS);
      },
    },
  ),
);
