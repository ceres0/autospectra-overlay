import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseFileContent, ParseError } from '../parseFile';

describe('named channels and strict text signal import', () => {
  it('retains the channel labels and full point counts in the demo', () => {
    const csv = readFileSync(new URL('../../../test/fixtures/demo.csv', import.meta.url), 'utf8');
    const { curves } = parseFileContent('demo.csv', csv);
    expect(curves.map(c => c.name)).toEqual(['demo_Shifted', 'demo_Reference']);
    expect(curves.map(c => c.data.length)).toEqual([241, 241]);
  });

  it('identifies time columns beyond long mixed metadata and handles quoted channel names', () => {
    const csv = '\uFEFF' + '# Note\t1\t2\r\n'.repeat(8)
      + '"SampleName"\t"Example"\r\n"Retention Time (min)","UV, 1","UV ""2"""\r\n0,1e-03,-1.5\r\n1,2,3\r\n';
    const { curves } = parseFileContent('demo.csv', csv);
    expect(curves.map(c => c.name)).toEqual(['Example_UV, 1', 'Example_UV "2"']);
    expect(curves[0].data).toEqual([[0, 0.001], [1, 2]]);
    expect(curves[1].data).toEqual([[0, -1.5], [1, 3]]);
  });

  it('keeps quoted ARW metadata and names two-column data after the sample', () => {
    const { curves } = parseFileContent('signal.arw', '"Time"\t"2025"\n"SampleName"\t"Run"\n1\t3\n2\t4');
    expect(curves[0]).toMatchObject({ name: 'Run', metadata: { Time: '2025' }, data: [[1, 3], [2, 4]] });
    expect(parseFileContent('x.csv', 'Time,Test\n0,1\n1,2').curves[0].name).toBe('x');
  });

  it('keeps labels unique when headings repeat, without requiring a header', () => {
    const named = parseFileContent('a.txt', '保留时间\tA\tA\t\n1\t2\t3\t4');
    expect(named.curves.map(c => c.name)).toEqual(['a_A', 'a_A (2)', 'a_Channel3']);
    const plain = parseFileContent('b.csv', '# comment\n0,1,2\n1,3,4');
    expect(plain.curves.map(c => c.name)).toEqual(['b_Channel1', 'b_Channel2']);
  });

  it.each(['1', '1,2', '1,2,3,4', '1,2,', '1,,3', '1,1abc,2', '1,NaN,2', '1,1e999,2', ',1,2', '0x2,1,2'])(
    'rejects a corrupt row %j with its original line number', line => {
      const content = '# run\r\nTime,A,B\r\n0,1,2\r\n\r\n' + line + '\r\n2,2,2';
      expect(() => parseFileContent('demo.csv', content)).toThrowError(/第 5 行/);
    },
  );

  it('does not skip invalid first samples, empty files or missing tab cells', () => {
    expect(() => parseFileContent('a.csv', 'Time,Y\n0,x\n1,2')).toThrowError(/第 2 行/);
    expect(() => parseFileContent('a.txt', '1\t3\n2\t')).toThrowError(/第 2 行/);
    expect(() => parseFileContent('a.txt', '1\t3\n\t4')).toThrowError(/第 2 行/);
    for (const input of ['', '# meta\n', 'Time,A,B\n', 'Time,Area\n1,2junk', '0,1\n1,"2']) {
      expect(() => parseFileContent('a.csv', input)).toThrowError(ParseError);
    }
  });
});
