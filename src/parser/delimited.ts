import { ParseError } from './parseError';

export const decimal = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

/** Single physical line. Quoted labels can contain separators or doubled quotes.
 * Keep empty fields so missing measurements cannot shift the following channels. */
export function splitFields(line: string, delimiter: string, lineNo: number): string[] {
  if (!line.includes('"')) return line.split(delimiter).map(value => value.trim());
  const fields: string[] = [];
  let field = '';
  let quoted = false;
  let closed = false;
  const invalid = () => new ParseError('第 ' + lineNo + ' 行引号不匹配', lineNo);
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (line[i + 1] === '"') { field += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (ch === delimiter) {
      fields.push(field.trim());
      field = '';
      closed = false;
    } else if (ch === '"') {
      if (closed || field.trim()) throw invalid();
      quoted = true;
    } else {
      if (closed && ch.trim()) throw invalid();
      field += ch;
    }
  }
  if (quoted) throw invalid();
  fields.push(field.trim());
  return fields;
}

export function sampleValue(text: string, line: number, column: number): number {
  const value = Number(text);
  if (!decimal.test(text) || !Number.isFinite(value)) {
    throw new ParseError('第 ' + line + ' 行第 ' + column + ' 列解析失败：' +
      (text ? '“' + text.slice(0, 48) + '”不是有效数字' : '缺少数值'), line);
  }
  return value;
}
