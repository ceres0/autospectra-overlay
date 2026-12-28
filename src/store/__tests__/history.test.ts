import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCurveStore, UNDO_COOL_OFF_MS } from '../curveStore';

const state = useCurveStore.getState;
const history = useCurveStore.temporal.getState;

describe('immediate discrete undo and grouped continuous input', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useCurveStore.setState(useCurveStore.getInitialState(), true);
    history().clear();
  });

  afterEach(() => {
    history().clear();
    vi.useRealTimers();
  });

  function add() {
    state().addCurves([{ name: 'A', data: [[0, 0]] }, { name: 'B', data: [[0, 1]] }]);
    return Object.keys(state().curves);
  }

  it('undo immediately after import and deletion restores exactly the deleted curve', () => {
    const [a, b] = add();
    state().removeCurves([a]);
    history().undo();
    expect(Object.keys(state().curves)).toEqual([a, b]);
    vi.advanceTimersByTime(UNDO_COOL_OFF_MS * 3);
    expect(history().futureStates).toHaveLength(1);
    history().redo();
    expect(Object.keys(state().curves)).toEqual([b]);
  });

  it('keeps alignment separate from staging and a just-finished manual drag', () => {
    const ids = add();
    state().setAllCurvesVisibility(true);
    for (let i = 1; i <= 75; i++) state().setCurveOffset(ids[0], { xOffset: i });
    state().applyAlignmentOffsets({ [ids[0]]: { xOffset: 3, yOffset: 0 } });
    expect(history().pastStates).toHaveLength(4);
    history().undo();
    expect(state().offsets[ids[0]].xOffset).toBe(75);
    expect(state().stagingOrder).toEqual(ids);
    history().undo();
    expect(state().offsets[ids[0]].xOffset).toBe(0);
    history().redo();
    expect(state().offsets[ids[0]].xOffset).toBe(75);
  });

  it('does not resurrect a pending slider edit after clearing the workspace history', () => {
    state().setLayerSpacing(0.1);
    state().setLayerSpacing(0.2);
    history().clear();
    vi.advanceTimersByTime(UNDO_COOL_OFF_MS * 2);
    expect(history().pastStates).toHaveLength(0);
  });

  it('separates targets and starts a new gesture after undo', () => {
    const [a, b] = add();
    state().setCurveScale(a, 2);
    state().setCurveScale(a, 3);
    state().setCurveScale(b, 4);
    history().undo();
    expect(state().curveScales).toEqual({ [a]: 3 });
    state().setCurveScale(b, 5);
    expect(history().futureStates).toHaveLength(0);
    history().undo();
    expect(state().curveScales).toEqual({ [a]: 3 });
  });

  it('does not overwrite identical sample names imported within one millisecond', () => {
    state().addCurves([{ name: 'same', data: [[0, 1]] }]);
    state().addCurves([{ name: 'same', data: [[0, 2]] }]);
    expect(Object.values(state().curves).map(c => c.data[0][1])).toEqual([1, 2]);
  });

  it('stages an entire folder as one undoable action and preserves an existing baseline on undo', () => {
    const [a, b] = add();
    state().toggleCurveVisibility(a);
    state().stageCurves([a, b, 'missing', b]);
    expect(state().stagingOrder).toEqual([a, b]);
    expect(state().baselineId).toBe(b);
    history().undo();
    expect(state().stagingOrder).toEqual([a]);
    expect(state().baselineId).toBe(a);
  });
});
