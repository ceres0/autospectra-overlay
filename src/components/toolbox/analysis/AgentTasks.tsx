import { useEffect, useRef, useState } from 'react';
import { Activity, ChevronDown, History, ShieldCheck } from 'lucide-react';
import { QueryClient, QueryClientProvider, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCurveStore, useUiStore } from '@/store';
import { useAgentSession } from '@/store/agentStore';
import { analysisInput, stillCurrent, useAnalysisStore } from '@/store/analysisStore';
import { binding, convertMeasurement, listTasks, readTask, submitTask, taskEvent, tasksPath, updateTask,
  type Proposal, type Snapshot, type TaskAction, type TaskInfo, type TaskTool, type TaskView } from '@/lib/agentTasks';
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

function TaskWorkspace() {
  const { sessionId, activeId, select, remember, forget, matches } = useAgentSession();
  const { plan, pending, planning, applyTask, workspaceRevision } = useAnalysisStore();
  const { curves, stagingOrder, visibleCurves, offsets, locked } = useCurveStore();
  const range = useUiStore(s => s.xRange);
  const count = stagingOrder.filter(id => visibleCurves[id] && curves[id]).length;
  const [approved, consent] = useState(false);
  const [notice, setNotice] = useState('');
  const [live, setLive] = useState(false);
  const client = useQueryClient();
  const current = ['agent', sessionId, activeId];
  const historyKey = ['agent-history', sessionId];
  const lastRequest = useRef<{ fingerprint: string; id: string }>();
  useEffect(() => {
    consent(false);
    setNotice('');
  }, [plan, curves, stagingOrder, visibleCurves, offsets, locked, range, workspaceRevision]);
  const history = useQuery({ queryKey: historyKey, queryFn: () => listTasks(sessionId) });
  const query = useQuery({
    queryKey: current, enabled: !!activeId,
    queryFn: () => activeId ? readTask(sessionId, activeId) : Promise.reject(new Error('未选择任务')),
    refetchInterval: q => isProcessing(q.state.data) ? 1800 : false,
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
      if (!approved || pending || planning) throw new Error('请核对计划和本机处理授权。');
      const input = analysisInput(plan);
      const digest = await binding(input);
      if (!stillCurrent(input) || plan !== useAnalysisStore.getState().plan) throw new Error('输入已变化，请重新核对。');
      const fingerprint = digest + JSON.stringify(plan);
      if (lastRequest.current?.fingerprint !== fingerprint) lastRequest.current = { fingerprint, id: crypto.randomUUID() };
      const result = await submitTask(sessionId, lastRequest.current.id, input);
      remember(result.id, digest);
      lastRequest.current = undefined;
      return result;
    },
    onSuccess(result) {
      consent(false);
      select(result.id);
      client.setQueryData(['agent', sessionId, result.id], result);
      void client.invalidateQueries({ queryKey: historyKey });
    },
  });
  const update = useMutation({
    mutationFn: async ({ id, action }: { id: string; action: TaskAction }) => updateTask(sessionId, id, action),
    onSuccess(result, { id }) {
      if (result) client.setQueryData(['agent', sessionId, id], result);
      else {
        if (useAgentSession.getState().activeId === id) select();
        client.removeQueries({ queryKey: ['agent', sessionId, id] });
        forget(id);
      }
      void client.invalidateQueries({ queryKey: historyKey });
    },
  });

  const load = useMutation({
    mutationFn: async (value: TaskView) => {
      const snapshot = value.snapshots[value.snapshots.length - 1];
      if (!snapshot || !['review','succeeded'].includes(value.status)) throw new Error('任务没有可载入的测量。');
      const input = analysisInput(value.initialPlan);
      if (!matches(value.id, await binding(input)) || value.id !== useAgentSession.getState().activeId || !stillCurrent(input)) {
        throw new Error('工作区、采样或范围已变化。仅可查看此记录，请重新提交。');
      }
      if (value.status === 'review' && !window.confirm('存在质量提示。仍将有效曲线的测量载入当前工作区吗？')) return;
      const result = convertMeasurement(input, snapshot);
      if (!applyTask(input, snapshot.plan, result)) throw new Error('当前输入已变化或仍有分析正在运行。');
      setNotice('已载入当前工作区，可继续复核或导出。');
    },
  });
  const fault = create.error || update.error || load.error;
  const reset = () => { create.reset(); update.reset(); load.reset(); setNotice(''); };
  const busy = create.isPending || update.isPending || load.isPending;
  const last = task?.snapshots[task.snapshots.length - 1];
  const ask = task?.status === 'waiting' ? task.proposal : null;
  function act(action: TaskAction) {
    if (!task || busy) return;
    reset();
    update.mutate({ id: task.id, action });
  }
  return <div className="space-y-2 pb-2 text-xs leading-relaxed">
    <p>确认后将可见曲线的数字采样、锁定与横移交给本机服务。等待确认时本机保留输入，结束后只留结果与记录。不会发给模型。</p>
    <p className="text-ink">{count} 条 · {describe(plan)}</p>
    <label className="flex items-center gap-1.5 text-ink">
      <input type="checkbox" checked={approved} onChange={e => consent(e.target.checked)} disabled={busy} />
      确认本次本机闭环计算
    </label>
    <button className={primary + ' w-full'} disabled={!approved || !isAnalysisPlan(plan) || !count || busy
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
      {task.snapshots.map((item, i) => <Measurements item={item} key={task.id + i} index={i} />)}
      {ask && last && <div aria-label="调整确认" className="rounded-md bg-accent-subtle p-2 space-y-2 text-ink">
        <p className="font-medium">{changeText(last, ask)}</p>
        <p>涉及曲线 {ask.affected.map(i => i + 1).join('、')}。调整可能改变量化结果。</p>
        <div className="flex flex-wrap gap-2">
          <button className={primary} disabled={busy} onClick={() => act({ decisionId: ask.id, action: 'approve' })}>确认调整并继续</button>
          <button className={secondary} disabled={busy} onClick={() => act({ decisionId: ask.id, action: 'keep' })}>保留原结果</button>
        </div>
      </div>}
      <Timeline task={task}/>
      <div className="flex flex-wrap gap-2">
        {task.canRecover && <button className={secondary} disabled={busy} onClick={() => act('recover')}>从检查点恢复</button>}
        {(watching || ask) && <button className={secondary} disabled={busy} onClick={() => act('cancel')}>取消任务</button>}
        {last && ['review','succeeded'].includes(task.status) &&
          <button className={primary} disabled={busy || pending || planning} onClick={() => { reset(); load.mutate(task); }}>载入测量结果</button>}
        {!watching && !ask && <button className={secondary} disabled={busy} onClick={() => {
          if (window.confirm('清除此任务的本机结果、轨迹和检查点？')) act('erase');
        }}>清除记录</button>}
      </div>
    </div>}
    {fault && <p className="text-danger-ink" role="alert">{fault.message}</p>}
    {notice && <p role="status">{notice}</p>}
  </div>;
}

export default function AgentTasks() {
  const [expanded, setExpanded] = useState(false);
  return <details className="rounded-lg border border-line bg-surface-raised px-2.5" open={expanded}
    onToggle={e => setExpanded(e.currentTarget.open)}>
    <summary className="flex cursor-pointer items-center gap-1.5 py-2 font-medium text-ink">
      <ShieldCheck size={15} className="text-accent-ink"/> 本机闭环分析
      <ChevronDown size={15} className={'ml-auto ' + (expanded ? 'rotate-180' : '')} />
    </summary>
    {expanded && <QueryClientProvider client={cache}><TaskWorkspace /></QueryClientProvider>}
  </details>;
}
