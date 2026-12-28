import type { ParsedFile, CurveData } from '@/types';
import { detectFormat, isEmpowerV2, EMPOWER_V2_KEYS } from './detectFormat';
import { parseAsc } from './parseAsc';
import { parseCdf } from './parseCdf';
import { ParseError } from './parseError';
import { sampleValue, splitFields } from './delimited';

export { ParseError };

/**
 * Parse file content into a ParsedFile structure.
 * Supports: .arw (Empower V1/V2), .txt, .csv, .asc (Beckman 32 Karat), .cdf (AIA/ANDI NetCDF).
 */
export function parseFileContent(filename: string, content: string | ArrayBuffer): ParsedFile {
  const ext = filename.toLowerCase().split('.').pop() ?? '';

  if (ext === 'cdf') {
    if (typeof content === 'string') throw new ParseError('CDF 文件需要二进制数据', 0);
    return parseCdf(filename, content);
  }
  if (typeof content !== 'string') throw new ParseError('需要文本格式的采样数据', 0);
  if (ext === 'asc') return parseAsc(filename, content);

  const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const allLines = normalized.split('\n');

  // ARW V2 dispatch: the new Empower export structure uses a different
  // serialization (no quotes, no tabs, value-on-next-line metadata).
  // Route it to a dedicated parser that transforms V2 to V1 form and then
  // delegates to the V1 pipeline. We pass the RAW content (not the
  // already-normalized `allLines`) because the transform re-normalizes.
  if (isEmpowerV2(allLines, filename)) {
    return parseEmpowerV2(filename, content);
  }

  const format = detectFormat(allLines, ext !== 'arw');

  // Merge file-level metadata: parsed ARW metadata + original filename
  const metadata: Record<string, string> = { ...format.metadata, fileName: filename };

  // SampleName drives CurveData.name; fall back to stem of filename
  const sampleName = metadata.SampleName ?? filename.replace(/\.[^.]+$/, '');

  const { delimiter, columnCount, headerLine, dataStartLine } = format;
  if (columnCount < 2) throw new ParseError('未找到采样数据，至少需要时间和响应值两列', 0);
  const labels = headerLine >= 0 ? splitFields(allLines[headerLine], delimiter, headerLine + 1) : [];
  const used = new Set<string>();
  const curves: CurveData[] = Array.from({ length: columnCount - 1 }, (_, index) => {
    const label = labels[index + 1] || 'Channel' + (index + 1);
    const base = columnCount === 2 ? sampleName : sampleName + '_' + label;
    let name = base;
    for (let n = 2; used.has(name); n++) name = base + ' (' + n + ')';
    used.add(name);
    return { name, data: [], metadata };
  });

  for (let i = dataStartLine; i < allLines.length; i++) {
    if (!allLines[i].trim()) continue;
    const fields = splitFields(allLines[i], delimiter, i + 1);
    if (fields.length !== columnCount) {
      throw new ParseError('第 ' + (i + 1) + ' 行列数不符，应为 ' + columnCount + ' 列，实际为 ' + fields.length + ' 列', i + 1);
    }
    const time = sampleValue(fields[0], i + 1, 1);
    for (let c = 1; c < columnCount; c++) {
      curves[c - 1].data.push([time, sampleValue(fields[c], i + 1, c + 1)]);
    }
  }
  if (!curves[0].data.length) throw new ParseError('文件不包含采样数据', dataStartLine + 1);
  return { id: filename + '_' + Date.now(), name: sampleName, metadata, curves };
}

/**
 * Transform Waters Empower ARW V2 content into V1-equivalent content.
 *
 * V2 serializes metadata by writing each key on its own line, with the
 * previous key's value appearing at the START of that line:
 *
 *   Key1
 *   Value1 Key2
 *   Value2 Key3
 *   ...
 *   Value6 Key7
 *   Value7 x1       <-- 衔接行：Comments value + 第一个 x
 *   y1 x2           <-- 数据第一行：y + 下一个 x
 *   y2 x3           <-- 数据第二行
 *   ...
 *
 * V1 uses `"key"\t"value"` per line with TAB-separated data in (x, y) format.
 *
 * This function returns content that is byte-for-byte compatible with the
 * existing V1 parsing pipeline (`detectFormat` + `parseFileContent`).
 */
export function transformEmpowerV2ToV1(content: string): {
  content: string;
  warnings: Array<{ line: number; content: string }>;
} {
  const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n').filter(l => l.trim().length > 0);
  const knownKeys: readonly string[] = EMPOWER_V2_KEYS;

  // V2 格式解析：
  // Line 0: Key1 (只有 key)
  // Line 1: Value1 Key2
  // Line 2: Value2 Key3
  // ...
  // Line 6: Value6 Key7
  // Line 7: Value7 x1 (衔接行)
  // Line 8: y1 x2 (数据第一行)
  // Line 9: y2 x3 (数据第二行)
  // ...

  const metadata: Record<string, string> = {};
  const NUM_RE = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

  // 找到衔接行（索引为 knownKeys.length 的行，即第 7 行）
  const transitionLineIdx = knownKeys.length;

  if (transitionLineIdx >= lines.length) {
    throw new Error('V2 格式数据不足，无法找到衔接行');
  }

  // 验证衔接行的最后一个 token 是数字
  const transitionLine = lines[transitionLineIdx].trim();
  const transitionTokens = transitionLine.split(/\s+/);
  if (transitionTokens.length < 2 || !NUM_RE.test(transitionTokens[transitionTokens.length - 1])) {
    throw new Error(`衔接行格式错误: "${transitionLine}"`);
  }

  // 解析 meta 层（Line 0 到 Line 6）
  // Line 0: Key1
  // Line 1: Value1 Key2
  // Line 2: Value2 Key3
  // ...
  // Line 6: Value6 Key7
  for (let i = 0; i < transitionLineIdx; i++) {
    const line = lines[i].trim();
    if (i === 0) {
      // Line 0: 只有 key，没有 value
      // 不做任何操作，key 已经在 knownKeys[0] 中
    } else {
      // Line i: Value_{i-1} Key_i
      // 需要找到 knownKeys[i] 在行末尾的位置
      const expectedKey = knownKeys[i];
      if (!line.endsWith(expectedKey)) {
        throw new Error(`Line ${i} 格式错误，期望以 "${expectedKey}" 结尾，实际: "${line}"`);
      }
      const valuePart = line.slice(0, line.length - expectedKey.length).trim();

      // valuePart 是 knownKeys[i-1] 的 value
      metadata[knownKeys[i - 1]] = valuePart;
    }
  }

  // 解析衔接行（Line 7）：Value7 x1
  const commentsValue = transitionTokens.slice(0, -1).join(' ');
  const x1 = sampleValue(transitionTokens[transitionTokens.length - 1], transitionLineIdx + 1, transitionTokens.length);

  metadata[knownKeys[knownKeys.length - 1]] = commentsValue;

  // 解析数据层（Line 8+）：y x 格式
  const dataPoints: [number, number][] = [];
  let currentX = x1;
  const warnings: Array<{ line: number; content: string }> = [];

  for (let i = transitionLineIdx + 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    const tokens = line.split(/\s+/);
    if (tokens.length !== 2) {
      const warning = { line: i + 1, content: lines[i] };
      warnings.push(warning);
      console.warn(`[ARW V2] 第 ${i + 1} 行不是两列数据，已跳过: "${lines[i]}"`);
      continue;
    }

    const y = sampleValue(tokens[0], i + 1, 1);
    const nextX = sampleValue(tokens[1], i + 1, 2);

    // 数据点：(currentX, y)
    dataPoints.push([currentX, y]);

    // 更新 currentX 为下一个 x
    currentX = nextX;
  }

  // 生成 V1 格式
  const mdLines = Object.entries(metadata)
    .map(([k, v]) => `"${k}"\t"${v}"`)
    .join('\n');

  const dataLines = dataPoints
    .map(([x, y]) => `${x}\t${y}`)
    .join('\n');

  return { content: mdLines + '\n' + dataLines + '\n', warnings };
}

/**
 * Parse ARW V2 content by transforming it to V1 form and then delegating
 * to the regular V1 pipeline.
 */
export function parseEmpowerV2(filename: string, content: string): ParsedFile {
  const { content: v1Content, warnings } = transformEmpowerV2ToV1(content);
  const result = parseFileContent(filename, v1Content);
  if (warnings.length > 0) {
    result.__v2ParseWarnings = warnings;
  }
  return result;
}
