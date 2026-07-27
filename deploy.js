import express from 'express';
import initSqlJs from 'sql.js';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { createHash } from 'crypto';
import { readFileSync, writeFileSync, existsSync } from 'fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 3000;
const DB_PATH = join(__dirname, 'analytics.db');

let db;

function saveDb() {
  writeFileSync(DB_PATH, db.export());
}

async function initDb() {
  const SQL = await initSqlJs();
  if (existsSync(DB_PATH)) {
    db = new SQL.Database(readFileSync(DB_PATH));
  } else {
    db = new SQL.Database();
  }
  db.run(`
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      timestamp TEXT DEFAULT (datetime('now', 'localtime')),
      session_id TEXT NOT NULL,
      event_name TEXT NOT NULL,
      event_data TEXT NOT NULL DEFAULT '{}'
    )
  `);
  db.run('CREATE INDEX IF NOT EXISTS idx_events_session ON events(session_id)');
  db.run('CREATE INDEX IF NOT EXISTS idx_events_name ON events(event_name)');
  db.run('CREATE INDEX IF NOT EXISTS idx_events_timestamp ON events(timestamp)');
  saveDb();
}

function sessionId(req) {
  const raw = (req.ip || req.socket.remoteAddress || '') + (req.headers['user-agent'] || '');
  return createHash('sha256').update(raw).digest('hex').slice(0, 16);
}

function queryOne(sql, params) {
  const stmt = db.prepare(sql);
  if (params) stmt.bind(params);
  if (stmt.step()) {
    const row = stmt.getAsObject();
    stmt.free();
    return row;
  }
  stmt.free();
  return null;
}

function queryAll(sql, params) {
  const stmt = db.prepare(sql);
  if (params) stmt.bind(params);
  const rows = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject());
  }
  stmt.free();
  return rows;
}

app.use(express.json({ limit: '16kb' }));

app.post('/t/api/send', (req, res) => {
  try {
    const { type, payload } = req.body;
    if (type === 'event' && payload && payload.name) {
      const sid = sessionId(req);
      db.run(
        'INSERT INTO events (session_id, event_name, event_data) VALUES (?, ?, ?)',
        [sid, payload.name, JSON.stringify(payload.data || {})]
      );
      saveDb();
    }
  } catch {
    // silently ignore malformed events
  }
  res.status(200).send('ok');
});

app.get('/t/', (req, res) => {
  const today = queryOne(`
    SELECT COUNT(DISTINCT session_id) as dau FROM events
    WHERE timestamp >= datetime('now', 'localtime', 'start of day')
  `);

  const eventCounts = queryAll(`
    SELECT event_name, COUNT(*) as count FROM events
    WHERE timestamp >= datetime('now', 'localtime', 'start of day')
    GROUP BY event_name ORDER BY count DESC
  `);

  const recent = queryAll(`
    SELECT timestamp, event_name, event_data FROM events
    ORDER BY id DESC LIMIT 30
  `);

  const errors = queryAll(`
    SELECT timestamp, event_data FROM events
    WHERE event_name = 'error' AND timestamp >= datetime('now', 'localtime', '-7 days')
    ORDER BY id DESC LIMIT 20
  `);

  const total = queryOne(`SELECT COUNT(*) as total FROM events`);
  const totalDau = queryOne(`SELECT COUNT(DISTINCT session_id) as total FROM events`);

  res.send(`<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>AutoSpectra 使用统计</title>
<style>
  * { margin:0; padding:0; box-sizing:border-box; }
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #f5f5f5; color: #333; padding: 24px; }
  h1 { font-size: 20px; margin-bottom: 16px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; margin-bottom: 24px; }
  .card { background: #fff; border-radius: 8px; padding: 16px; box-shadow: 0 1px 3px rgba(0,0,0,0.08); }
  .card .label { font-size: 12px; color: #888; margin-bottom: 4px; }
  .card .value { font-size: 28px; font-weight: 700; }
  .card .value.small { font-size: 18px; }
  table { width: 100%; border-collapse: collapse; background: #fff; border-radius: 8px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.08); }
  th, td { padding: 8px 12px; text-align: left; font-size: 13px; border-bottom: 1px solid #eee; }
  th { background: #fafafa; font-weight: 600; color: #666; }
  .section { margin-bottom: 24px; }
  .section h2 { font-size: 16px; margin-bottom: 8px; color: #555; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 4px; font-size: 11px; font-weight: 600; }
  .badge.error { background: #fee; color: #c33; }
  .badge.ok { background: #efe; color: #3a3; }
  .badge.info { background: #eef; color: #36a; }
  .empty { color: #aaa; font-size: 13px; padding: 16px; text-align: center; }
  pre { font-size: 12px; color: #666; margin: 0; white-space: pre-wrap; }
  .refresh { font-size: 12px; color: #aaa; margin-bottom: 16px; }
  .refresh a { color: #36a; }
</style>
</head>
<body>
<h1>AutoSpectra 使用统计</h1>
<p class="refresh">数据实时更新 · <a href="/t/">刷新</a></p>

<div class="grid">
  <div class="card">
    <div class="label">今日 DAU</div>
    <div class="value">${today?.dau ?? 0}</div>
  </div>
  <div class="card">
    <div class="label">总访问用户</div>
    <div class="value">${totalDau?.total ?? 0}</div>
  </div>
  <div class="card">
    <div class="label">总事件数</div>
    <div class="value small">${total?.total ?? 0}</div>
  </div>
</div>

<div class="section">
  <h2>今日事件分布</h2>
  ${eventCounts.length === 0 ? '<div class="empty">暂无数据</div>' : `
  <table>
    <tr><th>事件</th><th>次数</th></tr>
    ${eventCounts.map(e => `<tr><td><span class="badge ${e.event_name === 'error' ? 'error' : 'info'}">${e.event_name}</span></td><td>${e.count}</td></tr>`).join('')}
  </table>`}
</div>

<div class="section">
  <h2>最近事件</h2>
  ${recent.length === 0 ? '<div class="empty">暂无数据</div>' : `
  <table>
    <tr><th>时间</th><th>事件</th><th>数据</th></tr>
    ${recent.map(e => `<tr><td>${e.timestamp}</td><td><span class="badge ${e.event_name === 'error' ? 'error' : 'ok'}">${e.event_name}</span></td><td><pre>${JSON.stringify(JSON.parse(e.event_data), null, 0).replace(/[{}"}]/g, '').replace(/,/g, ', ')}</pre></td></tr>`).join('')}
  </table>`}
</div>

<div class="section">
  <h2>错误记录 (近7天)</h2>
  ${errors.length === 0 ? '<div class="empty">暂无错误</div>' : `
  <table>
    <tr><th>时间</th><th>错误类型</th></tr>
    ${errors.map(e => {
      const data = JSON.parse(e.event_data);
      return `<tr><td>${e.timestamp}</td><td><span class="badge error">${data.errorType || 'unknown'}</span></td></tr>`;
    }).join('')}
  </table>`}
</div>
</body>
</html>`);
});

app.use(express.static(join(__dirname, 'dist')));

app.get('*', (req, res) => {
  res.sendFile(join(__dirname, 'dist', 'index.html'));
});

initDb().then(() => {
  app.listen(PORT, () => {
    console.log(`\n  AutoSpectra 服务已启动\n`);
    console.log(`  应用:  http://localhost:${PORT}`);
    console.log(`  统计:  http://localhost:${PORT}/t/`);
    console.log(`  埋点:  http://localhost:${PORT}/t/api/send\n`);
  });
});