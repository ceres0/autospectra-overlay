import express, { type ErrorRequestHandler } from 'express';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { isAnalysisPlan } from '../src/types/analysis.ts';
import { openMethods } from './methods.ts';
import { planTask, PlannerError, type Providers } from './planner.ts';
import { localProvider } from './ollama.ts';
import { object, type ModelProvider } from './provider.ts';
import type { PlanRequest } from '../src/types/planning.ts';

const base = '/autospectra-overlay/';

function planRequest(body: unknown): PlanRequest {
  if (object(body) && typeof body.instruction === 'string') {
    const { mode, instruction, approval } = body;
    if ((mode === 'rules' || mode === 'ollama' || mode === 'auto') && Object.keys(body).length === 2) return { mode, instruction };
    if (mode === 'cloud') {
      if (!object(approval)) throw new PlannerError(403, '请先确认云端预览。');
      const { host, model, intent } = approval;
      if (Object.keys(body).length === 3 && Object.keys(approval).length === (model === undefined ? 2 : 3)
        && typeof host === 'string' && typeof intent === 'string'
        && (model === undefined || typeof model === 'string')) {
        return { mode, instruction, approval: { host, model, intent } };
      }
    }
  }
  throw new PlannerError(400, '请检查指令、解析模式和授权字段。');
}

function singleFlight(provider: ModelProvider): ModelProvider {
  let active = false;
  return {
    mode: provider.mode,
    async propose(...args) {
      if (active) throw new PlannerError(429, '该模型正在处理另一条指令，请稍后重试。');
      active = true;
      try {
        return await provider.propose(...args);
      } finally {
        active = false;
      }
    },
  };
}

export function createApp(db: DatabaseSync, dist: string, model?: string, cloud?: Providers['cloud']) {
  const app = express();
  const methods = openMethods(db);
  const providers = {
    local: singleFlight(localProvider(model)),
    cloud: cloud && { ...cloud, provider: singleFlight(cloud.provider) },
  };
  const hostAttribute = cloud
    ? ' data-cloud-host="' + cloud.host + '" data-cloud-model="' + encodeURIComponent(cloud.model) + '"'
    : '';
  const html = readFileSync(join(dist, 'index.html'), 'utf8').replace('</head>',
    '<meta name="autospectra-assistant" content="' + (model ? 'ollama' : 'rules') + '"' + hostAttribute + '></head>');

  app.disable('x-powered-by');
  app.use((req, res, next) => {
    const host = '127.0.0.1:' + req.socket.localPort;
    const origin = req.headers.origin;
    if (req.headers.host !== host || (origin !== undefined && origin !== 'http://' + host)
      || (!origin && !['GET', 'HEAD'].includes(req.method))) {
      res.status(403).json({ error: '只允许本机同源请求。' });
      return;
    }
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'",
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Cache-Control': 'no-store',
    });
    next();
  });

  app.get('/', (_req, res) => res.redirect(base));
  app.get([base, base + 'index.html'], (_req, res) => res.type('html').send(html));
  app.use(base + 'assets', express.static(join(dist, 'assets'), { index: false, redirect: false }));

  const api = express.Router();
  app.use('/api/v1', api);
  api.use((req, res, next) => {
    if (req.method === 'POST' && !req.is('application/json')) {
      res.status(415).json({ error: '请求必须使用 JSON。' });
      return;
    }
    next();
  }, express.json({ limit: '4kb', inflate: false }));

  api.post('/plan', async (req, res, next) => {
    const controller = new AbortController();
    const abort = () => controller.abort();
    res.once('close', abort);
    try {
      const request = planRequest(req.body);
      const { plan, receipt } = await planTask(request, providers, controller.signal);
      if (!controller.signal.aborted) {
        res.set('X-Analysis-Receipt', JSON.stringify(receipt));
        res.json({ mode: request.mode, plan });
      }
    } catch (error) {
      if (!controller.signal.aborted) next(error);
    } finally {
      res.off('close', abort);
    }
  });

  api.get('/methods', (_req, res) => {
    res.json({ methods: methods.list() });
  });
  api.post('/methods', (req, res) => {
    if (!isAnalysisPlan(req.body)) {
      res.status(400).json({ error: '分析参数无效。' });
      return;
    }
    const { created, method } = methods.save(req.body);
    res.status(created ? 201 : 200).json({ method });
  });
  api.delete('/methods/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1 || String(id) !== req.params.id) {
      res.status(400).json({ error: '方法编号无效。' });
    } else if (!methods.remove(id)) {
      res.status(404).json({ error: '方法不存在或已删除。' });
    } else {
      res.status(204).end();
    }
  });

  app.use((_req, res) => res.status(404).json({ error: '未找到资源。' }));
  const errors: ErrorRequestHandler = (error, _req, res, _next) => {
    if (error instanceof PlannerError) res.status(error.status).json({ error: error.message });
    else if (error.status === 413) res.status(413).json({ error: '请求超过 4 KB。' });
    else if (error.status === 415) res.status(415).json({ error: '不支持该编码。' });
    else if (error.status === 400) res.status(400).json({ error: '请求格式错误。' });
    else res.status(500).json({ error: '本机服务异常，请检查配置后重试。' });
  };
  app.use(errors);
  return app;
}
