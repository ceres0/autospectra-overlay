import { describe, it, expect, beforeEach } from 'vitest';
import { useUiStore } from '../uiStore';

describe('xAxisTitle', () => {
  beforeEach(() => {
    useUiStore.setState({ xAxisTitle: '时间' });
  });

  it('defaults to 时间', () => {
    expect(useUiStore.getState().xAxisTitle).toBe('时间');
  });

  it('setXAxisTitle updates the title', () => {
    useUiStore.getState().setXAxisTitle('波长');
    expect(useUiStore.getState().xAxisTitle).toBe('波长');
  });
});

describe('yAxisTitle', () => {
  beforeEach(() => {
    useUiStore.setState({ yAxisTitle: '强度' });
  });

  it('defaults to 强度', () => {
    expect(useUiStore.getState().yAxisTitle).toBe('强度');
  });

  it('setYAxisTitle updates the title', () => {
    useUiStore.getState().setYAxisTitle('吸光度');
    expect(useUiStore.getState().yAxisTitle).toBe('吸光度');
  });
});

describe('axis title persistence compatibility', () => {
  it('partial setState preserves defaults when titles omitted', () => {
    useUiStore.setState({ xAxisTitle: '时间', yAxisTitle: '强度' });
    useUiStore.setState({ showGrid: false });
    expect(useUiStore.getState().xAxisTitle).toBe('时间');
    expect(useUiStore.getState().yAxisTitle).toBe('强度');
  });
});

describe('yZoomRange', () => {
  beforeEach(() => {
    useUiStore.setState({ yZoomRange: null });
  });

  it('defaults to null', () => {
    expect(useUiStore.getState().yZoomRange).toBeNull();
  });

  it('setYZoomRange stores the range', () => {
    useUiStore.getState().setYZoomRange([10, 90]);
    expect(useUiStore.getState().yZoomRange).toEqual([10, 90]);
  });

  it('resetYZoomRange clears back to null', () => {
    useUiStore.getState().setYZoomRange([10, 90]);
    useUiStore.getState().resetYZoomRange();
    expect(useUiStore.getState().yZoomRange).toBeNull();
  });
});

describe('selectedUnstagedIds', () => {
  beforeEach(() => {
    useUiStore.setState({ selectedUnstagedIds: [] });
  });

  it('defaults to empty array', () => {
    expect(useUiStore.getState().selectedUnstagedIds).toEqual([]);
  });

  it('setSelectedUnstagedIds overwrites selection', () => {
    useUiStore.getState().setSelectedUnstagedIds(['c1', 'c2']);
    expect(useUiStore.getState().selectedUnstagedIds).toEqual(['c1', 'c2']);
    useUiStore.getState().setSelectedUnstagedIds(['c3']);
    expect(useUiStore.getState().selectedUnstagedIds).toEqual(['c3']);
  });

  it('toggleUnstagedSelection adds and removes', () => {
    useUiStore.getState().toggleUnstagedSelection('c1');
    expect(useUiStore.getState().selectedUnstagedIds).toEqual(['c1']);
    useUiStore.getState().toggleUnstagedSelection('c2');
    expect(useUiStore.getState().selectedUnstagedIds).toEqual(['c1', 'c2']);
    // toggle off
    useUiStore.getState().toggleUnstagedSelection('c1');
    expect(useUiStore.getState().selectedUnstagedIds).toEqual(['c2']);
  });

  it('clearUnstagedSelection empties selection', () => {
    useUiStore.getState().setSelectedUnstagedIds(['c1', 'c2']);
    useUiStore.getState().clearUnstagedSelection();
    expect(useUiStore.getState().selectedUnstagedIds).toEqual([]);
  });
});

describe('collapsedCategories', () => {
  beforeEach(() => {
    useUiStore.setState({ collapsedCategories: {} });
  });

  it('toggleCategoryCollapse flips state', () => {
    useUiStore.getState().toggleCategoryCollapse('cat:SEC');
    expect(useUiStore.getState().collapsedCategories['cat:SEC']).toBe(true);
    useUiStore.getState().toggleCategoryCollapse('cat:SEC');
    expect(useUiStore.getState().collapsedCategories['cat:SEC']).toBe(false);
  });

  it('setAllCategoriesCollapse replaces map', () => {
    useUiStore.getState().setAllCategoriesCollapse({ 'cat:SEC': true, 'cat:CEX': false });
    expect(useUiStore.getState().collapsedCategories).toEqual({
      'cat:SEC': true,
      'cat:CEX': false,
    });
  });

  it('setSearchPreCollapse stores snapshot', () => {
    useUiStore.getState().setSearchPreCollapse({ 'cat:SEC': true });
    expect(useUiStore.getState().searchPreCollapse).toEqual({ 'cat:SEC': true });
    useUiStore.getState().setSearchPreCollapse(null);
    expect(useUiStore.getState().searchPreCollapse).toBeNull();
  });
});
