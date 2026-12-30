import { useEffect, useRef, useState } from 'react';
import { Activity, ChevronDown, History, ShieldCheck, Sparkles } from 'lucide-react';
import { QueryClient, QueryClientProvider, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCurveStore, useUiStore } from '@/store';
import { useAgentSession } from '@/store/agentStore';
import { analysisInput, stillCurrent, useAnalysisStore } from '@/store/analysisStore';
import { binding, convertMeasurement, listTasks, readTask, submitTask, taskEvent, tasksPath, updateTask,
  type Proposal, type Snapshot, type TaskAction, type TaskPolicy, type TaskCadence, type TaskChoice, type TaskInfo, type TaskTool, type TaskView,
  type RecoveryOptions } from '@/lib/agentTasks';
import { checkGrant, grantSummary, noGrant } from '@/lib/revisionGrant';
import { blockedResult, checkRevisionHistory } from '@/lib/taskChecks';
import { verifyTask } from '@/lib/verifyTask';
import MeasurementChecks from './MeasurementChecks';
import { assistantMode, configuredCloudHost, configuredCloudModel } from '@/lib/assistant';
import { skills, toolLabels, isAnalysisPlan, type AnalysisPlan } from '@/types/analysis';

const cache = new QueryClient({ defaultOptions: { queries: { retry: 1, gcTime: 60_000 }, mutations: { retry: false, gcTime: 0 } } });
const titles: Record<TaskTool, string> = { ...toolLabels, align_correlation: '互相关对齐', diagnose_shift: '互相关诊断' };
const statuses: Record<TaskInfo['status'], string> = {
  queued: '排队中', running: '运行中', waiting: '等待确认', review: '待复核',
  succeeded: '已完成', cancelled: '已取消', failed: '已停止',
};
const reasons = {
  invalid_curve: '曲线格式异常', invalid_reference: '基线无效', low_alignment: '对齐置信度低',
  empty_signal: '未检出峰', weak_peaks: '候选峰低于阈值', short_viewport: '视口太窄',
  truncated: '峰边界截断', insufficient_samples: '采样不足', numeric_error: '数值异常', ambiguous_shift: '无法确定可靠位移',
};
const secondary = 'rounded-md border border-line-strong px-2 py-1.5 text-ink hover:bg-surface disabled:opacity-50';
const primary = 'rounded-md bg-accent-strong text-white py-2 px-2 font-medium hover:brightness-95 disabled:bg-line-strong disabled:text-ink-muted';
const fmt = (n: number) => Number(n.toPrecision(6)).toString();
const isProcessing = (t?: TaskInfo) => t?.status === 'queued' || t?.status === 'running';

function describe(plan: AnalysisPlan) {
  const params = plan.skill === 'inspect' ? '' : ' · ' + fmt(plan.minProminencePct) + '% · 峰距 ' + fmt(plan.minDistance);
  return (plan.scope === 'full' ? '全程' : '视口') + (plan.align ? ' · 对齐' : '') + ' · ' + skills[plan.skill].label + params;
}

function changeText(current: Snapshot, proposal: Proposal) {
  if (proposal.kind === 'expand_scope') return '当前视口 → 全程';
  if (proposal.kind === 'lower_threshold') return '突出度 ' + current.plan.minProminencePct + '% → '
    + proposal.plan.minProminencePct + '%';
  return Object.entries(proposal.candidateOffsets ?? {}).map(([i, n]) => '曲线 ' + (Number(i) + 1) + ' 横移 '
    + fmt(current.measurement.rows[Number(i)]?.xOffset ?? 0) + ' → ' + fmt(n)).join('，');
}

function Measurements({ item, index }: { item: Snapshot; index: number }) {
  const [expanded, setExpanded] = useState(false);
  return <details className="rounded-md border border-line px-2" open={expanded}
    onToggle={e => setExpanded(e.currentTarget.open)}>
    <summary className="py-1.5 cursor-pointer font-medium text-ink">
      {index === 0 ? '初始测量' : '第 ' + index + ' 次修订'} · {item.measurement.rows.length} 条
      {item.findings.length ? ' · ' + item.findings.length + ' 项提示' : ''}
    </summary>
    <p>{describe(item.plan)}</p>
    {item.strategy === 'correlation' && <p>使用已确认的互相关位移</p>}
    {!!item.reusedTools?.length && <p>复用步骤 · {item.reusedTools.map(s => titles[s]).join('、')}</p>}
    <div className="max-h-48 overflow-auto space-y-1 py-2 tabular-nums">
      {item.measurement.rows.map(r => {
        const change = item.differences?.find(d => d.index === r.index);
        return <div key={r.index} className="border-t border-line pt-1">
          <p className="text-ink">曲线 {r.index + 1} · {r.error || (r.peaks?.length ?? 0) + ' 峰'}
            {r.totalArea != null && ' · 面积 ' + fmt(r.totalArea)}</p>
          {item.plan.align && <p>横移 {fmt(r.xOffset)}</p>}
          {change && <p className="text-accent-ink">相对初始 · 峰数 {change.peakDelta}
            {change.areaDelta != null && ' · 面积变化 ' + fmt(change.areaDelta)}
            {item.plan.align && ' · 横移变化 ' + fmt(change.offsetDelta)}</p>}
        </div>;
      })}
    </div>
    {item.findings.map((f, k) => <p key={k} className="pb-1">曲线 {f.index + 1} · {reasons[f.code]}
      {f.value != null && ' ' + fmt(f.value)}</p>)}
  </details>;
}

function Timeline({ task }: { task: TaskView }) {
  const shown = task.events.filter(e => e.kind !== 'planned' && e.kind !== 'tool');
  return <details className="rounded-md border border-line px-2">
    <summary className="cursor-pointer py-1.5 font-medium text-ink">执行轨迹 · {task.steps} 次调用 · {task.replans} 次重规划</summary>
    <ol aria-label="本机执行轨迹" className="max-h-60 overflow-auto pb-2">
      {shown.map(e => <li key={e.seq} className="border-l border-line-strong px-2 py-1">
        <span className="font-medium text-ink">{e.tool ? titles[e.tool] : '#' + e.seq} </span>
        {e.durationMs != null && <span className="tabular-nums">{fmt(e.durationMs)} ms</span>}
        <p>{e.message}</p>
        {e.observation?.findings?.map((f, i) => <p key={i}>曲线 {f.index + 1} · {reasons[f.code]}</p>)}
      </li>)}
    </ol>
  </details>;
}

const policyNames = { deterministic: '本机确定性策略', ollama: '本机模型', cloud: '云端模型' };
const routeNames = { fixed: '固定顺序', rules: '偏好规则', model: '模型判断', unresolved: '人工判断', guard: '本机限制' };
const defaultRecovery: RecoveryOptions = {
  brief: '', maxChanges: 2, lockScope: false, lockThreshold: false, lockAlignment: false,
};
const locks: { name: 'lockScope' | 'lockThreshold' | 'lockAlignment'; label: string }[] = [
  { name: 'lockScope', label: '范围' }, { name: 'lockThreshold', label: '阈值' }, { name: 'lockAlignment', label: '对齐算法' },
];
const examples = ['优先补全边界', '优先找回弱峰', '优先改善对齐', '先人工复核'];
const adjustmentNames = { lower_threshold: '降低阈值', expand_scope: '扩大范围', use_correlation: '切换位移' };
const actionNames: Record<NonNullable<TaskChoice['action']>, string> = {
  ...titles, retry_tool: '重试失败工具', lower_threshold: '申请降低阈值', expand_scope: '申请扩大范围',
  use_correlation: '申请切换位移', review: '保留结果复核', finish: '结束测量', stop: '停止执行',
};

function ModelTrace({ task }: { task: TaskView }) {
  const picks = task.choices ?? [];
  const actual = picks.filter(c => c.requested);
  const total = actual.reduce((n, c) => n + (c.usage ? c.usage.input + c.usage.output : 0), 0);
  const metered = actual.filter(c => c.usage).length;
  return <div className="rounded-md border border-line px-2 py-1.5 space-y-1">
    <p className="text-ink font-medium">执行策略 · {policyNames[task.policy]}
      {task.cadence === 'hybrid' ? ' · 按偏好' :
        task.policy !== 'deterministic' && (task.cadence === 'branch' ? ' · 分支' : ' · 逐步')}</p>
    {task.recovery && <div aria-label="本任务恢复要求" className="break-words">
      <p>偏好 · {task.recovery.brief.replace(/ /g, '') || '沿用默认顺序'}</p>
      <p>最多修订 {task.recovery.maxChanges} 次 · 锁定
        {locks.filter(l => task.recovery?.[l.name]).map(l => l.label).join('、') || '无'}</p>
    </div>}
    {task.grant && task.recovery && <div aria-label="本任务预授权" className="rounded-md bg-surface p-1.5">
      <p className="font-medium text-ink">仅本任务 · 自动修订 {task.automatic?.length ?? 0} 次</p>
      <p>{grantSummary(task.grant, task.recovery.maxChanges)}</p>
    </div>}
    {task.routing?.map(r => <div key={r.cycle} className="pt-1 border-t border-line">
      <p className="font-medium text-ink">{routeNames[r.source]}{r.selected && ' · ' + actionNames[r.selected]}</p>
      <p>{r.reason}</p>
      {r.available.length > 0 && <p>本轮可申请 · {r.available.map(k => adjustmentNames[k]).join('、')}</p>}
    </div>)}
    {task.automatic?.map(entry => <details key={entry.cycle} className="border-t border-line pt-1">
      <summary className="cursor-pointer font-medium text-accent-ink">
        自动修订 {entry.cycle} · {adjustmentNames[entry.kind]} · {routeNames[entry.source]}
      </summary>
      <p>{entry.reason}</p>
      {entry.kind === 'lower_threshold' && <p>突出度 {entry.before.minProminencePct}% → {entry.after.minProminencePct}%</p>}
      {entry.kind === 'expand_scope' && <p>当前视口 → 全程</p>}
      {Object.entries(entry.offsetDeltas).map(([i, delta]) =>
        <p key={i}>曲线 {Number(i) + 1} · 位移变化 {fmt(delta)}</p>)}
      <p>本轮涉及 {entry.affected.length} 条曲线</p>
    </details>)}
    {task.policy !== 'deterministic' && <p aria-label="执行阶段模型用量" className="tabular-nums">
      {actual.length} 次请求{metered > 0 && ' · ' + total.toLocaleString() + ' tokens'}
      {metered < actual.length && ' · 部分用量未知'}
    </p>}
    {picks.map((c, i) => <details key={c.decisionId} className="border-t border-line pt-1">
      <summary className="cursor-pointer">
        <span className={c.accepted ? 'text-accent-ink' : 'text-danger-ink'}>
          {i + 1}. {c.action ? actionNames[c.action] : '未取得动作'} · {c.accepted ? '已放行' : '未放行'}
        </span>
      </summary>
      <p className="break-all py-1">{c.model || '未请求模型'} · {c.durationMs} ms
        {c.usage && ' · 输入 ' + c.usage.input + ' / 输出 ' + c.usage.output}
        {c.costUsd != null && ' · 估算 $' + c.costUsd.toPrecision(4)}</p>
      <p>上一步 · {titles[c.feedback.last]}</p>
      <p>反馈 · {c.feedback.fault !== 'none' ? (c.feedback.fault === 'transient' ? '临时故障' : '永久故障')
        : c.feedback.findings.map(code => reasons[code]).join('、') || '正常'}
        {c.feedback.alternative && '，发现可靠候选位移'}</p>
      <p className="text-ink py-1">{c.applied}</p>
    </details>)}
  </div>;
}

function CloudTurn({ task, busy, act }: { task: TaskView; busy: boolean; act: (action: TaskAction) => void }) {
  const [checked, setChecked] = useState(false);
  const host = configuredCloudHost();
  const model = configuredCloudModel();
  const ticket = task.turn;
  if (!ticket || task.policy !== 'cloud' || task.status !== 'waiting') return null;
  return <div className="rounded-md border border-line-strong bg-accent-subtle p-2 space-y-2" aria-label="单次反馈授权">
    <p className="flex items-center gap-1 font-medium text-ink"><Sparkles size={13} /> 请模型选择下一步</p>
    <p className="break-all">{host && model ? host + ' · ' + model + ' · 可能计费' : '云端不可用，可停止并保留已完成的测量。'}</p>
    <p aria-label="本次反馈预览" className="whitespace-pre-wrap break-words rounded border border-line bg-surface p-2 text-ink">{ticket.preview}</p>
    {task.grant && <p>本机修订已单独授权。即使选择发送，模型也无法扩大这些权限。</p>}
    <p>{ticket.feedback.preference
      ? '将发送预览中的分类状态、分词后的偏好、锁定项、修订记录和固定动作说明。'
      : '只发送上面的分类状态和固定动作说明。'}{!task.grant && '若涉及调整测量参数，将另行请你确认。'}</p>
    {task.consulting ? <p role="status">本轮已获授权，不能重复发送。若请求中断，可停止后重新提交任务。</p> :
      host && model && <label className="flex items-start gap-1.5 text-ink">
        <input type="checkbox" checked={checked} onChange={e => setChecked(e.target.checked)} disabled={busy}/>
        确认仅发送本次反馈
      </label>}
    <div className="flex flex-wrap gap-2">
      {!task.consulting && host && model && <button className={primary} disabled={!checked || busy}
        onClick={() => {
          setChecked(false);
          act({ decisionId: ticket.id, command: 'ask', host, model, preview: ticket.preview });
        }}>发送并选择下一步</button>}
      <button className={secondary} disabled={busy} onClick={() => act({ decisionId: ticket.id, command: 'stop' })}>
        {task.consulting ? '停止此轮' : '不发送，停止'}
      </button>
    </div>
  </div>;
}

function TaskWorkspace() {
  const { sessionId, activeId, select, remember, forget, matches } = useAgentSession();
  const { plan, pending, planning, applyTask, workspaceRevision, result: workspaceResult } = useAnalysisStore();
  const { curves, stagingOrder, visibleCurves, offsets, locked } = useCurveStore();
  const range = useUiStore(s => s.xRange);
  const count = stagingOrder.filter(id => visibleCurves[id] && curves[id]).length;
  const [policy, setPolicy] = useState<TaskPolicy>('deterministic');
  const [cadence, setCadence] = useState<TaskCadence>('branch');
  const [prefs, setPrefs] = useState<RecoveryOptions>(defaultRecovery);
  const [draft, setDraft] = useState(noGrant);
  const [grantAccepted, acceptGrant] = useState(false);
  const scope = checkGrant(draft, prefs, plan);
  const grantReady = scope.status === 'manual' || (scope.status === 'ready' && grantAccepted);
  function resetGrant() {
    setDraft(noGrant);
    acceptGrant(false);
    setPrefs(p => p.maxChanges > 2 ? { ...p, maxChanges: 2 } : p);
  }
  const cloudAvailable = !!configuredCloudHost() && !!configuredCloudModel();
  const [approved, consent] = useState(false);
  const [live, setLive] = useState(false);
  const client = useQueryClient();
  const current = ['agent', sessionId, activeId];
  const historyKey = ['agent-history', sessionId];
  const lastRequest = useRef<{ fingerprint: string; id: string }>();
  useEffect(() => {
    consent(false);
    acceptGrant(false);
  }, [plan, curves, stagingOrder, visibleCurves, offsets, locked, range, workspaceRevision, policy, cadence, prefs, draft]);
  useEffect(resetGrant, [plan, curves, stagingOrder, visibleCurves, offsets, locked, range, workspaceRevision, cadence]);
  useEffect(() => { setPrefs(defaultRecovery); setCadence('branch'); }, [workspaceRevision]);
  const history = useQuery({ queryKey: historyKey, queryFn: () => listTasks(sessionId) });
  const query = useQuery({
    queryKey: current, enabled: !!activeId,
    queryFn: () => activeId ? readTask(sessionId, activeId) : Promise.reject(new Error('未选择任务')),
    refetchInterval: q => isProcessing(q.state.data) || q.state.data?.consulting ? 1800 : false,
  });
  const task = query.data;
  const watching = isProcessing(task);
  useEffect(() => {
    if (!activeId || !watching || typeof EventSource === 'undefined') return;
    const key = ['agent', sessionId, activeId];
    const start = client.getQueryData<TaskView>(key)?.revision ?? 0;
    const stream = new EventSource(tasksPath(sessionId, activeId) + '/events?after=' + start);
    stream.onopen = () => setLive(true);
    stream.onerror = () => {
      setLive(false);
      void client.invalidateQueries({ queryKey: key });
    };
    stream.onmessage = e => {
      let data: unknown;
      try { data = JSON.parse(e.data); } catch { return; }
      const parsed = taskEvent.safeParse(data);
      if (!parsed.success) return;
      const event = parsed.data;
      client.setQueryData<TaskView>(key, previous => {
        if (!previous || !isProcessing(previous) || previous.revision + 1 !== event.seq) return previous;
        return { ...previous, revision: event.seq, status: event.kind === 'running' ? 'running' : previous.status,
          steps: Math.max(previous.steps, event.step),
          events: [...previous.events, event], message: event.message };
      });
      if (['waiting','succeeded','review','failed','cancelled','recovery'].includes(event.kind)) {
        stream.close();
        void client.invalidateQueries({ queryKey: key });
        void client.invalidateQueries({ queryKey: ['agent-history', sessionId] });
      }
    };
    return () => { stream.close(); setLive(false); };
  }, [activeId, watching, sessionId, client]);

  const create = useMutation({
    mutationFn: async () => {
      if (!approved || !grantReady || pending || planning) throw new Error('请核对计划和本机处理授权。');
      const input = analysisInput(plan);
      const digest = await binding(input);
      if (!stillCurrent(input) || plan !== useAnalysisStore.getState().plan) throw new Error('输入已变化，请重新核对。');
      const recovery = cadence === 'hybrid' ? prefs : undefined;
      const grant = scope.status === 'ready' && grantAccepted && recovery ? scope.grant : undefined;
      if (draft.active && !grant) throw new Error('请重新核对本任务的修订权限。');
      const fingerprint = digest + JSON.stringify([plan, policy, cadence, recovery, grant]);
      if (lastRequest.current?.fingerprint !== fingerprint) lastRequest.current = { fingerprint, id: crypto.randomUUID() };
      const result = await submitTask(sessionId, lastRequest.current.id, input, policy, cadence, recovery, grant);
      remember(result.id, digest);
      lastRequest.current = undefined;
      return result;
    },
    onSuccess(result) {
      consent(false);
      resetGrant();
      select(result.id);
      client.setQueryData(['agent', sessionId, result.id], result);
      void client.invalidateQueries({ queryKey: historyKey });
    },
  });
  const update = useMutation({
    mutationFn: async ({ id, action }: { id: string; action: TaskAction }) => updateTask(sessionId, id, action),
    onError() { void client.invalidateQueries({ queryKey: current }); },
    onSuccess(result, { id }) {
      if (result) client.setQueryData<TaskView>(['agent', sessionId, id], old =>
        old && old.revision > result.revision ? old : result);
      else {
        if (useAgentSession.getState().activeId === id) select();
        client.removeQueries({ queryKey: ['agent', sessionId, id] });
        forget(id);
      }
      void client.invalidateQueries({ queryKey: historyKey });
    },
  });
  // A long provider call must not hold the task's cancel button hostage.
  const stop = useMutation({
    mutationFn: (id: string) => updateTask(sessionId, id, 'cancel'),
    onSuccess(result, id) {
      if (result) client.setQueryData(['agent', sessionId, id], result);
      void client.invalidateQueries({ queryKey: historyKey });
    },
  });

  const verification = useRef<AbortController>();
  useEffect(() => () => verification.current?.abort(), [activeId, workspaceRevision, plan, curves, offsets,
    stagingOrder, locked, visibleCurves, range]);

  const load = useMutation({
    mutationFn: async (value: TaskView) => {
      const snapshot = value.snapshots[value.snapshots.length - 1];
      if (!snapshot || !['review','succeeded'].includes(value.status)) throw new Error('任务没有可载入的测量。');
      const controller = new AbortController();
      verification.current?.abort();
      verification.current = controller;
      try {
        const input = analysisInput(value.initialPlan);
        const digest = await binding(input);
        if (controller.signal.aborted) throw new Error('已取消复算，未载入。');
        if (!matches(value.id, digest) || value.id !== useAgentSession.getState().activeId || !stillCurrent(input)) {
          throw new Error('工作区、采样或范围已变化。仅可查看此记录，请重新提交。');
        }
        checkRevisionHistory(value);
        if (value.status === 'review' && !window.confirm('存在质量提示。仍将有效曲线的测量载入当前工作区吗？')) return;
        const result = convertMeasurement(input, snapshot);
        if (value.grant) await verifyTask({ input, plan: snapshot.plan, measured: result }, controller.signal);
        const live = useAnalysisStore.getState();
        if (controller.signal.aborted || live.workspaceRevision !== workspaceRevision || live.plan !== plan ||
          live.result !== workspaceResult || value.id !== useAgentSession.getState().activeId || !stillCurrent(input)) {
          throw new Error('复算期间输入、测量或任务已变化，未载入。');
        }
        if (!applyTask(input, snapshot.plan, result)) throw new Error('当前输入已变化或仍有分析正在运行。');
        return { id: value.id, result, verified: !!value.grant };
      } finally {
        if (verification.current === controller) verification.current = undefined;
      }
    },
  });
  const fault = create.error || (task?.status === 'cancelled' ? null : update.error) || stop.error || load.error;
  const reset = () => { create.reset(); update.reset(); stop.reset(); load.reset(); };
  const busy = create.isPending || update.isPending || load.isPending || stop.isPending;
  const last = task?.snapshots[task.snapshots.length - 1];
  const ask = task?.status === 'waiting' ? task.proposal : null;
  function act(action: TaskAction) {
    if (!task || busy) return;
    reset();
    update.mutate({ id: task.id, action });
  }
  return <div className="space-y-2 pb-2 text-xs leading-relaxed">
    <p>采样点、横移和各曲线的锁定状态只交给本机服务。等待确认时保留输入，结束后保留结果和记录。</p>
    <label className="flex flex-col gap-1 text-ink">执行决策
      <select className="w-full border border-line-strong rounded-md bg-surface p-1.5" value={policy}
        disabled={busy} onChange={e => {
          const next = e.target.value;
          if (next === 'cloud' || next === 'ollama' || next === 'deterministic') {
            consent(false); setPolicy(next); setCadence(old => old === 'hybrid' ? 'hybrid' : 'branch');
          }
        }}>
        <option value="deterministic">本机确定性策略（推荐）</option>
        <option value="cloud" disabled={!cloudAvailable}>云端模型 · 实验{!cloudAvailable && '（未配置）'}</option>
        <option value="ollama" disabled={assistantMode() !== 'ollama'}>本机模型 · 实验{assistantMode() !== 'ollama' && '（未配置）'}</option>
      </select>
    </label>
    <label className="flex gap-1.5 items-center text-ink">
      <input type="checkbox" checked={cadence === 'hybrid'} disabled={busy}
        onChange={e => { consent(false); setCadence(e.target.checked ? 'hybrid' : 'branch'); }}/>
      按恢复偏好选择
    </label>
    {cadence === 'hybrid' ? <fieldset disabled={busy} className="space-y-2 rounded-md bg-surface border border-line p-2">
      <p>{policy === 'deterministic' ? draft.active ? '只使用本机规则。未指定或无法解析的软顺序按本机可行顺序处理。' : '规则先判断。无法确定时交人工复核，不请求模型。'
        : policy === 'cloud' ? '规则先判断。只有未解决的取舍才请你授权云端，逐轮核对。'
          : '规则先判断。只有未解决的取舍才询问本机模型。'}</p>
      <label className="flex flex-col gap-1 text-ink">优先目标（选填）
        <textarea className="rounded border border-line-strong bg-surface-raised p-1.5 resize-y"
          value={prefs.brief} rows={2} maxLength={96} placeholder="先找回弱峰，再补全边界"
          onChange={e => { consent(false); setPrefs({ ...prefs, brief: e.target.value }); }}/>
      </label>
      <div className="flex flex-wrap gap-1">
        {examples.map(text => <button key={text} type="button" className="rounded border border-line px-1.5 py-1 text-accent-ink hover:bg-accent-subtle"
          onClick={() => { consent(false); setPrefs({ ...prefs, brief: text }); }}>{text}</button>)}
      </div>
      <label className="flex justify-between items-center text-ink">最多修订
        <select className="rounded border border-line-strong bg-surface-raised p-1" value={prefs.maxChanges}
          onChange={e => { consent(false); setPrefs({ ...prefs, maxChanges: Number(e.target.value) }); }}>
          {!draft.active && <option value="0">不修订</option>}<option value="1">1 次</option><option value="2">2 次</option>
          {draft.active && <option value="3">3 次</option>}
        </select>
      </label>
      <div className="space-y-1">
        <p className="text-ink">禁止修订时更改</p>
        <div className="flex flex-wrap gap-2">
          {locks.map(l => <label key={l.name} className="flex items-center gap-1">
            <input type="checkbox" aria-label={'锁定' + l.label} checked={prefs[l.name]}
              onChange={e => {
                consent(false);
                setPrefs({ ...prefs, [l.name]: e.target.checked });
                if (e.target.checked) {
                  const key = l.name === 'lockScope' ? 'expand' : l.name === 'lockThreshold' ? 'threshold' : 'shift';
                  setDraft({ ...draft, [key]: false });
                }
              }}/>{l.label}
          </label>)}
        </div>
      </div>
      <p>偏好只决定建议顺序。必须保留的设置请勾选锁定。仅支持分析用语，请勿输入样本名、编号或数值。</p>
      {plan.skill !== 'inspect' && <div className="space-y-2 border-t border-line pt-2">
        <label className="flex items-center gap-1.5 text-ink font-medium">
          <input type="checkbox" aria-label="启用单次自动修订" checked={draft.active}
            onChange={e => {
              consent(false);
              if (e.target.checked) {
                setDraft({ ...noGrant, active: true });
                if (!prefs.maxChanges) setPrefs({ ...prefs, maxChanges: 1 });
              } else resetGrant();
            }}/>
          启用单次自动修订
        </label>
        {!draft.active ? <p>默认逐项确认，未经确认不修改测量。</p> : <>
          <p>解决全部可恢复异常。按实际反馈决定先后，必要时优先处理影响其他测量的步骤。仅执行勾选项，超出权限就停下复核。</p>
          <label className="flex items-start gap-1.5 text-ink">
            <input type="checkbox" className="mt-1" disabled={plan.scope !== 'viewport' || prefs.lockScope}
              checked={draft.expand} onChange={e => setDraft({ ...draft, expand: e.target.checked })}/>
            允许视口扩大到全程
            {plan.scope === 'full' ? '（已是全程）' : prefs.lockScope ? '（已锁定）' : ''}
          </label>
          <label className="flex items-start gap-1.5 text-ink">
            <input type="checkbox" className="mt-1" disabled={prefs.lockThreshold || !plan.minProminencePct}
              checked={draft.threshold} onChange={e => setDraft({ ...draft, threshold: e.target.checked })}/>
            允许降低突出度{prefs.lockThreshold ? '（已锁定）' : plan.minProminencePct === 0 ? '（已为零）' : ''}
          </label>
          {draft.threshold && <div className="pl-4 space-y-1">
            <label className="flex gap-2 items-center justify-between text-ink">最低突出度（%）
              <input aria-label="最低突出度" className="rounded border border-line-strong bg-surface-raised p-1 w-20"
                type="number" min={0} max={plan.minProminencePct} step="any" value={draft.floor}
                onChange={e => setDraft({ ...draft, floor: e.target.value })} />
            </label>
            <p>影响全部曲线。先保护已有峰表，若没有公共阈值或出现多个待确认峰，将保留测量供复核。下限需低于 {plan.minProminencePct}%。</p>
          </div>}
          <label className="flex items-start gap-1.5 text-ink">
            <input type="checkbox" className="mt-1" disabled={!plan.align || prefs.lockAlignment}
              checked={draft.shift} onChange={e => setDraft({ ...draft, shift: e.target.checked })}/>
            允许修订对齐位移{!plan.align ? '（未启用对齐）' : prefs.lockAlignment ? '（已锁定）' : ''}
          </label>
          {draft.shift && <div className="pl-4 space-y-1">
            <label className="flex gap-2 items-center justify-between text-ink">最大改变量（X）
              <input aria-label="最大位移改变量" className="rounded border border-line-strong bg-surface-raised p-1 w-20"
                type="number" min="0" step="any" value={draft.delta}
                onChange={e => setDraft({ ...draft, delta: e.target.value })} />
            </label>
            <p>以原横轴为单位，包括改用互相关和扩大范围造成的变化。逐条核对与上轮及初次测量的差值。</p>
          </div>}
          {scope.status === 'invalid' && <p role="status">{scope.message}</p>}
          {scope.status === 'ready' && <div aria-label="核对自动修订范围" className="rounded bg-accent-subtle p-2 text-ink space-y-1.5">
            <p>{grantSummary(scope.grant, prefs.maxChanges)}</p>
            <p>可能改变定量结果。不会自动载入工作区。{policy === 'cloud' && '云端外发仍需每次确认。'}</p>
            <label className="flex items-start gap-1.5 font-medium">
              <input type="checkbox" className="mt-1" checked={grantAccepted}
                onChange={e => { acceptGrant(e.target.checked); consent(false); }} />
              仅授权本任务按上述范围自动修订
            </label>
          </div>}
        </>}
      </div>}
    </fieldset> : policy === 'deterministic' ? <p>本机根据工具反馈选择下一步，执行期间不调用模型。</p>
      : <div className="space-y-1.5">
        <p>{policy === 'cloud' ? '每次发送分类反馈前单独确认，不含原始数值。'
          : '提交后将自动询问本机 Ollama，仅提供分类反馈。'}</p>
        <label className="flex items-start gap-1.5">
          <input type="checkbox" aria-label="逐步选择" checked={cadence === 'step'} disabled={busy}
            onChange={e => { consent(false); setCadence(e.target.checked ? 'step' : 'branch'); }}/>
          逐步选择（增加耗时和请求次数）
        </label>
        <p>{cadence === 'branch' ? '默认只在异常或诊断分支询问。' : '从读取完成后开始逐步询问。'}模型选错将停止或转人工复核。</p>
      </div>}
    <p className="text-ink">{count} 条 · {describe(plan)}</p>
    <label className="flex items-center gap-1.5 text-ink">
      <input type="checkbox" checked={approved} onChange={e => consent(e.target.checked)} disabled={busy} />
      确认本次本机闭环计算
    </label>
    <button className={primary + ' w-full'} disabled={!approved || !grantReady || !isAnalysisPlan(plan) || !count || busy
      || pending || planning || (plan.align && count < 2)}
      onClick={() => { reset(); create.mutate(); }}>{create.isPending ? '正在提交…' : '提交闭环任务'}</button>
    <div className="border-t border-line pt-2 flex items-center gap-2">
      <History size={14} className="shrink-0"/>
      <select aria-label="本机会话任务" className="bg-surface min-w-0 flex-1 border border-line-strong rounded-md p-1"
        disabled={busy} value={activeId ?? ''} onChange={e => { reset(); select(e.target.value || undefined); }}>
        <option value="">选择历史任务</option>
        {history.data?.map(entry => <option key={entry.id} value={entry.id}>
          {new Date(entry.createdAt).toLocaleTimeString('zh-CN')} · {skills[entry.initialPlan.skill].label}
          {entry.id === activeId && task ? ' · ' + statuses[task.status] : ' · ' + statuses[entry.status]}
        </option>)}
      </select>
      <button className="text-accent-ink" onClick={() => { void history.refetch(); if (activeId) void query.refetch(); }}>刷新</button>
    </div>
    {(query.isError || history.isError) && <p role="alert" className="text-danger-ink">未能同步本机任务，仍可用浏览器运行分析。</p>}
    {task && <div className="space-y-2" aria-label="本机任务详情">
      <div role="status" className="rounded-md border border-line bg-surface p-2">
        <div className="flex items-center gap-1 font-medium text-ink">
          <Activity size={14} className={watching ? 'text-accent-ink' : 'text-ink-muted'} />
          {statuses[task.status]} · 已调用 {task.steps} 次
          {watching && <span className="ml-auto text-ink-muted">{live ? '实时' : '同步中'}</span>}
        </div>
        <p>{task.message}</p>
      </div>
      <MeasurementChecks key={task.id} task={task}/>
      <ModelTrace task={task}/>
      {task.turn && <CloudTurn key={task.turn.id} task={task} busy={busy} act={act}/>}
      {task.snapshots.map((item, i) => <Measurements item={item} key={task.id + i} index={i} />)}
      {ask && last && <div aria-label="调整确认" className="rounded-md bg-accent-subtle p-2 space-y-2 text-ink">
        {task.recovery?.brief && <p>请核对这项调整是否符合你的偏好 · {task.recovery.brief.replace(/ /g, '')}</p>}
        {task.routing?.[task.routing.length - 1]?.source === 'model' && <p>模型可能误读条件或优先级。请对照本轮观测，若不符合目标可保留原结果。</p>}
        <p className="font-medium">{changeText(last, ask)}</p>
        {task.recovery && <p>本机判断依据 · {ask.reason}</p>}
        <p>涉及曲线 {ask.affected.map(i => i + 1).join('、')}。调整可能改变量化结果。</p>
        <div className="flex flex-wrap gap-2">
          <button className={primary} disabled={busy} onClick={() => act({ decisionId: ask.id, action: 'approve' })}>确认调整并继续</button>
          <button className={secondary} disabled={busy} onClick={() => act({ decisionId: ask.id, action: 'keep' })}>保留原结果</button>
        </div>
      </div>}
      <Timeline task={task}/>
      <div className="flex flex-wrap gap-2">
        {task.canRecover && <button className={secondary} disabled={busy} onClick={() => act('recover')}>从检查点恢复</button>}
        {(watching || ask || task.turn) && <button className={secondary} disabled={stop.isPending || load.isPending}
          onClick={() => stop.mutate(task.id)}>取消任务</button>}
        {last && ['review','succeeded'].includes(task.status) && (blockedResult(task) ?
          <p className="text-danger-ink">最终测量未通过核验，不能载入工作区。</p> :
          <button className={primary} disabled={busy || pending || planning} onClick={() => { reset(); load.mutate(task); }}>
            {task.grant && load.isPending ? '浏览器复算中…' : '载入测量结果'}
          </button>)}
        {task.grant && load.isPending && <button className={secondary} onClick={() => verification.current?.abort()}>取消复算</button>}
        {!watching && !ask && !task.turn && <button className={secondary} disabled={busy} onClick={() => {
          if (window.confirm('清除此任务的本机结果、轨迹和检查点？')) act('erase');
        }}>清除记录</button>}
      </div>
    </div>}
    {fault && <p className="text-danger-ink" role="alert">{fault.message}</p>}
    {load.data && load.data.id === activeId && load.data.result === workspaceResult &&
      <p role="status">{load.data.verified ? '浏览器已独立复算并载入测量结果。' : '已载入当前工作区，可继续复核或导出。'}</p>}
  </div>;
}

export default function AgentTasks() {
  const [expanded, setExpanded] = useState(false);
  return <section className="rounded-lg border border-line bg-surface-raised px-2.5">
    <button type="button" aria-expanded={expanded} aria-controls="local-task-content"
      onClick={() => setExpanded(open => !open)}
      className="flex w-full cursor-pointer items-center gap-1.5 py-2 font-medium text-ink">
      <ShieldCheck size={15} className="text-accent-ink"/> 本机闭环分析
      <ChevronDown size={15} className={'ml-auto ' + (expanded ? 'rotate-180' : '')} />
    </button>
    <div id="local-task-content" hidden={!expanded}>
      {expanded && <QueryClientProvider client={cache}><TaskWorkspace /></QueryClientProvider>}
    </div>
  </section>;
}
