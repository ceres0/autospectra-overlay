import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { parseAsc } from '@/parser/parseAsc';
import { parseFileContent, ParseError } from '@/parser/parseFile';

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

  const available = (file: string) => existsSync(join(RAW_DATA_DIR, file));
  const withFirstSample = it.runIf(available(files[0]));

  it('imports the first channel block and applies sampling and axis multipliers', () => {
    const content = [
      'Version:\t3', 'Maxchannels:\t2', 'Sample ID:\tDemo', 'X Axis Title:\tSeconds',
      'Y Axis Title:\tAU\tPSI', 'Sampling Rate:\t2 Hz\t1 Hz',
      'X Axis Multiplier:\t0.5', 'Y Axis Multiplier:\t0.01\t1',
      '100', '200', '100', '900', '901', '902',
    ].join('\r\n');
    const { curves } = parseFileContent('sample.asc', content);
    expect(curves).toHaveLength(1);
    expect(curves[0]).toMatchObject({
      name: 'Demo - AU',
      data: [[0, 1], [0.25, 2], [0.5, 1]],
      metadata: { maxChannels: '2', xAxisTitle: 'Seconds', yAxisTitle: 'AU', sampleId: 'Demo' },
    });
  });

  it('rejects incomplete ASC signals and invalid sampling parameters', () => {
    const header = 'Version:\t3\nMaxchannels:\t1\n';
    expect(parseAsc('x.asc', header + 'Sample ID:\t\nY Axis Multiplier:\t0.5\n4').curves[0].data).toEqual([[0, 2]]);
    expect(() => parseAsc('x.asc', header)).toThrow('采样数据');
    expect(() => parseAsc('x.asc', header + 'Sampling Rate:\t0 Hz\n1\n2')).toThrow('Sampling Rate');
    expect(() => parseAsc('x.asc', header + 'X Axis Multiplier:\t-1\n1\n2')).toThrow('X Axis Multiplier');
    expect(() => parseAsc('x.asc', header + '1\n\n2bad')).toThrow('第 5 行');
    expect(() => parseAsc('x.asc', 'Version:\t3\nMaxchannels:\t-1\n1\n2')).toThrow('Maxchannels');
  });

  it.runIf(files.every(available))('parses all three real ASC files without error', () => {
    for (const file of files) {
      const content = readAscFile(file);
      const result = parseAsc(file, content);
      expect(result.curves).toHaveLength(1);
      expect(result.curves[0].data.length).toBeGreaterThan(0);
    }
  });

  withFirstSample('extracts AU channel only (1 channel out of 4)', () => {
    const content = readAscFile(files[0]);
    const result = parseAsc(files[0], content);

    expect(result.curves).toHaveLength(1);
    expect(result.curves[0].data.length).toBe(4201);
  });

  withFirstSample('extracts header metadata correctly', () => {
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

  withFirstSample('generates X axis from (index / samplingRate) * X_Axis_Multiplier', () => {
    const content = readAscFile(files[0]);
    const result = parseAsc(files[0], content);

    const data = result.curves[0].data;
    expect(data[0][0]).toBe(0);
    expect(data[1][0]).toBeCloseTo(0.008333, 5);
    expect(data[data.length - 1][0]).toBeCloseTo(4200 / 2 * 0.016667, 2);
  });

  withFirstSample('AU channel data is continuous with no cross-channel jumps', () => {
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

  withFirstSample('applies Y axis multiplier to raw values', () => {
    const content = readAscFile(files[0]);
    const result = parseAsc(files[0], content);

    const data = result.curves[0].data;
    // First raw value is 48, multiplied by 1e-006 = 0.000048
    expect(data[0][1]).toBeCloseTo(0.000048, 8);
    // Second raw value is 81 (consecutive in block layout, not 382 from interleaved)
    expect(data[1][1]).toBeCloseTo(0.000081, 8);
  });

  withFirstSample('names curve as {Sample ID} - AU', () => {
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
