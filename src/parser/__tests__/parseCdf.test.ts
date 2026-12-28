import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { parseCdf } from '@/parser/parseCdf';
import { parseFileContent, ParseError } from '@/parser/parseFile';

const RAW_DATA_DIR = join(__dirname, '..', '..', '..', 'raw_data', 'cdf');

function readCdfFile(filename: string): ArrayBuffer {
  const buffer = readFileSync(join(RAW_DATA_DIR, filename));
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
}

// Minimal NetCDF classic file without sample_name. Exercise netcdfjs itself on a
// clean clone, including big-endian float decoding and the filename fallback.
function syntheticCdf(interval = 0.25, intensity = 5): ArrayBuffer {
  const bytes = Buffer.alloc(256);
  let cursor = bytes.write('CDF\x01');
  function words(...values: number[]) {
    for (const value of values) cursor = bytes.writeUInt32BE(value, cursor);
  }
  function name(value: string) {
    words(value.length);
    bytes.write(value, cursor);
    cursor += Math.ceil(value.length / 4) * 4;
  }

  words(0, 10, 1); // No records, one dimension
  name('points');
  words(3, 0, 0, 11, 2); // Dimension size, no attributes, two variables
  name('ordinate_values');
  words(1, 0, 0, 0, 5, 12); // dimension 0, no attributes, float[3]
  const signalOffsetField = cursor;
  words(0);
  name('actual_sampling_interval');
  words(0, 0, 0, 5, 4); // scalar, no attributes, float
  const dataStart = cursor + 4; // One final offset field before the payload
  bytes.writeUInt32BE(dataStart, signalOffsetField);
  words(dataStart + 12);
  for (const value of [1, intensity, 1, interval]) cursor = bytes.writeFloatBE(value, cursor);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + cursor);
}

describe('parseCdf', () => {
  const files = [
    'Labchip_2020-07-31_14-29-42_Data_A2.cdf',
    'Labchip_2020-07-31_14-29-42_Data_C2.cdf',
    'Labchip_2020-07-31_14-29-42_Data_E2.cdf',
  ];

  const available = (file: string) => existsSync(join(RAW_DATA_DIR, file));
  const withFirstSample = it.runIf(available(files[0]));

  it('rejects unusable times and non-finite signal values', () => {
    for (const interval of [0, -1, NaN, Infinity]) {
      expect(() => parseCdf('x.cdf', syntheticCdf(interval))).toThrow('actual_sampling_interval');
    }
    expect(() => parseCdf('x.cdf', syntheticCdf(1, NaN))).toThrow('ordinate_values');
  });

  it('imports a sampled signal and falls back to the filename without sample_name', () => {
    const { curves } = parseFileContent('demo.cdf', syntheticCdf());
    expect(curves).toHaveLength(1);
    expect(curves[0]).toMatchObject({
      name: 'demo',
      data: [[0, 1], [0.25, 5], [0.5, 1]],
      metadata: { actualSamplingInterval: '0.25', fileName: 'demo.cdf' },
    });
  });

  it.runIf(files.every(available))('parses all three real CDF files without error', () => {
    for (const file of files) {
      const buffer = readCdfFile(file);
      const result = parseCdf(file, buffer);
      expect(result.curves).toHaveLength(1);
      expect(result.curves[0].data.length).toBeGreaterThan(0);
    }
  });

  withFirstSample('extracts ordinate_values as chromatographic signal', () => {
    const buffer = readCdfFile(files[0]);
    const result = parseCdf(files[0], buffer);

    expect(result.curves).toHaveLength(1);
    expect(result.curves[0].data.length).toBe(2513);
    // First value should be ~58.11
    expect(result.curves[0].data[0][1]).toBeCloseTo(58.11, 1);
  });

  withFirstSample('generates X axis from index * actual_sampling_interval', () => {
    const buffer = readCdfFile(files[0]);
    const result = parseCdf(files[0], buffer);

    const data = result.curves[0].data;
    expect(data[0][0]).toBe(0);
    expect(data[1][0]).toBeCloseTo(0.01667, 4);
    expect(data[data.length - 1][0]).toBeCloseTo(2512 * 0.01667, 2);
  });

  withFirstSample('uses sample_name as curve name', () => {
    const buffer = readCdfFile(files[0]);
    const result = parseCdf(files[0], buffer);

    expect(result.curves[0].name).toBe('A2');
  });

  withFirstSample('extracts global attributes as metadata', () => {
    const buffer = readCdfFile(files[0]);
    const result = parseCdf(files[0], buffer);

    const meta = result.curves[0].metadata!;
    expect(meta.sampleName).toBe('A2');
    expect(meta.operatorName).toBe('qiang zhang');
    expect(meta.detectorUnit).toBe('RFU');
    expect(meta.retentionUnit).toBe('seconds');
    expect(meta.detectorMethodName).toBe('HT Protein Express 200');
  });

  withFirstSample('extracts scalar variables as metadata', () => {
    const buffer = readCdfFile(files[0]);
    const result = parseCdf(files[0], buffer);

    const meta = result.curves[0].metadata!;
    expect(meta.actualSamplingInterval).toBeDefined();
    expect(meta.actualRunTimeLength).toBeDefined();
    expect(meta.detectorMaximumValue).toBeDefined();
    expect(meta.detectorMinimumValue).toBeDefined();
  });

  withFirstSample('includes peak data as JSON in metadata', () => {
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

  withFirstSample('prioritizes sample_name over the filename', () => {
    const buffer = readCdfFile(files[0]);
    const result = parseCdf(files[0], buffer);
    expect(result.curves[0].name).toBe('A2');
  });
});
