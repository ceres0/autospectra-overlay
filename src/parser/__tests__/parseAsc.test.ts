import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { parseAsc } from '@/parser/parseAsc';
import { ParseError } from '@/parser/parseFile';

const RAW_DATA_DIR = join(__dirname, '..', '..', '..', 'raw_data', 'asc');

function readAscFile(filename: string): string {
  return readFileSync(join(RAW_DATA_DIR, filename), 'utf-8');
}

describe('parseAsc', () => {
  const files = [
    'A20190502  NR 4-23-2020 8-03-27 PM.asc',
    'A20190502  R 4-24-2020 5-17-30 AM.asc',
    'A20190502 1#  NR 4-23-2020 8-58-50 PM.asc',
  ];

  it('parses all three real ASC files without error', () => {
    for (const file of files) {
      const content = readAscFile(file);
      const result = parseAsc(file, content);
      expect(result.curves).toHaveLength(1);
      expect(result.curves[0].data.length).toBeGreaterThan(0);
    }
  });

  it('extracts AU channel only (1 channel out of 4)', () => {
    const content = readAscFile(files[0]);
    const result = parseAsc(files[0], content);

    expect(result.curves).toHaveLength(1);
    expect(result.curves[0].data.length).toBe(4201);
  });

  it('extracts header metadata correctly', () => {
    const content = readAscFile(files[0]);
    const result = parseAsc(files[0], content);

    const meta = result.curves[0].metadata!;
    expect(meta.version).toBe('3');
    expect(meta.maxChannels).toBe('4');
    expect(meta.yAxisTitle).toBe('AU');
    expect(meta.xAxisMultiplier).toBe('0.016667');
    expect(meta.yAxisMultiplier).toBe('1e-006');
    expect(meta.sampleId).toContain('A20190502');
  });

  it('generates X axis from (index / samplingRate) * X_Axis_Multiplier', () => {
    const content = readAscFile(files[0]);
    const result = parseAsc(files[0], content);

    const data = result.curves[0].data;
    expect(data[0][0]).toBe(0);
    expect(data[1][0]).toBeCloseTo(0.008333, 5);
    expect(data[data.length - 1][0]).toBeCloseTo(4200 / 2 * 0.016667, 2);
  });

  it('AU channel data is continuous with no cross-channel jumps', () => {
    const content = readAscFile(files[0]);
    const result = parseAsc(files[0], content);

    const data = result.curves[0].data;
    let maxJump = 0;
    for (let i = 1; i < data.length; i++) {
      const diff = Math.abs(data[i][1] - data[i - 1][1]);
      if (diff > maxJump) maxJump = diff;
    }
    expect(maxJump).toBeLessThan(0.01);
  });

  it('applies Y axis multiplier to raw values', () => {
    const content = readAscFile(files[0]);
    const result = parseAsc(files[0], content);

    const data = result.curves[0].data;
    // First raw value is 48, multiplied by 1e-006 = 0.000048
    expect(data[0][1]).toBeCloseTo(0.000048, 8);
    // Second raw value is 81 (consecutive in block layout, not 382 from interleaved)
    expect(data[1][1]).toBeCloseTo(0.000081, 8);
  });

  it('names curve as {Sample ID} - AU', () => {
    const content = readAscFile(files[0]);
    const result = parseAsc(files[0], content);

    expect(result.curves[0].name).toContain(' - AU');
    expect(result.curves[0].name).toContain('A20190502');
  });

  it('throws ParseError when data lines not divisible by channel count', () => {
    const badContent = 'Version:\t3\nMaxchannels:\t4\n1\n2\n3\n';
    expect(() => parseAsc('bad.asc', badContent)).toThrow(ParseError);
  });

  it('falls back to filename when Sample ID is missing', () => {
    const content = 'Version:\t3\nMaxchannels:\t1\nY Axis Title:\tAU\nX Axis Multiplier:\t1\nY Axis Multiplier:\t1\n1\n2\n';
    const result = parseAsc('mydata.asc', content);

    expect(result.curves[0].name).toBe('mydata');
  });
});