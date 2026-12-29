import { z } from 'zod';
import type { components } from '@/types/service.generated';
import { isAnalysisPlan, planSteps } from '@/types/analysis';
import type { AnalysisInput, AnalysisResult, CurveResult, ToolRun } from '@/engine/analysis';
import type { IntegratedPeak, Peak } from '@/engine/peaks';
import { hasAgentService } from './assistant';

type Api = components['schemas'];
export type TaskView = Api['TaskView'];
export type TaskInfo = Api['TaskInfo'];
export type TaskEvent = Api['Event'];
export type Proposal = Api['Proposal'];
export type TaskTool = Api['ToolRun']['tool'];
export type Snapshot = Api['Snapshot'];
export type TaskPolicy = Api['CreateTask']['policy'];
export type TaskCadence = Api['CreateTask']['cadence'];
export type TaskChoice = Api['Judgement'];
export type RecoveryOptions = Api['Recovery'];
export type RevisionGrant = Api['RevisionGrant'];
export type MeasurementCheck = Api['MeasurementCheck'];
const id = z.string().regex(/^[a-zA-Z0-9_-]{12,64}$/);
const count = z.number().int().nonnegative();
const plan = z.custom<Api['Plan']>(isAnalysisPlan);
const tool = z.enum(['read','align','align_correlation','detect','integrate','summarize','diagnose_shift']);
const strategy = z.enum(['maximum','correlation']);
const finding = z.object({
  code: z.enum(['invalid_curve','invalid_reference','low_alignment','empty_signal','weak_peaks',
    'short_viewport','truncated','insufficient_samples','numeric_error','ambiguous_shift']),
  index: count, value: z.number().nullish(),
});
const policy = z.enum(['deterministic', 'ollama', 'cloud']);
const cadence = z.enum(['branch', 'step', 'hybrid']);
const revision = z.enum(['expand_scope', 'lower_threshold', 'use_correlation']);
const recovery = z.object({
  brief: z.string().max(192), maxChanges: count.max(3), lockScope: z.boolean(),
  lockThreshold: z.boolean(), lockAlignment: z.boolean(),
}).strict() satisfies z.ZodType<RecoveryOptions>;
const grant = z.object({
  confirmed: z.literal(true), resolveAll: z.literal(true), expandToFull: z.boolean(),
  minProminencePct: z.number().min(0).lt(100).nullish(), maxShiftDelta: z.number().positive().nullish(),
}).strict() satisfies z.ZodType<RevisionGrant>;
const automatic = z.object({
  cycle: count.min(1).max(3), kind: revision, source: z.enum(['fixed','rules','model']),
  affected: z.array(count).max(128), before: plan, after: plan, strategy,
  offsetDeltas: z.record(z.string().regex(/^\d+$/), z.number()), reason: z.string().max(512),
}).strict() satisfies z.ZodType<Api['AppliedRevision']>;
const routeRecord = z.object({
  available: z.array(revision).max(3), cycle: count.max(3),
  reason: z.string().max(120), source: z.enum(['fixed','rules','model','unresolved','guard']),
  selected: z.union([revision, z.literal('review')]).nullish(),
}).strict() satisfies z.ZodType<Api['RouteRecord']>;
const feedback = z.object({
  goal: z.enum(['inspect','detect','integrate','report']), scope: z.enum(['full','viewport']),
  alignment: z.enum(['maximum','correlation','unavailable','off']), last: tool, completed: z.array(tool).max(7),
  viability: z.enum(['all','partial','none']), peaks: z.enum(['unknown','empty','present']),
  findings: z.array(finding.shape.code).max(10), alternative: z.boolean(),
  fault: z.enum(['none','transient','permanent']), mayRetry: z.boolean(), mayRevise: z.boolean(),
  preference: z.object({ settings: recovery, changed: z.array(revision).max(2), resolveAll: z.boolean().default(false) }).strict().nullish(),
}).strict() satisfies z.ZodType<Api['Feedback']>;
const choice = z.object({
  decisionId: id, action: z.enum(['align','align_correlation','detect','integrate','summarize','diagnose_shift',
    'retry_tool','lower_threshold','expand_scope','use_correlation','finish','review','stop']).nullish(),
  problem: z.enum(['unavailable','invalid','timeout','budget','declined','unmetered']).nullish(),
  durationMs: count, requested: z.boolean(), model: z.string().max(160), accepted: z.boolean(),
  applied: z.string().max(96), feedback, usage: z.object({ input: count, output: count }).nullish(),
  costUsd: z.number().nonnegative().nullish(),
}).strict() satisfies z.ZodType<TaskChoice>;
const turn = z.object({
  id, feedback, preview: z.string().min(1).max(2048), remainingTokens: count, remainingMs: count,
}).strict() satisfies z.ZodType<Api['Ticket']>;
const metrics = z.object({ tool, succeeded: count, skipped: count, failed: count });
export const taskEvent = z.object({
  seq: count, at: count, step: count, message: z.string().max(512), tool: tool.nullish(),
  durationMs: z.number().nonnegative().nullish(),
  kind: z.enum(['queued','running','planned','tool','observed','evaluated','verified','retry','proposed','decision',
    'replanned','consult','selection','waiting','succeeded','review','failed','cancelled','recovery']),
  observation: metrics.extend({ peaks: count, findings: z.array(finding) }).nullish(),
}) satisfies z.ZodType<TaskEvent>;
const peak = z.object({
  left: count, apex: count, right: count, height: z.number().nonnegative(), prominence: z.number().nonnegative(),
  area: z.number().nonnegative().nullish(), areaPct: z.number().min(0).max(100.0000001).nullish(),
});
const row = z.object({
  index: count, pointCount: count, xOffset: z.number(), totalArea: z.number().nonnegative().nullish(),
  alignment: z.enum(['reference','locked','aligned','skipped']).nullish(), peaks: z.array(peak),
  error: z.string().nullish(), failedAt: tool.nullish(),
});
const snapshot = z.object({
  plan, strategy, measurement: z.object({
    rows: z.array(row).min(1).max(128), trace: z.array(metrics),
    summary: z.object({ peakCount: count, failures: count, empty: count }).nullish(),
  }),
  findings: z.array(finding), reusedTools: z.array(tool),
  differences: z.array(z.object({ index: count, peakDelta: z.number().int(), offsetDelta: z.number(), areaDelta: z.number().nullish() })),
});
const proposal = z.object({
  id, kind: z.enum(['lower_threshold','expand_scope','use_correlation']), reason: z.string().max(512),
  plan, strategy, affected: z.array(count), candidateOffsets: z.record(z.string(), z.number()),
});
const checkFinding = z.object({
  index: count.max(127), code: z.enum(['extra','changed','ambiguous','missing','integral','alignment','limits','unavailable']),
  originalCount: count, candidateCount: count, extraProminencePct: z.number().nonnegative().nullish(),
  originalArea: z.number().nonnegative().nullish(), candidateArea: z.number().nonnegative().nullish(),
}).strict() satisfies z.ZodType<Api['CheckFinding']>;
const check = z.object({
  cycle: count.max(3), kind: z.enum(['threshold','final']), outcome: z.enum(['passed','adjusted','deferred','blocked']),
  reason: z.string().max(164), proposedPct: z.number().min(0).max(100).nullish(),
  chosenPct: z.number().min(0).max(100).nullish(), ceilingPct: z.number().min(0).max(100).nullish(),
  protectedRows: count.max(128), checks: count, findings: z.array(checkFinding).max(128).default([]),
}).strict() satisfies z.ZodType<MeasurementCheck>;
const info = z.object({
  policy: policy.default('deterministic'), cadence: cadence.default('branch'),
  recovery: recovery.nullish(), grant: grant.nullish(),
  id, sessionId: id, createdAt: count, updatedAt: count, revision: count, initialPlan: plan, canRecover: z.boolean(),
  status: z.enum(['queued','running','waiting','succeeded','review','failed','cancelled']),
}) satisfies z.ZodType<TaskInfo>;
export const view = info.extend({
  verification: z.array(check).max(4).default([]),
  routing: z.array(routeRecord).max(4).default([]), automatic: z.array(automatic).max(3).default([]),
  choices: z.array(choice).max(16).default([]), turn: turn.nullish(), consulting: z.boolean().default(false),
  steps: count, retries: count, replans: count, snapshots: z.array(snapshot), message: z.string().max(512),
  events: z.array(taskEvent), proposal: proposal.nullish(),
}) satisfies z.ZodType<TaskView>;

export function tasksPath(session: string, key?: string) {
  if (!hasAgentService()) throw new Error('本机闭环服务未启用。');
  return '/api/v2/sessions/' + id.parse(session) + '/tasks' + (key ? '/' + id.parse(key) : '');
}

async function request(url: string, method = 'GET', data?: object): Promise<unknown> {
  const response = await fetch(url, {
    method, credentials: 'omit', mode: 'same-origin', redirect: 'error', cache: 'no-store',
    signal: AbortSignal.timeout(url.endsWith('/consult') ? 30000 : 20000), referrerPolicy: 'no-referrer',
    ...(data ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) } : {}),
  });
  if (response.status === 204) return;
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const fault = z.object({ error: z.string().max(512) }).safeParse(body);
    throw new Error(fault.success ? fault.data.error : '本机服务不可用，请检查连接。');
  }
  return body;
}

function parseTask(body: unknown, session: string, taskId?: string): TaskView {
  const parsed = view.safeParse(body);
  if (!parsed.success || parsed.data.sessionId !== session || (taskId && parsed.data.id !== taskId)) {
    throw new Error('本机任务信息无效，请重新获取。');
  }
  return parsed.data;
}

export async function listTasks(session: string): Promise<TaskInfo[]> {
  const data = z.object({ tasks: z.array(info) }).parse(await request(tasksPath(session)));
  return data.tasks.filter(t => t.sessionId === session);
}

export async function readTask(session: string, taskId: string) {
  return parseTask(await request(tasksPath(session, taskId)), session, taskId);
}

export async function submitTask(session: string, requestId: string, input: AnalysisInput,
  strategy: TaskPolicy = 'deterministic', frequency: TaskCadence = 'branch', prefs?: RecoveryOptions, approval?: RevisionGrant) {
  if ((frequency === 'hybrid') !== !!prefs) throw new Error('请检查恢复设置。');
  if (approval && !prefs) throw new Error('自动修订需要本次任务的恢复设置。');
  const body: Api['CreateTask'] = {
    ...(approval ? { grant: grant.parse(approval) } : {}),
    ...(prefs ? { recovery: recovery.parse(prefs) } : {}),
    requestId, confirmLocal: true, policy: strategy, cadence: frequency, analysis: {
      plan: input.plan, viewport: input.viewport,
      // Explicit projection. Never serialize the local IDs, metadata or names.
      curves: input.curves.map(({ data, xOffset, locked }) => ({ data, xOffset, locked })),
    },
  };
  return parseTask(await request(tasksPath(session), 'POST', body), session);
}

export type TaskAction = 'cancel' | 'recover' | 'erase' | Api['Respond'] | Api['Authorize'];

export async function updateTask(session: string, key: string, action: TaskAction) {
  const url = tasksPath(session, key);
  if (action === 'erase') {
    await request(url, 'DELETE');
    return;
  }
  const route = typeof action === 'string' ? action : 'command' in action ? 'consult' : 'decisions';
  return parseTask(await request(url + '/' + route, 'POST', typeof action === 'string' ? {} : action), session, key);
}

// A workspace binding never leaves the browser. It also detects a changed point
// after a page reload, when reference equality alone no longer tells us anything.
export async function binding(input: AnalysisInput) {
  const text = JSON.stringify([input.curves, input.plan.scope === 'viewport' ? input.viewport : null]);
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('');
}

function unexpected(): never {
  throw new Error('结果与当前曲线不相符，未载入工作区。');
}

export function convertMeasurement(input: AnalysisInput, original: Snapshot): AnalysisResult {
  const checked = snapshot.safeParse(original);
  if (!checked.success) return unexpected();
  const { measurement, plan, strategy } = checked.data;
  if (measurement.rows.length !== input.curves.length || plan.skill !== input.plan.skill
    || plan.align !== input.plan.align || plan.minDistance !== input.plan.minDistance
    || (input.plan.scope === 'full' && plan.scope !== 'full')
    || plan.minProminencePct > input.plan.minProminencePct
    || (!plan.align && strategy !== 'maximum')) unexpected();
  const expectsArea = plan.skill === 'report' || plan.skill === 'integrate';
  const rows: CurveResult[] = measurement.rows.map((r, i) => {
    const c = input.curves[i];
    if (r.index !== i || r.pointCount > c.data.length || ((!plan.align || c.locked || i === input.curves.length - 1
      || r.error || r.alignment !== 'aligned') && r.xOffset !== c.xOffset)) unexpected();
    if (r.failedAt === 'diagnose_shift' || r.failedAt === 'summarize') unexpected();
    let edge = -1;
    const peaks: (Peak | IntegratedPeak)[] = r.peaks.map(p => {
      if (r.error || plan.skill === 'inspect' || p.left < edge || p.left >= p.apex
        || p.apex >= p.right || p.right >= c.data.length) unexpected();
      edge = p.right;
      const base = { left: p.left, right: p.right, apex: p.apex, height: p.height, prominence: p.prominence };
      if (!expectsArea) return base;
      if (p.area == null || p.areaPct == null) return unexpected();
      return { ...base, area: p.area, areaPct: p.areaPct };
    });
    if (Boolean(r.error) !== Boolean(r.failedAt) || (!expectsArea && r.totalArea != null)) unexpected();
    if (expectsArea && !r.error) {
      const total = peaks.reduce((sum, p) => sum + ('area' in p ? p.area : 0), 0);
      if (r.totalArea == null || !Number.isFinite(total) ||
        Math.abs(total - r.totalArea) > 1e-8 * Math.max(1, total)) unexpected();
      for (const p of peaks) {
        if (!('area' in p) || Math.abs(p.areaPct - (total ? 100 * (p.area / total) : 0)) > 1e-7) unexpected();
      }
    }
    return { id: c.id, pointCount: r.pointCount, xOffset: r.xOffset, peaks,
      alignment: r.alignment ?? undefined, totalArea: r.totalArea ?? undefined, error: r.error ?? undefined,
      failedAt: r.failedAt === 'align_correlation' ? 'align' : r.failedAt ?? undefined };
  });
  const trace: ToolRun[] = [];
  const expected = planSteps(plan);
  let last = -1;
  for (const step of measurement.trace) {
    if (step.succeeded + step.skipped + step.failed !== rows.length) unexpected();
    if (step.tool === 'diagnose_shift') continue;
    const name = step.tool === 'align_correlation' ? 'align' : step.tool;
    const rank = expected.indexOf(name);
    if (rank <= last) unexpected();
    last = rank;
    trace.push({ ...step, tool: name });
  }
  const usable = rows.filter(r => !r.error);
  if (!usable.length || trace[0]?.tool !== 'read'
    || (plan.skill !== 'inspect' && !trace.some(t => t.tool === 'detect'))
    || (expectsArea && usable.some(r => r.peaks.length) && !trace.some(t => t.tool === 'integrate'))
    || (rows.some(r => r.alignment === 'aligned') && !trace.some(t => t.tool === 'align'))) unexpected();
  if (plan.skill === 'report') {
    const summary = measurement.summary;
    if (!summary || !trace.some(t => t.tool === 'summarize') || summary.failures !== rows.length - usable.length
      || summary.empty !== usable.filter(r => !r.peaks.length).length
      || summary.peakCount !== usable.reduce((sum, r) => sum + r.peaks.length, 0)) unexpected();
  }
  return { rows, trace, summary: measurement.summary ?? undefined, serviceStrategy: strategy };
}
