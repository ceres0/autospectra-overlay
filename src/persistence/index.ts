import { savePersisted, loadPersisted, removePersisted } from '@/lib/platform';
import type { CurveData } from '@/types';
import { useCurveStore } from '@/store';
import { useUiStore } from '@/store';
import { classifyCurve, SYSTEM_CATEGORIES, type CategoryEntry } from '@/parser/classifyCurve';
import {
  hydrateLineStyle,
  hydrateLabelStyle,
  sanitizePartialLineStyle,
  sanitizePartialLabelStyle,
} from '@/lib/styleHydration';

const PERSISTENCE_KEY = 'current_workspace';
const UI_PERSISTENCE_KEY = 'current_ui';

// Debounce timer
let saveTimer: ReturnType<typeof setTimeout> | null = null;

// Guard: suppress subscribe-triggered saves while restoring. restoreWorkspace
// calls setState on both stores, which would otherwise schedule a redundant
// save of the just-loaded data 500ms later.
let isRestoring = false;

type CurveStoreState = ReturnType<typeof useCurveStore.getState>;

/**
 * Build a complete workspace snapshot for persistence / JSON export.
 * Single source of truth for the field set; both IndexedDB and JSON paths
 * MUST use this function so they never drift apart.
 */
export function buildWorkspaceSnapshot(state: CurveStoreState) {
  return {
    version: 7,
    curves: state.curves,
    offsets: state.offsets,
    baselineId: state.baselineId,
    braces: state.braces,
    stagingOrder: state.stagingOrder,
    visibleCurves: state.visibleCurves,
    layerSpacing: state.layerSpacing,
    pointLabels: state.pointLabels,
    curveScales: state.curveScales,
    curveScaleOffsets: state.curveScaleOffsets,
    globalScale: state.globalScale,
    locked: state.locked,
    categories: state.categories,
    curveCategory: state.curveCategory,
    savedAt: Date.now(),
  };
}

/**
 * Migrate curves from pre-v3 format: a top-level `color` on each curve moved
 * under `lineStyle.color`. An existing `lineStyle.color` override is preserved
 * (not clobbered). v3+ snapshots pass through unchanged.
 */
function migrateCurvesV2ToV3(curves: unknown): CurveStoreState['curves'] {
  const result: Record<string, CurveData> = {};
  for (const [id, curve] of Object.entries((curves ?? {}) as Record<string, Record<string, unknown>>)) {
    if (curve && curve['color'] !== undefined) {
      const ls = (curve['lineStyle'] ?? {}) as Record<string, unknown>;
      // Migrate the top-level color into lineStyle.color only when no
      // lineStyle.color override exists; either way, strip the top-level
      // color (it is not a CurveData field from v3 onward).
      const migratedLineStyle = ls['color'] === undefined
        ? { ...ls, color: curve['color'] }
        : ls;
      const next: Record<string, unknown> = { ...curve, lineStyle: migratedLineStyle };
      delete next['color'];
      result[id] = next as unknown as CurveData;
      continue;
    }
    result[id] = curve as unknown as CurveData;
  }
  return result;
}

/**
 * Apply a workspace snapshot (from IndexedDB or JSON import) to derive the
 * partial state to set on curveStore. Missing fields fall back to defaults
 * so old-format snapshots restore without error.
 */
export function applyWorkspaceSnapshot(data: Record<string, unknown>) {
  const version = (data.version as number) ?? 2;
  const curves = version < 3
    ? migrateCurvesV2ToV3(data.curves)
    : (data.curves ?? {}) as CurveStoreState['curves'];

  // v3→v4 migration: normalizeFactors removed; merge into curveScales.
  // curveScales[id] = (existing curveScale ?? 1) * (normalizeFactor ?? 1).
  let curveScales = (data.curveScales ?? {}) as Record<string, number>;
  if (version < 4) {
    const normalizeFactors = (data.normalizeFactors ?? {}) as Record<string, number>;
    if (Object.keys(normalizeFactors).length > 0) {
      curveScales = { ...curveScales };
      for (const [id, factor] of Object.entries(normalizeFactors)) {
        const existingScale = curveScales[id] ?? 1;
        curveScales[id] = existingScale * (factor ?? 1);
      }
    }
  }

  // Categories & curveCategory. Missing → system preset / empty map.
  let categories = (data.categories ?? null) as CurveStoreState['categories'] | null;
  if (!Array.isArray(categories)) {
    categories = [...SYSTEM_CATEGORIES];
  }
  let curveCategory = (data.curveCategory ?? null) as Record<string, string> | null;
  if (!curveCategory || typeof curveCategory !== 'object') {
    curveCategory = {};
  }

  // v5→v6 migration: re-run classifier on curves that have no manual
  // assignment. Old curves carry no prior assignment, so re-running the
  // classifier carries no overwrite risk. `CurveData.metadata` is persisted
  // alongside curves, so the classifier can read it here.
  if (version < 6) {
    curveCategory = { ...curveCategory };
    for (const [id, curve] of Object.entries(curves)) {
      if (id in curveCategory) continue;
      const c = curve as CurveData;
      const filename = c?.metadata?.fileName ?? '';
      curveCategory[id] = classifyCurve(filename, c?.metadata);
    }
  }

  // CE/CE-SDS 合并迁移：幂等——基于数据内容而非版本号触发。
  // 即使版本号已是 7 但数据含 cat:CE（HMR 竞态把旧数据存为新版本），
  // 也能正确修复。
  const hasLegacyCE = Array.isArray(categories) && (
    categories.some((c) => c.id === 'cat:CE') ||
    categories.some((c) => c.id === 'cat:CE-SDS' && c.name !== 'CE\\CE-SDS')
  );
  const hasLegacyCurveCategory = Object.values(curveCategory).some((v) => v === 'cat:CE');
  if (hasLegacyCE || hasLegacyCurveCategory || version < 7) {
    curveCategory = { ...curveCategory };
    for (const [id, catId] of Object.entries(curveCategory)) {
      if (catId === 'cat:CE') curveCategory[id] = 'cat:CE-SDS';
    }
    if (categories) {
      categories = categories
        .filter((c: CategoryEntry) => c.id !== 'cat:CE')
        .map((c: CategoryEntry) =>
          c.id === 'cat:CE-SDS' ? { ...c, name: 'CE\\CE-SDS' } : c,
        );
    }
  }

  // Sanitize per-curve lineStyle partials — drop wrong-typed/null fields
  // while preserving absence so the cascade to the global default is intact.
  const sanitizedCurves: CurveStoreState['curves'] = {};
  for (const [id, curve] of Object.entries(curves)) {
    const c = curve as CurveData;
    const rawLs = c.lineStyle;
    if (rawLs != null) {
      const sanitized = sanitizePartialLineStyle(rawLs);
      sanitizedCurves[id] = Object.keys(sanitized).length > 0
        ? { ...c, lineStyle: sanitized }
        : { ...c };
      if (Object.keys(sanitized).length === 0 && rawLs != null) {
        delete sanitizedCurves[id].lineStyle;
      }
    } else {
      sanitizedCurves[id] = c;
    }
  }

  return {
    curves: sanitizedCurves,
    offsets: (data.offsets ?? {}) as CurveStoreState['offsets'],
    baselineId: (data.baselineId ?? null) as string | null,
    braces: ((data.braces ?? []) as Array<Record<string, unknown>>).map((b) => ({
      ...b,
      y: typeof b['y'] === 'number' ? b['y'] : 0,
      labelStyle: b['labelStyle'] != null
        ? sanitizePartialLabelStyle(b['labelStyle'])
        : undefined,
    })) as CurveStoreState['braces'],
    stagingOrder: (data.stagingOrder ?? []) as string[],
    visibleCurves: (data.visibleCurves ?? {}) as Record<string, boolean>,
    layerSpacing: version >= 2 ? ((data.layerSpacing as number) ?? 0) : 0,
    pointLabels: ((data.pointLabels ?? []) as Array<Record<string, unknown>>).map((pl) => ({
      ...pl,
      y: typeof pl['y'] === 'number' ? pl['y'] : 0,
      labelStyle: pl['labelStyle'] != null
        ? sanitizePartialLabelStyle(pl['labelStyle'])
        : undefined,
    })) as CurveStoreState['pointLabels'],
    curveScales,
    curveScaleOffsets: (data.curveScaleOffsets ?? {}) as Record<string, number>,
    globalScale: (data.globalScale ?? 1) as number,
    locked: (data.locked ?? {}) as Record<string, boolean>,
    categories,
    curveCategory,
  };
}

/**
 * Save current workspace state to IndexedDB.
 * Debounced at 500ms to avoid excessive writes during slider dragging.
 */
function saveWorkspace() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const state = useCurveStore.getState();
    const snapshot = buildWorkspaceSnapshot(state);
    savePersisted(PERSISTENCE_KEY, snapshot).catch((err) => {
      console.warn('Failed to persist workspace:', err);
    });
    const uiState = useUiStore.getState();
    const uiSnapshot = { showGrid: uiState.showGrid, showXAxis: uiState.showXAxis, showYAxis: uiState.showYAxis, xAxisTitle: uiState.xAxisTitle, yAxisTitle: uiState.yAxisTitle, showLegend: uiState.showLegend, exportWithLegend: uiState.exportWithLegend, labelStyle: uiState.labelStyle, lineStyle: uiState.lineStyle, xRange: uiState.xRange, yZoomRange: uiState.yZoomRange, colorHistory: uiState.colorHistory };
    savePersisted(UI_PERSISTENCE_KEY, uiSnapshot).catch((err) => {
      console.warn('Failed to persist UI state:', err);
    });
  }, 500);
}

/**
 * Restore workspace state from IndexedDB.
 * Returns true if a saved workspace was found and restored.
 */
export async function restoreWorkspace(): Promise<boolean> {
  isRestoring = true;
  try {
    const snapshot = await loadPersisted<Record<string, unknown>>(PERSISTENCE_KEY);

    if (snapshot && snapshot.curves && Object.keys(snapshot.curves as Record<string, unknown>).length > 0) {
      // Fetch the UI snapshot BEFORE applying curves so both restore in the
      // SAME synchronous tick. The chart's seed-xRange effect runs on the
      // curves-none→some re-render; if the UI snapshot (xRange + xRangeHydrated)
      // arrives in a later async tick, the seed sees xRangeHydrated=false and
      // overwrites the restored viewport with the full data extent (the H1
      // "refresh loses the X zoom" root cause). Fetching both first lets
      // React batch the two setStates, so the seed observes the hydrated flag.
      const uiSnapshot = await loadPersisted<{ showGrid?: boolean; showAxes?: boolean; showXAxis?: boolean; showYAxis?: boolean; xAxisTitle?: string; yAxisTitle?: string; showLegend?: boolean; exportWithLegend?: boolean; labelStyle?: Record<string, unknown>; lineStyle?: Record<string, unknown>; xRange?: [number, number]; yZoomRange?: [number, number] | null; colorHistory?: string[] }>(UI_PERSISTENCE_KEY);
      useCurveStore.setState(applyWorkspaceSnapshot(snapshot));
      if (uiSnapshot) {
        const oldShowAxes = uiSnapshot.showAxes;
        const showXAxis = (oldShowAxes !== undefined) ? oldShowAxes : (uiSnapshot.showXAxis ?? true);
        const showYAxis = (oldShowAxes !== undefined) ? oldShowAxes : (uiSnapshot.showYAxis ?? false);
        useUiStore.setState({ showGrid: uiSnapshot.showGrid ?? true, showXAxis, showYAxis, xAxisTitle: uiSnapshot.xAxisTitle ?? '时间', yAxisTitle: uiSnapshot.yAxisTitle ?? '强度', showLegend: uiSnapshot.showLegend ?? true, exportWithLegend: uiSnapshot.exportWithLegend ?? false, xRange: uiSnapshot.xRange ?? [0, 10], xRangeHydrated: uiSnapshot.xRange != null, yZoomRange: uiSnapshot.yZoomRange ?? null, colorHistory: uiSnapshot.colorHistory ?? [], lineStyle: hydrateLineStyle(uiSnapshot.lineStyle) });
        if (uiSnapshot.labelStyle) {
          useUiStore.setState({ labelStyle: hydrateLabelStyle(uiSnapshot.labelStyle) });
        }
      }
      return true;
    }
  } catch (err) {
    console.warn('Failed to restore workspace:', err);
  } finally {
    isRestoring = false;
  }
  return false;
}

/**
 * Initialize auto-save: subscribe to curveStore changes and persist to IndexedDB.
 */
export function initPersistence() {
  useCurveStore.subscribe(() => { if (isRestoring) return; saveWorkspace(); });
  useUiStore.subscribe((state, prev) => {
    if (isRestoring) return;
    if (state.showGrid !== prev.showGrid || state.showXAxis !== prev.showXAxis || state.showYAxis !== prev.showYAxis || state.xAxisTitle !== prev.xAxisTitle || state.yAxisTitle !== prev.yAxisTitle || state.showLegend !== prev.showLegend || state.exportWithLegend !== prev.exportWithLegend || state.labelStyle !== prev.labelStyle || state.lineStyle !== prev.lineStyle || state.xRange[0] !== prev.xRange[0] || state.xRange[1] !== prev.xRange[1] || state.yZoomRange?.[0] !== prev.yZoomRange?.[0] || state.yZoomRange?.[1] !== prev.yZoomRange?.[1] || state.colorHistory.length !== prev.colorHistory.length) { saveWorkspace(); }
  });
}

/**
 * Clear persisted workspace data.
 */
export async function clearWorkspace(): Promise<void> {
  await removePersisted(PERSISTENCE_KEY);
}