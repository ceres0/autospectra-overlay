import { expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openMethods } from '../server/methods.ts';
import { defaultPlan } from '../src/types/analysis.ts';

it('persists only parameters and deduplicates repeated saves across restarts', () => {
  const folder = mkdtempSync(join(tmpdir(), 'autospectra-test-'));
  const path = join(folder, 'methods.sqlite');
  let db = new DatabaseSync(path);
  try {
    const input = { ...defaultPlan, instruction: 'private text', file: 'example.csv' };
    const saved = openMethods(db).save(input);
    expect(saved.created).toBe(true);
    db.close();
    db = new DatabaseSync(path);
    const methods = openMethods(db);
    expect(methods.list()).toEqual([{ ...saved.method, plan: defaultPlan }]);
    expect(methods.save(defaultPlan)).toEqual({ created: false, method: saved.method });
    expect(methods.remove(saved.method.id)).toBe(true);
    expect(methods.list()).toEqual([]);
  } finally {
    db.close();
    rmSync(folder, { recursive: true });
  }
});
