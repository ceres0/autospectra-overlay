import type { ParsedFile, CurveData, DataPoint } from '@/types';
import { ParseError } from './parseError';
import { decimal, sampleValue } from './delimited';

interface AscHeader {
  sampleId: string;
  maxChannels: number;
  samplingRate: string;
  samplingRateValue: number;
  xAxisTitle: string;
  yAxisTitles: string[];
  xAxisMultiplier: number;
  yAxisMultiplier: number;
  rawYAxisMultiplier: string;
  acquisitionDate: string;
  dataFile: string;
  method: string;
  userName: string;
  version: string;
  totalDataPoints: number[];
}

function parseAscHeader(lines: string[]): AscHeader {
  const header: Record<string, string> = {};

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const tabIdx = trimmed.indexOf('\t');
    if (tabIdx === -1) continue;
    const key = trimmed.slice(0, tabIdx).replace(/:$/, '').trim();
    const value = trimmed.slice(tabIdx + 1).trim();
    header[key] = value;
  }

  if (header['Version'] === undefined) {
    throw new ParseError('ASC 文件缺少 Version 头部字段', 1);
  }

  const yAxisTitles = header['Y Axis Title']?.split('\t') ?? [];
  const totalDataPoints = header['Total Data Points']?.split('\t').map(Number) ?? [];
  const maxChannels = Number(header['Maxchannels']);
  if (!Number.isSafeInteger(maxChannels) || maxChannels < 1) {
    throw new ParseError('ASC 缺少有效的 Maxchannels 通道数', 1);
  }

  function firstChannel(key: string) {
    if (header[key] === undefined) return 1;
    let text = header[key].split('\t')[0].trim();
    if (key === 'Sampling Rate') text = text.replace(/\s*Hz$/i, '');
    const value = Number(text);
    if (!decimal.test(text) || !Number.isFinite(value) || (key !== 'Y Axis Multiplier' && value <= 0)) {
      throw new ParseError('ASC 头部字段 ' + key + ' 无效', 1);
    }
    return value;
  }
  const xMultiplier = firstChannel('X Axis Multiplier');
  const yMultiplier = firstChannel('Y Axis Multiplier');
  const samplingRateValue = firstChannel('Sampling Rate');

  return {
    sampleId: header['Sample ID'] ?? '',
    maxChannels,
    samplingRate: header['Sampling Rate'] ?? '',
    samplingRateValue,
    xAxisTitle: header['X Axis Title']?.split('\t')[0] ?? 'Minutes',
    yAxisTitles,
    xAxisMultiplier: xMultiplier,
    yAxisMultiplier: yMultiplier,
    rawYAxisMultiplier: header['Y Axis Multiplier']?.split('\t')[0] ?? '1',
    acquisitionDate: header['Acquisition Date and Time'] ?? '',
    dataFile: header['Data File'] ?? '',
    method: header['Method'] ?? '',
    userName: header['User Name'] ?? '',
    version: header['Version'],
    totalDataPoints,
  };
}

function findDataStartLine(lines: string[]): number {
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    if (lines[i].includes('\t') && !decimal.test(trimmed)) continue;
    if (/^[+\-.\d]|^(?:NaN|Infinity)$/i.test(trimmed)) return i;
  }
  return lines.length;
}

export function parseAsc(filename: string, content: string): ParsedFile {
  const normalized = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const allLines = normalized.split('\n');

  const dataStartLine = findDataStartLine(allLines);
  const headerLines = allLines.slice(0, dataStartLine);

  const header = parseAscHeader(headerLines);

  const dataLines: number[] = [];
  for (let i = dataStartLine; i < allLines.length; i++) if (allLines[i].trim()) dataLines.push(i);
  if (!dataLines.length) throw new ParseError('ASC 文件不包含采样数据', dataStartLine + 1);
  const totalPoints = header.totalDataPoints[0] || dataLines.length;

  if (dataLines.length % header.maxChannels !== 0) {
    throw new ParseError(
      `ASC 数据行数 ${dataLines.length} 不能被通道数 ${header.maxChannels} 整除`,
      dataStartLine + 1,
    );
  }

  const pointsPerChannel = dataLines.length / header.maxChannels;
  const auData: DataPoint[] = [];

  for (let i = 0; i < pointsPerChannel; i++) {
    const lineIdx = dataLines[i];
    const rawY = sampleValue(allLines[lineIdx].trim(), lineIdx + 1, 1);
    const x = (i / header.samplingRateValue) * header.xAxisMultiplier;
    const y = rawY * header.yAxisMultiplier;
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      throw new ParseError('ASC 第 ' + (lineIdx + 1) + ' 行采样值超出数值范围', lineIdx + 1);
    }
    auData.push([x, y]);
  }

  const channelName = header.yAxisTitles[0] || 'AU';
  const curveName = header.sampleId
    ? `${header.sampleId} - ${channelName}`
    : filename.replace(/\.[^.]+$/, '');

  const metadata: Record<string, string> = {
    fileName: filename,
    sampleId: header.sampleId,
    version: header.version,
    maxChannels: String(header.maxChannels),
    samplingRate: header.samplingRate,
    xAxisTitle: header.xAxisTitle,
    yAxisTitle: channelName,
    xAxisMultiplier: String(header.xAxisMultiplier),
    yAxisMultiplier: header.rawYAxisMultiplier,
    acquisitionDate: header.acquisitionDate,
    dataFile: header.dataFile,
    method: header.method,
    userName: header.userName,
    totalDataPoints: String(totalPoints),
  };

  const curve: CurveData = {
    name: curveName,
    data: auData,
    metadata,
  };

  return {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name: curveName,
    curves: [curve],
  };
}
