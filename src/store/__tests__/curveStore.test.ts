import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { deriveBaseline, useCurveStore, UNDO_COOL_OFF_MS } from '../curveStore';
import type { BraceAnnotation, CurveData, DataPoint } from '@/types';
import { SYSTEM_CATEGORIES, CATEGORY_IDS } from '@/parser/classifyCurve';

const CURVE_STORE_INITIAL = {
  curves: {} as Record<string, CurveData>,
  offsets: {} as Record<string, { xOffset: number; yOffset: number }>,
  visibleCurves: {},
  stagingOrder: [] as string[],
  layerSpacing: 0,
  curveScales: {},
  curveScaleOffsets: {},
  globalScale: 1,
  baselineId: null as string | null,
  braces: [] as BraceAnnotation[],
  pointLabels: [] as { id: string; x: number; y: number; label: string }[],
  categories: [...SYSTEM_CATEGORIES],
  curveCategory: {} as Record<string, string>,
};

describe('globalScale', () => {
  it('defaults to 1', () => {
    expect(useCurveStore.getState().globalScale).toBe(1);
  });

  it('setGlobalScale updates and clamps to [0.1, 10]', () => {
    useCurveStore.getState().setGlobalScale(2.5);
    expect(useCurveStore.getState().globalScale).toBe(2.5);
    useCurveStore.getState().setGlobalScale(0.05);
    expect(useCurveStore.getState().globalScale).toBe(0.1);
    useCurveStore.getState().setGlobalScale(20);
    expect(useCurveStore.getState().globalScale).toBe(10);
  });

  it('resetGlobalScale sets to 1', () => {
    useCurveStore.getState().setGlobalScale(3);
    useCurveStore.getState().resetGlobalScale();
    expect(useCurveStore.getState().globalScale).toBe(1);
  });
});

describe('normalizeAllPeak (writes to curveScales)', () => {
  beforeEach(() => {
    useCurveStore.setState(CURVE_STORE_INITIAL);
  });

  it('sets curveScales relative to baseline peak', () => {
    const curveA: CurveData = { name: 'A', lineStyle: { color: '#000' }, data: [[0, 50], [1, 100], [2, 80]] as DataPoint[] };
    const curveB: CurveData = { name: 'B', lineStyle: { color: '#111' }, data: [[0, 200], [1, 150], [2, 180]] as DataPoint[] };
    useCurveStore.getState().addCurves([curveA, curveB]);
    const state = useCurveStore.getState();
    const ids = Object.keys(state.curves);
    const idA = ids[0];
    const idB = ids[1];
    useCurveStore.getState().toggleCurveVisibility(idA);
    useCurveStore.getState().toggleCurveVisibility(idB);
    // idB is last in stagingOrder → baseline
    useCurveStore.getState().normalizeAllPeak([0, 2]);
    const scales = useCurveStore.getState().curveScales;
    // baselinePeak = 200, curveA peak = 100, scale = 200/100 = 2
    expect(scales[idA]).toBeCloseTo(2.0, 5);
    // curveB peak = 200, scale = 200/200 = 1
    expect(scales[idB]).toBeCloseTo(1.0, 5);
  });

  it('overwrites existing manual curveScales', () => {
    const curveA: CurveData = { name: 'A', lineStyle: { color: '#000' }, data: [[0, 50], [1, 100]] as DataPoint[] };
    const curveB: CurveData = { name: 'B', lineStyle: { color: '#111' }, data: [[0, 200], [1, 150]] as DataPoint[] };
    useCurveStore.getState().addCurves([curveA, curveB]);
    const ids = Object.keys(useCurveStore.getState().curves);
    useCurveStore.getState().toggleCurveVisibility(ids[0]);
    useCurveStore.getState().toggleCurveVisibility(ids[1]);
    // Set a manual scale first
    useCurveStore.getState().setCurveScale(ids[0], 1.8);
    expect(useCurveStore.getState().curveScales[ids[0]]).toBe(1.8);
    // Normalize overwrites it
    useCurveStore.getState().normalizeAllPeak([0, 1]);
    // baselinePeak = 200, curveA peak = 100, scale = 2.0 (not 1.8)
    expect(useCurveStore.getState().curveScales[ids[0]]).toBeCloseTo(2.0, 5);
  });
});

describe('resetCurveScales', () => {
  beforeEach(() => {
    useCurveStore.setState(CURVE_STORE_INITIAL);
  });

  it('clears all curveScales and curveScaleOffsets', () => {
    useCurveStore.setState({
      curveScales: { c1: 2.0, c2: 0.5 },
      curveScaleOffsets: { c1: 10, c2: -5 },
    });
    useCurveStore.getState().resetCurveScales();
    expect(useCurveStore.getState().curveScales).toEqual({});
    expect(useCurveStore.getState().curveScaleOffsets).toEqual({});
  });

  it('does not affect globalScale', () => {
    useCurveStore.setState({ curveScales: { c1: 2.0 }, globalScale: 1.5 });
    useCurveStore.getState().resetCurveScales();
    expect(useCurveStore.getState().curveScales).toEqual({});
    expect(useCurveStore.getState().globalScale).toBe(1.5);
  });
});

describe('deriveBaseline', () => {
  it('returns null for empty stagingOrder', () => {
    expect(deriveBaseline([], {})).toBeNull();
  });

  it('returns null when no curves are visible', () => {
    expect(deriveBaseline(['a', 'b', 'c'], {})).toBeNull();
  });

  it('returns the last visible curve in stagingOrder (bottom of list = baseline)', () => {
    // visibleIds[0]=top, visibleIds[2]=bottom=baseline
    expect(deriveBaseline(['a', 'b', 'c'], { a: true, b: true, c: true })).toBe('c');
  });

  it('skips invisible curves when finding the last visible', () => {
    // c is invisible → baseline is b (the last visible)
    expect(deriveBaseline(['a', 'b', 'c'], { a: true, b: true })).toBe('b');
  });

  it('returns the only visible curve when only one is visible', () => {
    expect(deriveBaseline(['a', 'b', 'c'], { b: true })).toBe('b');
  });

  it('returns the first element when it is the only visible', () => {
    expect(deriveBaseline(['a', 'b', 'c'], { a: true })).toBe('a');
  });
});

describe('setCurveScale', () => {
  it('sets scale for a curve', () => {
    useCurveStore.setState({ curveScales: {} });
    useCurveStore.getState().setCurveScale('c1', 2.0);
    expect(useCurveStore.getState().curveScales).toEqual({ c1: 2.0 });
  });

  it('cleans up scale when curve is removed', () => {
    useCurveStore.setState({
      curves: { c1: { name: 'c1', data: [] } },
      curveScales: { c1: 2.0 },
      visibleCurves: { c1: true },
      stagingOrder: ['c1'],
    });
    useCurveStore.getState().removeCurves(['c1']);
    expect(useCurveStore.getState().curveScales).toEqual({});
  });
});

describe('setCurveLineStyle', () => {
  it('merges a patch into the per-curve lineStyle override', () => {
    useCurveStore.setState({
      curves: { c1: { name: 'c1', data: [] } },
    });
    useCurveStore.getState().setCurveLineStyle('c1', { color: '#FF0000' });
    expect(useCurveStore.getState().curves.c1.lineStyle).toEqual({ color: '#FF0000' });

    // Second patch merges, preserving the previous field.
    useCurveStore.getState().setCurveLineStyle('c1', { width: 3 });
    expect(useCurveStore.getState().curves.c1.lineStyle).toEqual({ color: '#FF0000', width: 3 });
  });

  it('is a no-op when the curve id is not found', () => {
    useCurveStore.setState({ curves: {} });
    useCurveStore.getState().setCurveLineStyle('missing', { width: 2 });
    expect(useCurveStore.getState().curves).toEqual({});
  });
});

describe('clearCurveLineStyle', () => {
  it('removes the per-curve lineStyle override entirely', () => {
    useCurveStore.setState({
      curves: { c1: { name: 'c1', data: [], lineStyle: { color: '#FF0000', width: 3 } } },
    });
    useCurveStore.getState().clearCurveLineStyle('c1');
    expect(useCurveStore.getState().curves.c1.lineStyle).toBeUndefined();
    // Other curve fields preserved.
    expect(useCurveStore.getState().curves.c1.name).toBe('c1');
  });

  it('is a no-op when the curve id is not found', () => {
    useCurveStore.setState({ curves: {} });
    useCurveStore.getState().clearCurveLineStyle('missing');
    expect(useCurveStore.getState().curves).toEqual({});
  });
});

describe('addCurves', () => {
  beforeEach(() => {
    useCurveStore.setState(CURVE_STORE_INITIAL);
  });

  it('does not force a lineStyle override (new curves follow the global default)', () => {
    const curve: CurveData = { name: 'A', data: [[0, 1]] as DataPoint[] };
    useCurveStore.getState().addCurves([curve]);
    const id = Object.keys(useCurveStore.getState().curves)[0];
    expect(useCurveStore.getState().curves[id].lineStyle).toBeUndefined();
    // No top-level color field is forced onto the curve.
    expect((useCurveStore.getState().curves[id] as unknown as Record<string, unknown>).color).toBeUndefined();
  });
});

describe('updateBrace', () => {
  it('updates the matching brace and leaves others untouched', () => {
    useCurveStore.setState({
      braces: [
        { id: 'b1', type: 'horizontal', startX: 0, endX: 10, label: 'a' },
        { id: 'b2', type: 'horizontal', startX: 20, endX: 30, label: 'b' },
      ] as BraceAnnotation[],
    });
    useCurveStore.getState().updateBrace('b1', { startX: 5, endX: 15 });
    const braces = useCurveStore.getState().braces;
    expect(braces[0]).toEqual({ id: 'b1', type: 'horizontal', startX: 5, endX: 15, label: 'a' });
    expect(braces[1]).toEqual({ id: 'b2', type: 'horizontal', startX: 20, endX: 30, label: 'b' });
  });

  it('is a no-op when the id is not found', () => {
    useCurveStore.setState({
      braces: [{ id: 'b1', type: 'horizontal', startX: 0, endX: 10, label: 'a' }] as BraceAnnotation[],
    });
    useCurveStore.getState().updateBrace('missing', { label: 'x' });
    expect(useCurveStore.getState().braces).toHaveLength(1);
    expect(useCurveStore.getState().braces[0].label).toBe('a');
  });
});

describe('undo cool-off', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useCurveStore.temporal.getState().clear();
    useCurveStore.setState(CURVE_STORE_INITIAL);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('slider high-frequency calls do not evict early history', () => {
    const curve: CurveData = { name: 'C1', lineStyle: { color: '#000' }, data: [[0, 10]] as DataPoint[] };
    useCurveStore.getState().addCurves([curve]);
    vi.advanceTimersByTime(UNDO_COOL_OFF_MS + 1);

    const pastBeforeDrag = useCurveStore.temporal.getState().pastStates.length;
    expect(pastBeforeDrag).toBeGreaterThan(0);

    for (let i = 0; i < 100; i++) {
      useCurveStore.getState().setLayerSpacing(i * 0.001);
    }
    vi.advanceTimersByTime(UNDO_COOL_OFF_MS + 1);

    const pastAfterDrag = useCurveStore.temporal.getState().pastStates;
    expect(pastAfterDrag.length).toBeGreaterThanOrEqual(pastBeforeDrag);
  });

  it('discrete operations spaced apart produce separate history entries', () => {
    useCurveStore.getState().setLayerSpacing(0.1);
    vi.advanceTimersByTime(UNDO_COOL_OFF_MS + 1);
    const count1 = useCurveStore.temporal.getState().pastStates.length;

    useCurveStore.getState().setLayerSpacing(0.2);
    vi.advanceTimersByTime(UNDO_COOL_OFF_MS + 1);
    const count2 = useCurveStore.temporal.getState().pastStates.length;

    expect(count2).toBeGreaterThan(count1);
  });
});

describe('temporal store undo/redo availability', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useCurveStore.temporal.getState().clear();
    useCurveStore.setState(CURVE_STORE_INITIAL);
    useCurveStore.temporal.getState().clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('no history when store is fresh', () => {
    const ts = useCurveStore.temporal.getState();
    expect(ts.pastStates).toHaveLength(0);
    expect(ts.futureStates).toHaveLength(0);
  });

  it('pastStates non-empty after an action, futureStates empty', () => {
    useCurveStore.getState().setLayerSpacing(0.5);
    vi.advanceTimersByTime(UNDO_COOL_OFF_MS + 1);

    const ts = useCurveStore.temporal.getState();
    expect(ts.pastStates.length).toBeGreaterThan(0);
    expect(ts.futureStates).toHaveLength(0);
  });

  it('futureStates non-empty after undo', () => {
    useCurveStore.getState().setLayerSpacing(0.5);
    vi.advanceTimersByTime(UNDO_COOL_OFF_MS + 1);

    useCurveStore.temporal.getState().undo();

    const ts = useCurveStore.temporal.getState();
    expect(ts.futureStates.length).toBeGreaterThan(0);
  });

  it('redo restores state after undo', () => {
    useCurveStore.getState().setLayerSpacing(0.5);
    vi.advanceTimersByTime(UNDO_COOL_OFF_MS + 1);
    const stateAfterSet = useCurveStore.getState().layerSpacing;

    useCurveStore.temporal.getState().undo();
    expect(useCurveStore.getState().layerSpacing).toBe(0);

    useCurveStore.temporal.getState().redo();
    expect(useCurveStore.getState().layerSpacing).toBe(stateAfterSet);
  });
});

describe('categories & curveCategory', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useCurveStore.setState(CURVE_STORE_INITIAL);
    vi.advanceTimersByTime(UNDO_COOL_OFF_MS + 1);
    useCurveStore.temporal.getState().clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('initial state has 6 system categories and empty curveCategory', () => {
    expect(useCurveStore.getState().categories).toHaveLength(6);
    expect(useCurveStore.getState().categories).toEqual(SYSTEM_CATEGORIES);
    expect(useCurveStore.getState().curveCategory).toEqual({});
  });

  it('addCurves auto-classifies via metadata', () => {
    const curve: CurveData = {
      name: 'A',
      data: [[0, 1]] as DataPoint[],
      metadata: { fileName: 'a.cdf', detectorMethodName: 'SEC' },
    };
    useCurveStore.getState().addCurves([curve]);
    const id = Object.keys(useCurveStore.getState().curves)[0];
    expect(useCurveStore.getState().curveCategory[id]).toBe(CATEGORY_IDS.SEC);
  });

  it('addCurves ASC fast-path via metadata.fileName', () => {
    const curve: CurveData = {
      name: 'A',
      data: [[0, 1]] as DataPoint[],
      metadata: { fileName: 'sample.asc' },
    };
    useCurveStore.getState().addCurves([curve]);
    const id = Object.keys(useCurveStore.getState().curves)[0];
    expect(useCurveStore.getState().curveCategory[id]).toBe(CATEGORY_IDS.CE_SDS);
  });

  it('removeCurves clears curveCategory mapping', () => {
    const curve: CurveData = {
      name: 'A',
      data: [[0, 1]] as DataPoint[],
      metadata: { fileName: 'a.cdf', detectorMethodName: 'SEC' },
    };
    useCurveStore.getState().addCurves([curve]);
    const id = Object.keys(useCurveStore.getState().curves)[0];
    expect(useCurveStore.getState().curveCategory[id]).toBe(CATEGORY_IDS.SEC);

    useCurveStore.getState().removeCurves([id]);
    expect(useCurveStore.getState().curveCategory[id]).toBeUndefined();
  });

  it('createCategory appends user category and returns id', () => {
    const id = useCurveStore.getState().createCategory('自定义A');
    expect(id).toBeTruthy();
    const cats = useCurveStore.getState().categories;
    expect(cats).toHaveLength(7);
    expect(cats[cats.length - 1]).toEqual({ id, name: '自定义A' });
  });

  it('createCategory is undoable', () => {
    useCurveStore.getState().createCategory('temp');
    expect(useCurveStore.getState().categories).toHaveLength(7);
    vi.advanceTimersByTime(UNDO_COOL_OFF_MS + 1);

    useCurveStore.temporal.getState().undo();
    expect(useCurveStore.getState().categories).toHaveLength(6);
  });

  it('renameCategory on user category updates name', () => {
    const id = useCurveStore.getState().createCategory('old');
    useCurveStore.getState().renameCategory(id, 'new');
    const cat = useCurveStore.getState().categories.find((c) => c.id === id);
    expect(cat?.name).toBe('new');
  });

  it('renameCategory on system category is no-op', () => {
    useCurveStore.getState().renameCategory(CATEGORY_IDS.SEC, 'X');
    const cat = useCurveStore
      .getState()
      .categories.find((c) => c.id === CATEGORY_IDS.SEC);
    expect(cat?.name).toBe('SEC');
  });

  it('deleteCategory on system category is no-op', () => {
    useCurveStore.getState().deleteCategory(CATEGORY_IDS.SEC);
    expect(useCurveStore.getState().categories).toHaveLength(6);
  });

  it('deleteCategory on user category clears curve mappings but keeps curves', () => {
    const catId = useCurveStore.getState().createCategory('tmp');
    const curve: CurveData = {
      name: 'A',
      data: [[0, 1]] as DataPoint[],
      metadata: { fileName: 'a.cdf', detectorMethodName: 'SEC' },
    };
    useCurveStore.getState().addCurves([curve]);
    const id = Object.keys(useCurveStore.getState().curves)[0];
    useCurveStore.getState().setCurveCategory(id, catId);
    expect(useCurveStore.getState().curveCategory[id]).toBe(catId);

    useCurveStore.getState().deleteCategory(catId);
    expect(useCurveStore.getState().categories.find((c) => c.id === catId)).toBeUndefined();
    // curve still exists
    expect(useCurveStore.getState().curves[id]).toBeDefined();
    // mapping cleared → implicitly uncategorized
    expect(useCurveStore.getState().curveCategory[id]).toBeUndefined();
  });

  it('setCurveCategory to non-existent category is no-op', () => {
    const curve: CurveData = { name: 'A', data: [[0, 1]] as DataPoint[], metadata: { fileName: 'a.cdf' } };
    useCurveStore.getState().addCurves([curve]);
    const id = Object.keys(useCurveStore.getState().curves)[0];
    const before = useCurveStore.getState().curveCategory[id];
    useCurveStore.getState().setCurveCategory(id, 'cat:nonexistent');
    expect(useCurveStore.getState().curveCategory[id]).toBe(before);
  });

  it('setCurvesCategory batch sets multiple curves', () => {
    const c1: CurveData = { name: 'A', data: [[0, 1]] as DataPoint[], metadata: { fileName: 'a.cdf' } };
    const c2: CurveData = { name: 'B', data: [[0, 1]] as DataPoint[], metadata: { fileName: 'b.cdf' } };
    useCurveStore.getState().addCurves([c1, c2]);
    const [id1, id2] = Object.keys(useCurveStore.getState().curves);
    useCurveStore.getState().setCurvesCategory([id1, id2], CATEGORY_IDS.CEX);
    expect(useCurveStore.getState().curveCategory[id1]).toBe(CATEGORY_IDS.CEX);
    expect(useCurveStore.getState().curveCategory[id2]).toBe(CATEGORY_IDS.CEX);
  });

  it('manual reclassification not overwritten by subsequent addCurves', () => {
    const c1: CurveData = { name: 'A', data: [[0, 1]] as DataPoint[], metadata: { fileName: 'a.cdf', detectorMethodName: 'SEC' } };
    useCurveStore.getState().addCurves([c1]);
    const id1 = Object.keys(useCurveStore.getState().curves)[0];
    // manually move to a user category
    const userCat = useCurveStore.getState().createCategory('mine');
    useCurveStore.getState().setCurveCategory(id1, userCat);
    expect(useCurveStore.getState().curveCategory[id1]).toBe(userCat);

    // import another curve
    const c2: CurveData = { name: 'B', data: [[0, 1]] as DataPoint[], metadata: { fileName: 'b.cdf', detectorMethodName: 'SEC' } };
    useCurveStore.getState().addCurves([c2]);
    // first curve keeps manual assignment
    expect(useCurveStore.getState().curveCategory[id1]).toBe(userCat);
  });

  it('resetWorkspace keeps curveCategory and categories', () => {
    const catId = useCurveStore.getState().createCategory('tmp');
    const curve: CurveData = { name: 'A', data: [[0, 1]] as DataPoint[], metadata: { fileName: 'a.cdf' } };
    useCurveStore.getState().addCurves([curve]);
    const id = Object.keys(useCurveStore.getState().curves)[0];
    useCurveStore.getState().setCurveCategory(id, catId);

    useCurveStore.getState().resetWorkspace();
    expect(useCurveStore.getState().curveCategory[id]).toBe(catId);
    // categories preserved (system + user)
    expect(useCurveStore.getState().categories.find((c) => c.id === catId)).toBeDefined();
    expect(useCurveStore.getState().categories).toHaveLength(7);
  });

  it('removeCurves deletes only non-staged curves, keeps staged', () => {
    const c1: CurveData = { name: 'A', data: [[0, 1]] as DataPoint[], metadata: { fileName: 'a.cdf' } };
    const c2: CurveData = { name: 'B', data: [[0, 1]] as DataPoint[], metadata: { fileName: 'b.cdf' } };
    const c3: CurveData = { name: 'C', data: [[0, 1]] as DataPoint[], metadata: { fileName: 'c.cdf' } };
    useCurveStore.getState().addCurves([c1, c2, c3]);
    const [id1, id2, id3] = Object.keys(useCurveStore.getState().curves);
    // stage id1 and id3
    useCurveStore.getState().toggleCurveVisibility(id1);
    useCurveStore.getState().toggleCurveVisibility(id3);

    useCurveStore.getState().removeCurves([id2]);

    const curves = useCurveStore.getState().curves;
    expect(curves[id1]).toBeDefined(); // staged, kept
    expect(curves[id3]).toBeDefined(); // staged, kept
    expect(curves[id2]).toBeUndefined(); // unstaged, deleted
    // curveCategory mapping for deleted curve cleared
    expect(useCurveStore.getState().curveCategory[id2]).toBeUndefined();
    // curveCategory for staged curves preserved
    expect(useCurveStore.getState().curveCategory[id1]).toBeDefined();
    // stagingOrder untouched
    expect(useCurveStore.getState().stagingOrder).toContain(id1);
    expect(useCurveStore.getState().stagingOrder).toContain(id3);
  });
});

describe('removeCurves / temporal.undo', () => {
  beforeEach(() => {
    useCurveStore.setState(CURVE_STORE_INITIAL);
    vi.useFakeTimers();
    useCurveStore.temporal.getState().clear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function seedCurves() {
    const a: CurveData = { name: 'A', displayName: 'Alpha', lineStyle: { color: '#f00' }, data: [[0, 1], [1, 2]] as DataPoint[] };
    const b: CurveData = { name: 'B', data: [[0, 3], [1, 4]] as DataPoint[] };
    const c: CurveData = { name: 'C', data: [[0, 5], [1, 6]] as DataPoint[] };
    useCurveStore.getState().addCurves([a, b, c]);
    const [idA, idB, idC] = Object.keys(useCurveStore.getState().curves);
    return { idA, idB, idC };
  }

  // Advance past the cool-off window so the discrete delete is fully landed
  // in pastStates before we undo. A single tracked set is recorded
  // immediately, but advancing avoids any pending-cool-off interference.
  function land() {
    vi.advanceTimersByTime(UNDO_COOL_OFF_MS + 1);
  }

  it('undo restores staged curve in original position', () => {
    const { idA, idB } = seedCurves();
    useCurveStore.getState().toggleCurveVisibility(idA);
    useCurveStore.getState().toggleCurveVisibility(idB);
    land();
    // stagingOrder [A, B]; A is an alias + color override curve
    useCurveStore.getState().removeCurves([idA]);
    land();

    let s = useCurveStore.getState();
    expect(s.curves[idA]).toBeUndefined();
    expect(s.stagingOrder).toEqual([idB]);

    useCurveStore.temporal.getState().undo();
    s = useCurveStore.getState();
    expect(s.curves[idA]).toBeDefined();
    expect(s.curves[idA].displayName).toBe('Alpha');
    expect(s.curves[idA].lineStyle?.color).toBe('#f00');
    expect(s.visibleCurves[idA]).toBe(true);
    expect(s.stagingOrder).toEqual([idA, idB]); // original position restored
    expect(s.curveCategory[idA]).toBeDefined();
  });

  it('undo restores baselineId when the deleted curve was the baseline', () => {
    const { idA, idB } = seedCurves();
    useCurveStore.getState().toggleCurveVisibility(idA);
    useCurveStore.getState().toggleCurveVisibility(idB);
    land();
    // baseline = last visible in stagingOrder = idB
    expect(useCurveStore.getState().baselineId).toBe(idB);

    useCurveStore.getState().removeCurves([idB]);
    land();
    expect(useCurveStore.getState().baselineId).toBe(idA);

    useCurveStore.temporal.getState().undo();
    expect(useCurveStore.getState().baselineId).toBe(idB);
  });

  it('undo restores category mapping and offsets', () => {
    const { idA } = seedCurves();
    const userCat = useCurveStore.getState().createCategory('批次1');
    land();
    useCurveStore.getState().setCurveCategory(idA, userCat);
    useCurveStore.getState().setCurveOffset(idA, { xOffset: 5 });
    land();

    useCurveStore.getState().removeCurves([idA]);
    land();
    useCurveStore.temporal.getState().undo();
    const s = useCurveStore.getState();
    expect(s.curveCategory[idA]).toBe(userCat);
    expect(s.offsets[idA].xOffset).toBe(5);
  });

  it('bulk delete (all unstaged) restores every curve', () => {
    const { idA, idB, idC } = seedCurves();
    useCurveStore.getState().toggleCurveVisibility(idC);
    land();
    const unstaged = [idA, idB];
    useCurveStore.getState().removeCurves(unstaged);
    land();
    let s = useCurveStore.getState();
    expect(Object.keys(s.curves)).toEqual([idC]);

    useCurveStore.temporal.getState().undo();
    s = useCurveStore.getState();
    expect(s.curves[idA]).toBeDefined();
    expect(s.curves[idB]).toBeDefined();
    expect(s.stagingOrder).toEqual([idC]);
  });

  it('undo rewinds the stack — a curve added after the delete is removed when rewinding past it', () => {
    // Direction 1: undo replays past states stepwise (a rewind), unlike the
    // old restoreDeletion which targeted only the deleted ids and left later
    // additions alone (never-clobber). Curve ids embed timestamps in prod,
    // so a same-id collision is impossible; this uses a distinct id to show
    // the rewind semantics concretely.
    const a: CurveData = { name: 'A', data: [[0, 1]] as DataPoint[] };
    useCurveStore.getState().addCurves([a]);
    const idA = Object.keys(useCurveStore.getState().curves)[0];
    land();
    useCurveStore.getState().removeCurves([idA]);
    land();
    // Add a brand-new curve AFTER the delete.
    const b: CurveData = { name: 'B', data: [[0, 2]] as DataPoint[] };
    useCurveStore.getState().addCurves([b]);
    const idB = Object.keys(useCurveStore.getState().curves).find((id) => id !== idA)!;
    expect(idB).not.toBe(idA);
    land();
    expect(useCurveStore.getState().curves[idB]).toBeDefined();

    // First undo reverts the addCurves(B): rewinds to the post-delete state
    // (B gone, A still gone).
    useCurveStore.temporal.getState().undo();
    expect(useCurveStore.getState().curves[idB]).toBeUndefined();
    expect(useCurveStore.getState().curves[idA]).toBeUndefined();

    // Second undo reverts the delete: A restored.
    useCurveStore.temporal.getState().undo();
    expect(useCurveStore.getState().curves[idA]).toBeDefined();
    expect(useCurveStore.getState().curves[idA].name).toBe('A');
  });

  it('delete is undoable after the Toast would have expired', () => {
    // The Toast undo button now calls temporal.undo(); since the delete is in
    // zundo history, Ctrl+Z works even past the 8s Toast window.
    const { idA } = seedCurves();
    land();
    useCurveStore.getState().removeCurves([idA]);
    land();
    // Simulate Toast expiry: > 8 seconds pass with no further action.
    vi.advanceTimersByTime(10_000);
    expect(useCurveStore.getState().curves[idA]).toBeUndefined();
    useCurveStore.temporal.getState().undo();
    expect(useCurveStore.getState().curves[idA]).toBeDefined();
  });
});

describe('applyAlignmentOffsets / temporal.undo', () => {
  beforeEach(() => {
    useCurveStore.setState(CURVE_STORE_INITIAL);
    vi.useFakeTimers();
    useCurveStore.temporal.getState().clear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function land() {
    vi.advanceTimersByTime(UNDO_COOL_OFF_MS + 1);
  }

  it('writes all target offsets in one atomic history entry', () => {
    const a: CurveData = { name: 'A', data: [[0, 1]] as DataPoint[] };
    const b: CurveData = { name: 'B', data: [[0, 2]] as DataPoint[] };
    const c: CurveData = { name: 'C', data: [[0, 3]] as DataPoint[] };
    useCurveStore.getState().addCurves([a, b, c]);
    const [idA, idB, idC] = Object.keys(useCurveStore.getState().curves);
    land();

    const before = useCurveStore.temporal.getState().pastStates.length;
    useCurveStore.getState().applyAlignmentOffsets({
      [idA]: { xOffset: 1, yOffset: 0 },
      [idB]: { xOffset: 2, yOffset: 0 },
      [idC]: { xOffset: 3, yOffset: 0 },
    });
    land();

    const offsets = useCurveStore.getState().offsets;
    expect(offsets[idA].xOffset).toBe(1);
    expect(offsets[idB].xOffset).toBe(2);
    expect(offsets[idC].xOffset).toBe(3);
    // Exactly one new history entry for the whole batch.
    expect(useCurveStore.temporal.getState().pastStates.length).toBe(before + 1);

    // A single undo reverts ALL targets at once.
    useCurveStore.temporal.getState().undo();
    const after = useCurveStore.getState().offsets;
    expect(after[idA].xOffset).toBe(0);
    expect(after[idB].xOffset).toBe(0);
    expect(after[idC].xOffset).toBe(0);
  });

  it('redo reapplies the alignment offsets', () => {
    const a: CurveData = { name: 'A', data: [[0, 1]] as DataPoint[] };
    useCurveStore.getState().addCurves([a]);
    const [idA] = Object.keys(useCurveStore.getState().curves);
    land();

    useCurveStore.getState().applyAlignmentOffsets({ [idA]: { xOffset: 7, yOffset: 0 } });
    land();
    useCurveStore.temporal.getState().undo();
    expect(useCurveStore.getState().offsets[idA].xOffset).toBe(0);

    useCurveStore.temporal.getState().redo();
    expect(useCurveStore.getState().offsets[idA].xOffset).toBe(7);
  });
});
