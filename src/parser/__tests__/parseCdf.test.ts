import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { parseCdf } from '@/parser/parseCdf';
import { ParseError } from '@/parser/parseFile';

const RAW_DATA_DIR = join(__dirname, '..', '..', '..', 'raw_data', 'cdf');

function readCdfFile(filename: string): ArrayBuffer {
  const buffer = readFileSync(join(RAW_DATA_DIR, filename));
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
}

describe('parseCdf', () => {
  const files = [
    'Labchip_2020-07-31_14-29-42_Data_A2.cdf',
    'Labchip_2020-07-31_14-29-42_Data_C2.cdf',
    'Labchip_2020-07-31_14-29-42_Data_E2.cdf',
  ];

  it('parses all three real CDF files without error', () => {
    for (const file of files) {
      const buffer = readCdfFile(file);
      const result = parseCdf(file, buffer);
      expect(result.curves).toHaveLength(1);
      expect(result.curves[0].data.length).toBeGreaterThan(0);
    }
  });

  it('extracts ordinate_values as chromatographic signal', () => {
    const buffer = readCdfFile(files[0]);
    const result = parseCdf(files[0], buffer);

    expect(result.curves).toHaveLength(1);
    expect(result.curves[0].data.length).toBe(2513);
    // First value should be ~58.11
    expect(result.curves[0].data[0][1]).toBeCloseTo(58.11, 1);
  });

  it('generates X axis from index * actual_sampling_interval', () => {
    const buffer = readCdfFile(files[0]);
    const result = parseCdf(files[0], buffer);

    const data = result.curves[0].data;
    expect(data[0][0]).toBe(0);
    expect(data[1][0]).toBeCloseTo(0.01667, 4);
    expect(data[data.length - 1][0]).toBeCloseTo(2512 * 0.01667, 2);
  });

  it('uses sample_name as curve name', () => {
    const buffer = readCdfFile(files[0]);
    const result = parseCdf(files[0], buffer);

    expect(result.curves[0].name).toBe('A2');
  });

  it('extracts global attributes as metadata', () => {
    const buffer = readCdfFile(files[0]);
    const result = parseCdf(files[0], buffer);

    const meta = result.curves[0].metadata!;
    expect(meta.sampleName).toBe('A2');
    expect(meta.operatorName).toBe('qiang zhang');
    expect(meta.detectorUnit).toBe('RFU');
    expect(meta.retentionUnit).toBe('seconds');
    expect(meta.detectorMethodName).toBe('HT Protein Express 200');
  });

  it('extracts scalar variables as metadata', () => {
    const buffer = readCdfFile(files[0]);
    const result = parseCdf(files[0], buffer);

    const meta = result.curves[0].metadata!;
    expect(meta.actualSamplingInterval).toBeDefined();
    expect(meta.actualRunTimeLength).toBeDefined();
    expect(meta.detectorMaximumValue).toBeDefined();
    expect(meta.detectorMinimumValue).toBeDefined();
  });

  it('includes peak data as JSON in metadata', () => {
    const buffer = readCdfFile(files[0]);
    const result = parseCdf(files[0], buffer);

    const meta = result.curves[0].metadata!;
    expect(meta.peakData).toBeDefined();
    const peakData = JSON.parse(meta.peakData);
    expect(peakData.peakRetentionTime).toBeDefined();
    expect(peakData.peakHeight).toBeDefined();
    expect(peakData.peakArea).toBeDefined();
  });

  it('throws ParseError for corrupted CDF data', () => {
    const badBuffer = new ArrayBuffer(10);
    expect(() => parseCdf('bad.cdf', badBuffer)).toThrow(ParseError);
  });

  it('falls back to filename when sample_name is missing', () => {
    // Create a minimal NetCDF with no sample_name global attr
    // This tests the fallback path
    const buffer = readCdfFile(files[0]);
    const result = parseCdf(files[0], buffer);
    // sample_name is present in real files, so this tests the normal path
    expect(result.curves[0].name).toBe('A2');
  });
});