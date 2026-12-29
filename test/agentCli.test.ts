import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

// Never inherit credentials or the optional environment file in CLI tests.
function run(...args: string[]) {
  return spawnSync(process.execPath, ['scripts/evaluateAgent.ts', '--suite', 'all', ...args], {
    encoding: 'utf8', env: {}, timeout: 10_000,
  });
}

function select(...args: string[]) {
  return spawnSync(process.execPath, ['scripts/evaluateSelection.ts', ...args], {
    encoding: 'utf8', env: {}, timeout: 10_000,
  });
}

it('preflights the frozen choice experiment without a model', () => {
  const dry = select('--suite', 'blind', '--preflight');
  expect(dry.status).toBe(0);
  expect(JSON.parse(dry.stdout)).toMatchObject({
    suite: 'blind', fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/), dryRun: true,
    admission: { total: 48 },
  });
});

it.each([
  '--suite /tmp/other', '--suite all', '--mode cloud', '--mode cloud --allow-cloud',
  '--mode rules', '--preflight --allow-cloud',
])('rejects unknown or unauthorized selection options %s', args => {
  expect(select(...args.split(' ')).status).toBe(2);
});

it('preflights the combined suite offline and refuses implicit external evaluation', () => {
  const dry = run('--preflight');
  expect(dry.status).toBe(0);
  expect(JSON.parse(dry.stdout)).toMatchObject({
    dryRun: true, eligible: 91, maxRequests: 182, negativeEligible: 0, singleSkillValid: 87,
  });
  expect(run('--preflight', '--allow-cloud').status).toBe(2);
  expect(run('--mode', 'cloud').status).toBe(2);
  expect(run('--mode', 'cloud', '--allow-cloud').status).toBe(2);
});

it('writes two reports from a single run and never overwrites a previous evaluation', () => {
  const root = mkdtempSync(join(tmpdir(), 'aso-cli-'));
  try {
    const target = join(root, 'run');
    const first = run('--mode', 'rules,rules', '--out-dir', target, '--json');
    expect(first.status).toBe(0);
    const json = readFileSync(join(target, 'results.json'), 'utf8');
    expect(json).toBe(first.stdout);
    const result = JSON.parse(json);
    expect(result.results).toHaveLength(1);
    expect(result.results[0]).toMatchObject({
      mode: 'rules', modelCalls: 0, summary: { total: 133, valid: 91, negative: 42, unsafeAcceptance: 0 },
    });
    expect(result.results[0].observations).toHaveLength(133);
    const report = readFileSync(join(target, 'report.html'), 'utf8');
    expect(report).toContain('audit/40');
    expect(report).toContain('误接收率');
    expect(report).not.toContain('https://');
    expect(run('--out-dir', target).status).toBe(2);
    expect(readFileSync(join(target, 'results.json'), 'utf8')).toBe(json);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
