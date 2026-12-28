import type { ParsedFile, CurveData, DataPoint } from '@/types';
import { ParseError } from './parseError';
import { NetCDFReader } from 'netcdfjs';

function getGlobalAttr(reader: NetCDFReader, name: string): string {
  const attr = reader.globalAttributes.find((a) => a.name === name);
  return attr ? String(attr.value).trim() : '';
}

function getDataVar(reader: NetCDFReader, name: string): number[] {
  const variable = reader.variables.find((v) => v.name === name);
  if (!variable) {
    throw new ParseError(`CDF 文件缺少变量 ${name}`, 0);
  }
  const data = reader.getDataVariable(name);
  if (!data || data.length === 0) {
    throw new ParseError(`CDF 变量 ${name} 为空`, 0);
  }
  return data.map(item => {
    const number = Array.isArray(item) && item.length === 1 ? item[0] : item;
    if (typeof number !== 'number' || !Number.isFinite(number)) {
      throw new ParseError('CDF 变量 ' + name + ' 包含无效采样值', 0);
    }
    return number;
  });
}

function safeGetDataVar(reader: NetCDFReader, name: string): number[] | null {
  const variable = reader.variables.find((v) => v.name === name);
  if (!variable) return null;
  const data = reader.getDataVariable(name).flat();
  if (!data.length || !data.every(v => typeof v === 'number' && Number.isFinite(v))) return null;
  return data.filter(v => typeof v === 'number');
}

function getPeakName(reader: NetCDFReader): string | null {
  const variable = reader.variables.find((v) => v.name === 'peak_name');
  if (!variable) return null;
  try {
    const data = reader.getDataVariable('peak_name');
    if (Array.isArray(data)) {
      return JSON.stringify(data);
    }
  } catch {
    return null;
  }
  return null;
}

function parseCdfInternal(filename: string, buffer: ArrayBuffer): ParsedFile {
  let reader: NetCDFReader;
  try {
    reader = new NetCDFReader(buffer);
  } catch (e) {
    throw new ParseError('CDF 文件解析失败：' + (e instanceof Error ? e.message : '文件头无效'), 0);
  }

  const sampleName = getGlobalAttr(reader, 'sample_name');
  const curveName = sampleName || filename.replace(/\.[^.]+$/, '');

  const ordinateValues = getDataVar(reader, 'ordinate_values');
  const samplingInterval = getDataVar(reader, 'actual_sampling_interval');
  if (samplingInterval[0] <= 0 || !Number.isFinite((ordinateValues.length - 1) * samplingInterval[0])) {
    throw new ParseError('CDF 变量 actual_sampling_interval 无效', 0);
  }

  const auData: DataPoint[] = ordinateValues.map((y, i) => {
    const x = i * samplingInterval[0];
    return [x, y];
  });

  const metadata: Record<string, string> = {
    fileName: filename,
    sampleName: curveName,
    operatorName: getGlobalAttr(reader, 'operator_name'),
    detectorUnit: getGlobalAttr(reader, 'detector_unit'),
    retentionUnit: getGlobalAttr(reader, 'retention_unit'),
    detectorMethodName: getGlobalAttr(reader, 'detector_method_name'),
    detectorName: getGlobalAttr(reader, 'detector_name'),
    injectionDateTime: getGlobalAttr(reader, 'injection_date_time_stamp'),
    datasetCompleteness: getGlobalAttr(reader, 'dataset_completeness'),
    aiaTemplateRevision: getGlobalAttr(reader, 'aia_template_revision'),
    netcdfRevision: getGlobalAttr(reader, 'netcdf_revision'),
  };

  const samplingIntervalVal = Number(samplingInterval[0].toFixed(6));
  metadata.actualSamplingInterval = String(samplingIntervalVal);

  const runTime = safeGetDataVar(reader, 'actual_run_time_length');
  if (runTime) metadata.actualRunTimeLength = String(Number(runTime[0].toFixed(4)));

  const delayTime = safeGetDataVar(reader, 'actual_delay_time');
  if (delayTime) metadata.actualDelayTime = String(Number(delayTime[0].toFixed(4)));

  const detectorMax = safeGetDataVar(reader, 'detector_maximum_value');
  if (detectorMax) metadata.detectorMaximumValue = String(Number(detectorMax[0].toFixed(4)));

  const detectorMin = safeGetDataVar(reader, 'detector_minimum_value');
  if (detectorMin) metadata.detectorMinimumValue = String(Number(detectorMin[0].toFixed(4)));

  const peakRt = safeGetDataVar(reader, 'peak_retention_time');
  const peakHeight = safeGetDataVar(reader, 'peak_height');
  const peakArea = safeGetDataVar(reader, 'peak_area');
  const peakName = getPeakName(reader);

  if (peakRt || peakHeight || peakArea || peakName) {
    metadata.peakData = JSON.stringify({
      peakRetentionTime: peakRt,
      peakHeight,
      peakArea,
      peakName,
    });
  }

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

export function parseCdf(filename: string, buffer: ArrayBuffer): ParsedFile {
  try {
    return parseCdfInternal(filename, buffer);
  } catch (e) {
    if (e instanceof ParseError) throw e;
    throw new ParseError('CDF 文件解析失败：' + (e instanceof Error ? e.message : '文件结构无效'), 0);
  }
}
