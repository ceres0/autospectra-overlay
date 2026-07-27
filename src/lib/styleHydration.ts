import type { LineStyle, LabelStyle, LineType } from '@/types';
import { DEFAULT_LINE_STYLE, DEFAULT_LABEL_STYLE } from '@/types';

/**
 * Coerce an untrusted persisted lineStyle partial into a valid LineStyle:
 * backfill missing fields with defaults and reject wrong-typed values so a
 * corrupted blob (e.g. `{ width: null }` or `{ width: "abc" }`) cannot leak
 * a non-numeric `width` into a controlled <input> and trip React's
 * controlled/uncontrolled warning.
 */
export function hydrateLineStyle(partial: unknown): LineStyle {
  const src = (partial ?? {}) as Record<string, unknown>;
  const width =
    typeof src.width === 'number' && Number.isFinite(src.width)
      ? src.width
      : DEFAULT_LINE_STYLE.width;
  const type: LineStyle['type'] =
    src.type === 'solid' || src.type === 'dashed' || src.type === 'dotted'
      ? src.type
      : DEFAULT_LINE_STYLE.type;
  const color = typeof src.color === 'string' ? src.color : DEFAULT_LINE_STYLE.color;
  return { width, type, color };
}

/**
 * Coerce an untrusted persisted labelStyle partial into a valid LabelStyle,
 * mirroring `hydrateLineStyle`. Rejects wrong-typed values so a persisted
 * `fontSize: null` cannot break a controlled range input.
 */
export function hydrateLabelStyle(partial: unknown): LabelStyle {
  const src = (partial ?? {}) as Record<string, unknown>;
  const fontSize =
    typeof src.fontSize === 'number' && Number.isFinite(src.fontSize)
      ? src.fontSize
      : DEFAULT_LABEL_STYLE.fontSize;
  const fontFamily =
    typeof src.fontFamily === 'string' && src.fontFamily.length > 0
      ? src.fontFamily
      : DEFAULT_LABEL_STYLE.fontFamily;
  const fontWeight: LabelStyle['fontWeight'] =
    src.fontWeight === 'normal' || src.fontWeight === 'bold'
      ? src.fontWeight
      : DEFAULT_LABEL_STYLE.fontWeight;
  const color =
    typeof src.color === 'string' ? src.color : DEFAULT_LABEL_STYLE.color;
  return { fontSize, fontFamily, fontWeight, color };
}

/**
 * Sanitize an untrusted per-curve LineStyle partial override.
 * Keeps only validly-typed fields; drops null and wrong-typed values (treats
 * as absent). Returns a Partial<LineStyle> — absent fields stay absent so the
 * cascade to the global default (`uiStore.lineStyle`) is preserved.
 *
 * Unlike `hydrateLineStyle`, this does NOT backfill missing fields with
 * defaults — doing so would break the per-curve→global cascade.
 */
export function sanitizePartialLineStyle(src: unknown): Partial<LineStyle> {
  if (src == null || typeof src !== 'object') return {};
  const s = src as Record<string, unknown>;
  const result: Partial<LineStyle> = {};
  if (typeof s.width === 'number' && Number.isFinite(s.width)) {
    result.width = s.width;
  }
  if (s.type === 'solid' || s.type === 'dashed' || s.type === 'dotted') {
    result.type = s.type as LineType;
  }
  if (typeof s.color === 'string') {
    result.color = s.color;
  }
  return result;
}

/**
 * Sanitize an untrusted per-annotation LabelStyle partial override.
 * Same contract as `sanitizePartialLineStyle`: drops wrong-typed/null fields,
 * preserves absence (cascade intact).
 */
export function sanitizePartialLabelStyle(src: unknown): Partial<LabelStyle> {
  if (src == null || typeof src !== 'object') return {};
  const s = src as Record<string, unknown>;
  const result: Partial<LabelStyle> = {};
  if (typeof s.fontSize === 'number' && Number.isFinite(s.fontSize)) {
    result.fontSize = s.fontSize;
  }
  if (typeof s.fontFamily === 'string' && s.fontFamily.length > 0) {
    result.fontFamily = s.fontFamily;
  }
  if (s.fontWeight === 'normal' || s.fontWeight === 'bold') {
    result.fontWeight = s.fontWeight as LabelStyle['fontWeight'];
  }
  if (typeof s.color === 'string') {
    result.color = s.color;
  }
  return result;
}