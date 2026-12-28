import { decimal, splitFields } from './delimited';

export interface FormatInfo {
  delimiter: '\t' | ',';
  columnCount: number;
  hasHeader: boolean;
  headerLine: number; // 0-indexed line number of the header row, or -1
  dataStartLine: number; // 0-indexed line number of first data row
  metadata: Record<string, string>;
}

/**
 * Known metadata keys in Waters Empower ARW V2 export order.
 * V2 serializes metadata as: "<value-of-prev-key> <NextKey>" on each line,
 * so the parser advances through this list by matching line suffixes.
 */
export const EMPOWER_V2_KEYS = [
  'SampleName',
  'Channel Description',
  'Date Acquired',
  'Det. Units',
  'Acq Method Set',
  'Instrument Method Name',
  'Comments',
] as const;

const timeHeading = /^(?:time|rt|retention\s*time|时间|保留时间)(?:\s*(?:\([^)]*\)|\[[^\]]*\]|\/\s*\w+))?$/i;

/** Infer the separator from the signal section, not the number of commas in metadata. */
export function detectFormat(lines: string[], allowHeading = true): FormatInfo {
  let dataStartLine = lines.length;
  let headerLine = -1;
  let columnCount = 0;
  let delimiter: FormatInfo['delimiter'] = '\t';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || /^\s*(?:#|\/\/|\[)/.test(line)) continue;
    const separator = line.includes('\t') ? '\t' : ',';
    const split = line.indexOf(separator);
    if (split < 0) continue;
    const first = stripQuotes(line.slice(0, split));
    const isHeading = allowHeading && timeHeading.test(first);
    if (!isHeading && !decimal.test(first) && !/^[+-]?(NaN|Infinity)$/i.test(first)
      && !(first === '' && decimal.test(line.split(separator)[1]?.trim()))) continue;
    delimiter = separator;
    columnCount = splitFields(line, delimiter, i + 1).length;
    headerLine = isHeading ? i : -1;
    dataStartLine = isHeading ? i + 1 : i;
    break;
  }
  return {
    delimiter, columnCount, headerLine, hasHeader: headerLine >= 0, dataStartLine,
    metadata: extractMetadata(lines, headerLine < 0 ? dataStartLine : headerLine),
  };
}

function stripQuotes(s: string): string {
  const trimmed = s.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function extractMetadata(lines: string[], dataStartLine: number): Record<string, string> {
  const metadata: Record<string, string> = {};
  for (let i = 0; i < dataStartLine; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    if (!trimmed.startsWith('"')) continue;

    const tabIndex = trimmed.indexOf('\t');
    if (tabIndex === -1) continue;

    const key = stripQuotes(trimmed.slice(0, tabIndex));
    const value = stripQuotes(trimmed.slice(tabIndex + 1));
    if (key) {
      metadata[key] = value;
    }
  }
  return metadata;
}

/**
 * Detect Waters Empower ARW V2 format.
 * V2 differs from V1 in three visible ways: no surrounding `"` on metadata,
 * no TAB anywhere, and data columns separated by spaces.
 *
 * Conditions (all must hold):
 *  1. filename ends with `.arw` (case-insensitive)
 *  2. first 20 lines contain no `"` character
 *  3. first 20 lines contain no `\t` character
 *  4. at least 5 lines among the first 10 end with one of EMPOWER_V2_KEYS
 *  5. first numeric line splits into exactly 2 columns on whitespace
 *     (we cannot reuse `isNumericLine` here — it was designed for V1's
 *     tab/comma split and would treat `"0.1 0.2"` as a single non-numeric token.)
 */
export function isEmpowerV2(lines: string[], filename: string): boolean {
  if (!/\.arw$/i.test(filename)) return false;

  const sample = lines.slice(0, 20);
  for (const line of sample) {
    if (line.includes('"')) return false;
    if (line.includes('\t')) return false;
  }

  const header = lines.slice(0, 10);
  let keySuffixMatches = 0;
  for (const line of header) {
    if (EMPOWER_V2_KEYS.some((k) => line.endsWith(k))) {
      keySuffixMatches++;
    }
  }
  if (keySuffixMatches < 5) return false;

  const NUM_RE = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const cols = trimmed.split(/\s+/);
    if (cols.length === 2 && NUM_RE.test(cols[0]) && NUM_RE.test(cols[1])) {
      return true;
    }
  }
  return false;
}
