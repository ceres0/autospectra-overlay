import type { ParsedFile, CurveData, DataPoint } from '@/types';
import { ParseError } from './parseFile';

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
    if (tabIdx === -1) break;
    const key = trimmed.slice(0, tabIdx).replace(/:$/, '').trim();
    const value = trimmed.slice(tabIdx + 1).trim();
    header[key] = value;
  }

  if (header['Version'] === undefined) {
    throw new ParseError('ASC 文件缺少 Version 头部字段', 1);
  }

  const yAxisTitles = header['Y Axis Title']?.split('\t') ?? [];
  const totalDataPoints = header['Total Data Points']?.split('\t').map(Number) ?? [];
  const maxChannels = header['Maxchannels'] ? parseInt(header['Maxchannels'], 10) : yAxisTitles.length || 1;

  const xMultiplier = header['X Axis Multiplier'] ? parseFloat(header['X Axis Multiplier'].split('\t')[0]) : 1;
  const yMultiplier = header['Y Axis Multiplier'] ? parseFloat(header['Y Axis Multiplier'].split('\t')[0]) : 1;
  const samplingRateValue = header['Sampling Rate'] ? parseFloat(header['Sampling Rate'].split('\t')[0]) || 1 : 1;

  return {
    sampleId: header['Sample ID'] ?? '',
    maxChannels,
    samplingRate: header['Sampling Rate'] ?? '',
    samplingRateValue,
    xAxisTitle: yAxisTitles[0] ?? 'Minutes',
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
    if (trimmed.includes('\t')) continue;
    const num = parseFloat(trimmed);
    if (!isNaN(num)) return i;
  }
  return lines.length;
}

export function parseAsc(filename: string, content: string): ParsedFile {
  const normalized = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const allLines = normalized.split('\n');

  const dataStartLine = findDataStartLine(allLines);
  const headerLines = allLines.slice(0, dataStartLine);

  const header = parseAscHeader(headerLines);

  const dataLines = allLines.slice(dataStartLine).filter((l) => l.trim() !== '');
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
    const lineIdx = i;
    const rawY = parseFloat(dataLines[lineIdx].trim());
    if (isNaN(rawY)) {
      throw new ParseError(
        `ASC 第 ${dataStartLine + lineIdx + 1} 行不是有效数字: '${dataLines[lineIdx].trim()}'`,
        dataStartLine + lineIdx + 1,
      );
    }
    const x = (i / header.samplingRateValue) * header.xAxisMultiplier;
    const y = rawY * header.yAxisMultiplier;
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