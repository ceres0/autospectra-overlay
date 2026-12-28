import type { DatabaseSync } from 'node:sqlite';
import { isAnalysisPlan, type AnalysisPlan } from '../src/types/analysis.ts';

export function openMethods(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS methods (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parameters TEXT NOT NULL UNIQUE,
    createdAt INTEGER NOT NULL
  ) STRICT`);
  const insert = db.prepare('INSERT INTO methods(parameters, createdAt) VALUES (?, ?) ON CONFLICT(parameters) DO NOTHING');
  const find = db.prepare('SELECT * FROM methods WHERE parameters = ?');
  const list = db.prepare('SELECT * FROM methods ORDER BY id DESC');
  const remove = db.prepare('DELETE FROM methods WHERE id = ?');

  function decode(row: Record<string, unknown> | undefined) {
    if (!row || typeof row.parameters !== 'string' || typeof row.id !== 'number'
      || typeof row.createdAt !== 'number') throw new Error('无效的方法记录');
    const plan: unknown = JSON.parse(row.parameters);
    if (!isAnalysisPlan(plan)) throw new Error('无效的方法参数');
    return { id: row.id, createdAt: row.createdAt, plan };
  }

  return {
    list: () => list.all().map(decode),
    save({ skill, align, scope, minProminencePct, minDistance }: AnalysisPlan) {
      // Canonical order makes repeated saves idempotent. Never persist request bodies.
      const parameters = JSON.stringify({ skill, align, scope, minProminencePct, minDistance });
      const created = insert.run(parameters, Date.now()).changes === 1;
      return { created, method: decode(find.get(parameters)) };
    },
    remove: (id: number) => remove.run(id).changes === 1,
  };
}
