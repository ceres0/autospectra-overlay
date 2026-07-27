import { describe, it, expect } from 'vitest';
import {
  classifyCurve,
  CATEGORY_IDS,
  SYSTEM_CATEGORIES,
  isSystemCategory,
} from '@/parser/classifyCurve';

describe('classifyCurve', () => {
  describe('ASC fast-path', () => {
    it('returns CE-SDS for .asc regardless of metadata', () => {
      expect(classifyCurve('sample.asc', {})).toBe(CATEGORY_IDS.CE_SDS);
    });

    it('returns CE-SDS for .asc with empty metadata', () => {
      expect(classifyCurve('sample.asc', undefined)).toBe(CATEGORY_IDS.CE_SDS);
    });

    it('ASC extension is case-insensitive', () => {
      expect(classifyCurve('sample.ASC', { method: 'anything' })).toBe(
        CATEGORY_IDS.CE_SDS,
      );
    });

    it('ASC fast-path ignores metadata content', () => {
      // Even if metadata contains "SEC", ASC still wins → CE-SDS
      expect(
        classifyCurve('a.asc', { detectorMethodName: 'SEC' }),
      ).toBe(CATEGORY_IDS.CE_SDS);
    });
  });

  describe('keyword matching via metadata blob', () => {
    it('matches SEC via detectorMethodName', () => {
      expect(
        classifyCurve('a.cdf', { detectorMethodName: 'SEC' }),
      ).toBe(CATEGORY_IDS.SEC);
    });

    it('matches Glycan via sampleName', () => {
      expect(
        classifyCurve('a.cdf', { sampleName: 'Glycan analysis' }),
      ).toBe(CATEGORY_IDS.GLYCAN);
    });

    it('matches CEX', () => {
      expect(classifyCurve('a.arw', { SampleName: 'CEX run 001' })).toBe(
        CATEGORY_IDS.CEX,
      );
    });

    it('matches icIEF', () => {
      expect(
        classifyCurve('a.cdf', { detectorMethodName: 'icIEF' }),
      ).toBe(CATEGORY_IDS.ICIEF);
    });

    it('matches CE when it is the only hit', () => {
      expect(classifyCurve('a.cdf', { method: 'CE method' })).toBe(
        CATEGORY_IDS.CE_SDS,
      );
    });
  });

  describe('specificity priority (CEX before merged CE\\CE-SDS)', () => {
    it('CE-SDS and CE both go to CE\\CE-SDS', () => {
      expect(
        classifyCurve('a.cdf', { method: 'CE-SDS method' }),
      ).toBe(CATEGORY_IDS.CE_SDS);
      expect(
        classifyCurve('a.cdf', { method: 'CE method' }),
      ).toBe(CATEGORY_IDS.CE_SDS);
    });

    it('CEX wins over CE substring', () => {
      // "CEX" contains "CE" as substring; CEX checked first and wins
      expect(classifyCurve('a.cdf', { method: 'CEX analysis' })).toBe(
        CATEGORY_IDS.CEX,
      );
    });

    it('CEX wins over CE-SDS when both present (CEX checked first)', () => {
      // CE\CE-SDS merged entry is at end of MATCH_ORDER; CEX is earlier.
      expect(
        classifyCurve('a.cdf', {
          a: 'CE-SDS',
          b: 'CEX',
        }),
      ).toBe(CATEGORY_IDS.CEX);
    });
  });

  describe('case-sensitive three-form matching', () => {
    it('matches original form (icIEF)', () => {
      expect(
        classifyCurve('a.cdf', { x: 'icIEF profile' }),
      ).toBe(CATEGORY_IDS.ICIEF);
    });

    it('matches UPPERCASE form (ICIEF)', () => {
      expect(
        classifyCurve('a.cdf', { x: 'ICIEF profile' }),
      ).toBe(CATEGORY_IDS.ICIEF);
    });

    it('matches lowercase form (icief)', () => {
      expect(
        classifyCurve('a.cdf', { x: 'icief profile' }),
      ).toBe(CATEGORY_IDS.ICIEF);
    });

    it('Glycan three forms', () => {
      expect(classifyCurve('a.cdf', { x: 'Glycan' })).toBe(
        CATEGORY_IDS.GLYCAN,
      );
      expect(classifyCurve('a.cdf', { x: 'GLYCAN' })).toBe(
        CATEGORY_IDS.GLYCAN,
      );
      expect(classifyCurve('a.cdf', { x: 'glycan' })).toBe(
        CATEGORY_IDS.GLYCAN,
      );
    });

    it('SEC three forms', () => {
      expect(classifyCurve('a.cdf', { x: 'SEC' })).toBe(CATEGORY_IDS.SEC);
      expect(classifyCurve('a.cdf', { x: 'sec' })).toBe(CATEGORY_IDS.SEC);
    });
  });

  describe('no match falls to uncategorized', () => {
    it('metadata with no keyword hit', () => {
      expect(
        classifyCurve('a.cdf', { sampleName: 'Random Sample 001' }),
      ).toBe(CATEGORY_IDS.UNCATEGORIZED);
    });

    it('empty metadata object', () => {
      expect(classifyCurve('a.cdf', {})).toBe(CATEGORY_IDS.UNCATEGORIZED);
    });

    it('undefined metadata', () => {
      expect(classifyCurve('a.cdf', undefined)).toBe(
        CATEGORY_IDS.UNCATEGORIZED,
      );
    });

    it('metadata values that only look like keywords as substrings of unrelated words do not match CE/SEC edge — documented risk', () => {
      // "process" contains "ce"; "section" contains "sec". These are the
      // documented false-positive risk. Behavior here is current contract:
      // substring match is case-sensitive against the three forms, so "ce"
      // (lowercase) matches "process" → CE. This test pins the current
      // (accepted-risk) behavior so any future token-boundary fix updates it.
      expect(classifyCurve('a.cdf', { note: 'process' })).toBe(
        CATEGORY_IDS.CE_SDS,
      );
      expect(classifyCurve('a.cdf', { note: 'section' })).toBe(
        CATEGORY_IDS.SEC,
      );
    });
  });

  describe('multiple fields / blob concatenation', () => {
    it('scans across all metadata values', () => {
      expect(
        classifyCurve('a.cdf', {
          operatorName: 'John',
          detectorUnit: 'UV',
          detectorMethodName: 'SEC',
        }),
      ).toBe(CATEGORY_IDS.SEC);
    });

    it('does not match alias "Size Exclusion" (no aliases maintained)', () => {
      // Per contract: only {original, UPPER, lower} three forms; no extra
      // aliases. "Size Exclusion" contains neither "SEC" nor "sec".
      expect(
        classifyCurve('a.cdf', { detectorMethodName: 'Size Exclusion' }),
      ).toBe(CATEGORY_IDS.UNCATEGORIZED);
    });

    it('does not match on metadata keys (only values)', () => {
      // key "SECColumn" is not scanned; value has no keyword
      expect(
        classifyCurve('a.cdf', { SECColumn: 'plain value' }),
      ).toBe(CATEGORY_IDS.UNCATEGORIZED);
    });
  });

  describe('constants', () => {
    it('SYSTEM_CATEGORIES has 6 entries in order', () => {
      expect(SYSTEM_CATEGORIES).toHaveLength(6);
      expect(SYSTEM_CATEGORIES.map((c) => c.id)).toEqual([
        CATEGORY_IDS.CE_SDS,
        CATEGORY_IDS.ICIEF,
        CATEGORY_IDS.CEX,
        CATEGORY_IDS.SEC,
        CATEGORY_IDS.GLYCAN,
        CATEGORY_IDS.UNCATEGORIZED,
      ]);
    });

    it('isSystemCategory identifies system ids', () => {
      expect(isSystemCategory(CATEGORY_IDS.SEC)).toBe(true);
      expect(isSystemCategory('cat:user-xyz')).toBe(false);
    });
  });
});
