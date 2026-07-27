import { describe, it, expect, beforeEach } from 'vitest';
import { useUiStore } from '../uiStore';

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
