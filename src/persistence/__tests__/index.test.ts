import { describe, it, expect } from 'vitest';
import { buildWorkspaceSnapshot, applyWorkspaceSnapshot } from '../index';
import { sanitizePartialLineStyle, sanitizePartialLabelStyle } from '@/lib/styleHydration';
import { useCurveStore } from '@/store';
import { SYSTEM_CATEGORIES, CATEGORY_IDS } from '@/parser/classifyCurve';

describe('buildWorkspaceSnapshot', () => {
  it('includes all required fields', () => {
    useCurveStore.setState({
      curveScales: { c1: 2.0 },
      curveScaleOffsets: { c1: 30 },
      globalScale: 1.5,
    });
    const state = useCurveStore.getState();
    const snapshot = buildWorkspaceSnapshot(state);

    expect(snapshot).toHaveProperty('version');
    expect(snapshot.version).toBe(7);
    expect(snapshot).toHaveProperty('curves');
    expect(snapshot).toHaveProperty('offsets');
    expect(snapshot).toHaveProperty('baselineId');
    expect(snapshot).toHaveProperty('braces');
    expect(snapshot).toHaveProperty('stagingOrder');
    expect(snapshot).toHaveProperty('visibleCurves');
    expect(snapshot).toHaveProperty('layerSpacing');
    expect(snapshot).toHaveProperty('pointLabels');
    expect(snapshot).toHaveProperty('curveScales');
    expect(snapshot).toHaveProperty('curveScaleOffsets');
    expect(snapshot).toHaveProperty('globalScale');
    expect(snapshot).toHaveProperty('categories');
    expect(snapshot).toHaveProperty('curveCategory');
    expect(snapshot).toHaveProperty('savedAt');
    expect(snapshot).not.toHaveProperty('normalizeFactors');
    expect(snapshot.curveScales).toEqual({ c1: 2.0 });
    expect(snapshot.curveScaleOffsets).toEqual({ c1: 30 });
    expect(snapshot.globalScale).toBe(1.5);
  });
});

describe('applyWorkspaceSnapshot', () => {
  it('returns defaults for missing fields (old snapshot compatibility)', () => {
    const result = applyWorkspaceSnapshot({
      version: 2,
      curves: {},
      offsets: {},
      savedAt: Date.now(),
    });

    expect(result.curveScales).toEqual({});
    expect(result.curveScaleOffsets).toEqual({});
    expect(result.globalScale).toBe(1);
    expect(result.braces).toEqual([]);
    expect(result.pointLabels).toEqual([]);
    expect(result.stagingOrder).toEqual([]);
    expect(result.visibleCurves).toEqual({});
    expect(result.layerSpacing).toBe(0);
    expect(result.baselineId).toBeNull();
    expect(result.categories).toEqual(SYSTEM_CATEGORIES);
    expect(result.curveCategory).toEqual({});
  });

  it('restores all fields from a complete snapshot', () => {
    const snapshot = {
      version: 6,
      curves: { c1: { name: 'test', data: [[0, 1]] } },
      offsets: { c1: { xOffset: 5, yOffset: 0 } },
      baselineId: 'c1',
      braces: [{ id: 'b1', type: 'horizontal', startX: 0, endX: 10, label: 'test', y: 5 }],
      stagingOrder: ['c1'],
      visibleCurves: { c1: true },
      layerSpacing: 0.3,
      pointLabels: [{ id: 'p1', x: 5, y: 3, label: 'test' }],
      curveScales: { c1: 2.0 },
      curveScaleOffsets: { c1: 30 },
      globalScale: 1.5,
      categories: [...SYSTEM_CATEGORIES, { id: 'cat:user1', name: 'mine' }],
      curveCategory: { c1: 'cat:user1' },
      savedAt: Date.now(),
    };

    const result = applyWorkspaceSnapshot(snapshot);

    expect(result.curveScales).toEqual({ c1: 2.0 });
    expect(result.curveScaleOffsets).toEqual({ c1: 30 });
    expect(result.globalScale).toBe(1.5);
    expect(result.layerSpacing).toBe(0.3);
    expect(result.baselineId).toBe('c1');
    expect(result.categories).toHaveLength(7);
    expect(result.curveCategory).toEqual({ c1: 'cat:user1' });
  });

  it('resets layerSpacing to 0 for old version snapshots', () => {
    const result = applyWorkspaceSnapshot({
      version: 1,
      curves: {},
      layerSpacing: 0.5,
      savedAt: Date.now(),
    });

    expect(result.layerSpacing).toBe(0);
  });
});

describe('v5 -> v6 category migration (re-runs classifier)', () => {
  it('classifies curves with keyword metadata on v5 snapshot', () => {
    const result = applyWorkspaceSnapshot({
      version: 5,
      curves: {
        c1: { name: 'A', data: [[0, 1]], metadata: { fileName: 'a.cdf', detectorMethodName: 'SEC' } },
        c2: { name: 'B', data: [[0, 1]], metadata: { fileName: 'b.asc' } },
      },
      savedAt: Date.now(),
    });

    expect(result.curveCategory.c1).toBe(CATEGORY_IDS.SEC);
    // ASC fast-path via metadata.fileName
    expect(result.curveCategory.c2).toBe(CATEGORY_IDS.CE_SDS);
  });

  it('curves without metadata fall to uncategorized', () => {
    const result = applyWorkspaceSnapshot({
      version: 5,
      curves: {
        c1: { name: 'A', data: [[0, 1]] },
      },
      savedAt: Date.now(),
    });

    expect(result.curveCategory.c1).toBe(CATEGORY_IDS.UNCATEGORIZED);
  });

  it('preserves existing manual assignments on v5 snapshot (no overwrite)', () => {
    const result = applyWorkspaceSnapshot({
      version: 5,
      curves: {
        c1: { name: 'A', data: [[0, 1]], metadata: { fileName: 'a.cdf', detectorMethodName: 'SEC' } },
      },
      curveCategory: { c1: 'cat:user1' },
      savedAt: Date.now(),
    });

    // Manual assignment preserved; classifier not run for c1
    expect(result.curveCategory.c1).toBe('cat:user1');
  });

  it('v6 snapshot migrates CE/CE-SDS merge (v6→v7)', () => {
    const snapshot = {
      version: 6,
      curves: {
        c1: { name: 'A', data: [[0, 1]], metadata: { fileName: 'a.cdf', detectorMethodName: 'SEC' } },
      },
      categories: [...SYSTEM_CATEGORIES, { id: 'cat:user1', name: 'mine' }],
      curveCategory: { c1: 'cat:user1' },
      savedAt: Date.now(),
    };

    const result = applyWorkspaceSnapshot(snapshot);

    expect(result.categories).toHaveLength(7);
    // v6 does NOT re-run classifier; keeps stored mapping
    expect(result.curveCategory.c1).toBe('cat:user1');
  });

  it('missing version treated as v2 → runs full migration chain to v7', () => {
    const result = applyWorkspaceSnapshot({
      curves: {
        c1: { name: 'A', data: [[0, 1]], metadata: { fileName: 'a.cdf', detectorMethodName: 'SEC' } },
      },
      savedAt: Date.now(),
    });

    expect(result.curveCategory.c1).toBe(CATEGORY_IDS.SEC);
  });

  it('new fields sync across IndexedDB + JSON paths via shared pure functions', () => {
    // buildWorkspaceSnapshot writes categories/curveCategory; applyWorkspaceSnapshot
    // reads them — same field set on both paths.
    useCurveStore.setState({
      curveCategory: { c1: CATEGORY_IDS.CEX },
    });
    const snapshot = buildWorkspaceSnapshot(useCurveStore.getState());
    expect(snapshot).toHaveProperty('categories');
    expect(snapshot).toHaveProperty('curveCategory');
    expect(snapshot.curveCategory).toEqual({ c1: CATEGORY_IDS.CEX });

    const restored = applyWorkspaceSnapshot(snapshot);
    expect(restored.curveCategory).toEqual({ c1: CATEGORY_IDS.CEX });
    expect(restored.categories).toEqual(SYSTEM_CATEGORIES);
  });
});

describe('v3 -> v4 scale migration (normalizeFactors merged into curveScales)', () => {
  it('merges normalizeFactors into curveScales on v3 snapshot', () => {
    const result = applyWorkspaceSnapshot({
      version: 3,
      curves: {},
      curveScales: { c1: 0.8, c2: 1.0 },
      normalizeFactors: { c1: 2.0, c2: 0.5 },
      savedAt: Date.now(),
    });

    // c1: 0.8 * 2.0 = 1.6
    expect(result.curveScales.c1).toBeCloseTo(1.6, 5);
    // c2: 1.0 * 0.5 = 0.5
    expect(result.curveScales.c2).toBeCloseTo(0.5, 5);
  });

  it('handles curve with normalizeFactor but no existing curveScale', () => {
    const result = applyWorkspaceSnapshot({
      version: 3,
      curves: {},
      curveScales: {},
      normalizeFactors: { c1: 3.0 },
      savedAt: Date.now(),
    });

    // (1 ?? 1) * 3.0 = 3.0
    expect(result.curveScales.c1).toBeCloseTo(3.0, 5);
  });

  it('passes v4 snapshots through unchanged (no migration)', () => {
    const result = applyWorkspaceSnapshot({
      version: 4,
      curves: {},
      curveScales: { c1: 2.0 },
      normalizeFactors: { c1: 5.0 }, // should be ignored, not merged
      savedAt: Date.now(),
    });

    expect(result.curveScales).toEqual({ c1: 2.0 });
  });

  it('runs color migration (v2->v3) then scale migration (v3->v4) for missing version', () => {
    const result = applyWorkspaceSnapshot({
      curves: { c1: { name: 'test', data: [[0, 1]], color: '#000000' } },
      curveScales: { c1: 1.0 },
      normalizeFactors: { c1: 2.0 },
      savedAt: Date.now(),
    });

    // Color migrated
    expect(result.curves.c1.lineStyle).toEqual({ color: '#000000' });
    // Scale migrated: 1.0 * 2.0 = 2.0
    expect(result.curveScales.c1).toBeCloseTo(2.0, 5);
  });
});

describe('curve color migration (v2 -> v3)', () => {
  it('migrates a v2 top-level color into lineStyle.color', () => {
    const result = applyWorkspaceSnapshot({
      version: 2,
      curves: { c1: { name: 'test', data: [[0, 1]], color: '#1f77b4' } },
      savedAt: Date.now(),
    });

    expect(result.curves.c1.lineStyle).toEqual({ color: '#1f77b4' });
    expect((result.curves.c1 as unknown as Record<string, unknown>).color).toBeUndefined();
  });

  it('does not clobber an existing lineStyle.color override when migrating v2', () => {
    const result = applyWorkspaceSnapshot({
      version: 2,
      curves: { c1: { name: 'test', data: [[0, 1]], color: '#aaaaaa', lineStyle: { color: '#ff0000', width: 3 } } },
      savedAt: Date.now(),
    });

    // Existing lineStyle.color wins; stray top-level color is dropped.
    expect(result.curves.c1.lineStyle).toEqual({ color: '#ff0000', width: 3 });
    expect((result.curves.c1 as unknown as Record<string, unknown>).color).toBeUndefined();
  });

  it('passes v3 snapshots through unchanged (no migration)', () => {
    const result = applyWorkspaceSnapshot({
      version: 3,
      curves: { c1: { name: 'test', data: [[0, 1]], lineStyle: { color: '#ff0000' } } },
      savedAt: Date.now(),
    });

    expect(result.curves.c1.lineStyle).toEqual({ color: '#ff0000' });
  });

  it('treats a missing version as v2 (runs color migration)', () => {
    const result = applyWorkspaceSnapshot({
      curves: { c1: { name: 'test', data: [[0, 1]], color: '#000000' } },
      savedAt: Date.now(),
    });

    expect(result.curves.c1.lineStyle).toEqual({ color: '#000000' });
    expect((result.curves.c1 as unknown as Record<string, unknown>).color).toBeUndefined();
  });
});

describe('v4 -> v5 annotation Y migration', () => {
  it('carries legacy brace yOffset with y placeholder', () => {
    const result = applyWorkspaceSnapshot({
      version: 4,
      curves: {},
      braces: [{ id: 'b1', type: 'horizontal', startX: 0, endX: 10, label: 't', yOffset: 20 }],
      savedAt: Date.now(),
    });

    expect(result.braces).toHaveLength(1);
    expect(result.braces[0].y).toBe(0); // placeholder until first-render migration
    expect(result.braces[0].yOffset).toBe(20); // carried for runtime migration
  });

  it('carries legacy point-label yOffset with y placeholder', () => {
    const result = applyWorkspaceSnapshot({
      version: 4,
      curves: {},
      pointLabels: [{ id: 'p1', x: 5, yOffset: -10, label: 't' }],
      savedAt: Date.now(),
    });

    expect(result.pointLabels).toHaveLength(1);
    expect(result.pointLabels[0].y).toBe(0);
    expect(result.pointLabels[0].yOffset).toBe(-10);
  });

  it('passes v5 braces/point-labels with y through unchanged (no yOffset)', () => {
    const result = applyWorkspaceSnapshot({
      version: 5,
      curves: {},
      braces: [{ id: 'b1', type: 'horizontal', startX: 0, endX: 10, label: 't', y: 42 }],
      pointLabels: [{ id: 'p1', x: 5, y: 7, label: 't' }],
      savedAt: Date.now(),
    });

    expect(result.braces[0].y).toBe(42);
    expect(result.braces[0].yOffset).toBeUndefined();
    expect(result.pointLabels[0].y).toBe(7);
    expect(result.pointLabels[0].yOffset).toBeUndefined();
  });

  it('runs color + scale + annotation mapping for missing version', () => {
    const result = applyWorkspaceSnapshot({
      curves: { c1: { name: 'test', data: [[0, 1]], color: '#000000' } },
      curveScales: { c1: 1.0 },
      normalizeFactors: { c1: 2.0 },
      braces: [{ id: 'b1', type: 'horizontal', startX: 0, endX: 10, label: 't', yOffset: 5 }],
      savedAt: Date.now(),
    });

    // color migrated
    expect(result.curves.c1.lineStyle).toEqual({ color: '#000000' });
    // scale migrated
    expect(result.curveScales.c1).toBeCloseTo(2.0, 5);
    // brace mapping applied (y placeholder + legacy yOffset carried)
    expect(result.braces[0].y).toBe(0);
    expect(result.braces[0].yOffset).toBe(5);
  });

  describe('v6→v7 migration: CE / CE-SDS merged', () => {
    it('remaps curveCategory cat:CE → cat:CE-SDS', () => {
      const result = applyWorkspaceSnapshot({
        version: 6,
        curves: {
          c1: { name: 'A', data: [[0, 1]], metadata: { fileName: 'a.cdf' } },
          c2: { name: 'B', data: [[0, 1]], metadata: { fileName: 'b.cdf' } },
        },
        curveCategory: { c1: 'cat:CE', c2: 'cat:CE-SDS' },
        categories: [
          { id: 'cat:CE-SDS', name: 'CE-SDS' },
          { id: 'cat:CE', name: 'CE' },
          { id: 'cat:uncategorized', name: '未分类' },
        ],
        savedAt: Date.now(),
      });

      expect(result.curveCategory.c1).toBe('cat:CE-SDS');
      expect(result.curveCategory.c2).toBe('cat:CE-SDS');
      // cat:CE entry removed, cat:CE-SDS renamed
      const catIds = result.categories.map((c) => c.id);
      expect(catIds).not.toContain('cat:CE');
      expect(catIds).toContain('cat:CE-SDS');
      const ceSdsCat = result.categories.find((c) => c.id === 'cat:CE-SDS');
      expect(ceSdsCat?.name).toBe('CE\\CE-SDS');
    });

    it('no-op when v6 snapshot has no cat:CE', () => {
      const result = applyWorkspaceSnapshot({
        version: 6,
        curves: {
          c1: { name: 'A', data: [[0, 1]], metadata: { fileName: 'a.cdf' } },
        },
        curveCategory: { c1: CATEGORY_IDS.SEC },
        categories: [
          { id: CATEGORY_IDS.SEC, name: 'SEC' },
          { id: CATEGORY_IDS.UNCATEGORIZED, name: '未分类' },
        ],
        savedAt: Date.now(),
      });

      expect(result.curveCategory.c1).toBe(CATEGORY_IDS.SEC);
      expect(result.categories.map((c) => c.id)).toEqual([CATEGORY_IDS.SEC, CATEGORY_IDS.UNCATEGORIZED]);
      // CE-SDS name not changed since it wasn't in the snapshot
    });
  });
});

describe('sanitizePartialLineStyle', () => {
  it('keeps valid fields', () => {
    const result = sanitizePartialLineStyle({ width: 2, type: 'dashed', color: '#ff0000' });
    expect(result).toEqual({ width: 2, type: 'dashed', color: '#ff0000' });
  });

  it('drops wrong-typed width', () => {
    const result = sanitizePartialLineStyle({ width: 'thick', type: 'solid', color: '#000' });
    expect(result).toEqual({ type: 'solid', color: '#000' });
  });

  it('drops null fields', () => {
    const result = sanitizePartialLineStyle({ width: null, color: null, type: 'solid' });
    expect(result).toEqual({ type: 'solid' });
  });

  it('returns empty object for null/undefined input', () => {
    expect(sanitizePartialLineStyle(null)).toEqual({});
    expect(sanitizePartialLineStyle(undefined)).toEqual({});
  });

  it('drops unknown type values', () => {
    const result = sanitizePartialLineStyle({ type: 'wiggly', color: '#000' });
    expect(result).toEqual({ color: '#000' });
  });

  it('drops non-string color', () => {
    const result = sanitizePartialLineStyle({ color: 123 });
    expect(result).toEqual({});
  });
});

describe('sanitizePartialLabelStyle', () => {
  it('keeps valid fields', () => {
    const result = sanitizePartialLabelStyle({ fontSize: 12, fontFamily: 'Arial', fontWeight: 'bold', color: '#000' });
    expect(result).toEqual({ fontSize: 12, fontFamily: 'Arial', fontWeight: 'bold', color: '#000' });
  });

  it('drops wrong-typed fontSize', () => {
    const result = sanitizePartialLabelStyle({ fontSize: 'large', color: '#000' });
    expect(result).toEqual({ color: '#000' });
  });

  it('drops invalid fontWeight', () => {
    const result = sanitizePartialLabelStyle({ fontWeight: 'heavy', color: '#000' });
    expect(result).toEqual({ color: '#000' });
  });

  it('drops empty fontFamily', () => {
    const result = sanitizePartialLabelStyle({ fontFamily: '', color: '#000' });
    expect(result).toEqual({ color: '#000' });
  });

  it('drops null fields', () => {
    const result = sanitizePartialLabelStyle({ fontSize: null, fontFamily: null, fontWeight: null, color: null });
    expect(result).toEqual({});
  });
});

describe('applyWorkspaceSnapshot per-curve style sanitization', () => {
  it('sanitizes per-curve lineStyle — drops wrong-typed fields', () => {
    const result = applyWorkspaceSnapshot({
      version: 7,
      curves: {
        c1: { name: 'A', data: [[0, 1]], lineStyle: { width: 'thick', type: 'wiggly', color: null } },
        c2: { name: 'B', data: [[0, 1]], lineStyle: { width: 2, color: '#ff0000' } },
        c3: { name: 'C', data: [[0, 1]] },
      },
      curveCategory: {},
      savedAt: Date.now(),
    });

    // c1: all wrong-typed → lineStyle stripped entirely (undefined)
    expect(result.curves.c1.lineStyle).toBeUndefined();
    // c2: partial override with valid fields preserved
    expect(result.curves.c2.lineStyle).toEqual({ width: 2, color: '#ff0000' });
    // c3: no lineStyle → stays undefined
    expect(result.curves.c3.lineStyle).toBeUndefined();
  });

  it('sanitizes brace labelStyle', () => {
    const result = applyWorkspaceSnapshot({
      version: 7,
      curves: {},
      curveCategory: {},
      braces: [{ id: 'b1', type: 'horizontal', startX: 0, endX: 10, label: 't', y: 10, labelStyle: { fontSize: 'big', color: null, fontWeight: 'bold' } }],
      savedAt: Date.now(),
    });

    expect(result.braces[0].labelStyle).toEqual({ fontWeight: 'bold' });
  });

  it('sanitizes pointLabel labelStyle', () => {
    const result = applyWorkspaceSnapshot({
      version: 7,
      curves: {},
      curveCategory: {},
      pointLabels: [{ id: 'p1', x: 5, y: 7, label: 't', labelStyle: { fontFamily: '', color: '#000' } }],
      savedAt: Date.now(),
    });

    expect(result.pointLabels[0].labelStyle).toEqual({ color: '#000' });
  });
});