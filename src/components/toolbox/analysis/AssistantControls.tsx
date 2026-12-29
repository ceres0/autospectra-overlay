import { useEffect, useState } from 'react';
import { Bookmark, Sparkles } from 'lucide-react';
import { configuredCloudHost, configuredCloudModel, hasAgentService, loadMethods, removeMethod, RouteAdvice, saveMethod } from '@/lib/assistant';
import { isAnalysisPlan, skills, type AnalysisPlan } from '@/types/analysis';
import { plannerLabels, type PlannerRoute, type AssistantRequest } from '@/types/planning';
import { cloudIntent, goalCompletions } from '@/engine/intent';
import { refinePlan } from '@/engine/refinePlan';
import { useAnalysisStore } from '@/store/analysisStore';

function describe(plan: AnalysisPlan) {
  const parts = [plan.scope === 'full' ? '全程' : '视口'];
  if (plan.align) parts.push('对齐');
  if (plan.skill !== 'inspect' || !plan.align) parts.push(skills[plan.skill].label);
  if (plan.skill !== 'inspect') parts.push('突出度 ' + plan.minProminencePct + '%', '峰距 ' + plan.minDistance);
  return parts.join(' · ');
}

export default function AssistantControls({ initialMode }: { initialMode: 'rules' | 'ollama' }) {
  const { plan, pending, configure, planning, propose, cancelPlanning, receipt } = useAnalysisStore();
  const smart = hasAgentService();
  const [mode, setMode] = useState<PlannerRoute | 'edit' | 'smart'>(smart ? 'smart' : 'rules');
  const [alternative, setAlternative] = useState<'auto' | 'rules'>();
  const [instruction, setInstruction] = useState('');
  const [approved, setApproved] = useState(false);
  const host = configuredCloudHost();
  const cloudModel = configuredCloudModel();
  const completions = mode === 'edit' ? [] : goalCompletions(instruction);
  const missingGoal = completions.length > 0;
  const preview = mode === 'cloud' && instruction.trim() ? cloudIntent(instruction.trim()) : undefined;
  const examples = mode === 'edit' ? ['改为当前视口，取消对齐', '突出度 8%，峰距 0.2'] : ['先对齐再积分并汇总', '在当前视口识别峰'];
  function updateText(value: string) {
    setInstruction(value);
    setApproved(false);
    setAlternative(undefined);
    setMessage('');
    setError('');
  }
  const [methods, setMethods] = useState<Awaited<ReturnType<typeof loadMethods>>>([]);
  const [selected, select] = useState(0);
  const [action, setAction] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const chosen = methods.find(item => item.id === selected);
  useEffect(() => {
    if (pending) {
      setMessage('');
      setError('');
    }
  }, [pending]);
  useEffect(() => cancelPlanning, [cancelPlanning]);

  async function request(name: string, fn: () => Promise<string>) {
    setAction(name);
    setMessage('');
    setError('');
    try {
      setMessage(await fn());
    } catch (err) {
      if (err instanceof RouteAdvice && name === 'generate') {
        setApproved(false);
        if (err.route === 'cloud' && host && cloudModel) {
          setMode('cloud');
          setMessage(err.message);
        } else {
          setAlternative(initialMode === 'ollama' && err.route !== 'rules' ? 'auto' : 'rules');
          setError(err.message);
        }
        return;
      }
      if (name === 'generate' && mode === 'cloud') setAlternative(initialMode === 'ollama' ? 'auto' : 'rules');
      setError(err instanceof Error ? err.message : '请求失败。');
    } finally {
      setAction('');
    }
  }

  async function generate() {
    if (mode === 'edit') {
      configure(refinePlan(plan, instruction));
      return '已在本机修订计划，未指定的参数保持不变。';
    }
    const text = instruction.trim();
    let task: AssistantRequest;
    if (mode === 'cloud') {
      if (!preview?.ok || !host || !cloudModel || !approved) throw new Error('请先核对并确认本次发送。');
      task = { mode, instruction: text, approval: { host, model: cloudModel, intent: preview.intent } };
      setApproved(false);
    } else task = { mode, instruction: text };
    if (!await propose(task)) return '已取消规划，未载入新计划。';
    setAlternative(undefined);
    return (mode === 'smart' ? '本机规则' : plannerLabels[mode]) + '已填入计划，请核对后点击运行分析。';
  }

  return (
    <div className="flex flex-col min-w-0 gap-2 rounded-lg bg-surface-raised border border-line p-2.5">
      <fieldset disabled={!!action || pending} className="flex flex-col min-w-0 gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 font-medium text-ink"><Sparkles size={14} className="text-accent-strong" />本机助手</span>
          <select aria-label="解析模式" className="border border-line-strong rounded-md p-1 bg-surface-raised"
            value={mode} onChange={e => {
              const value = e.target.value;
              if (value === 'smart' || value === 'rules' || value === 'auto' || value === 'ollama' || value === 'cloud' || value === 'edit') {
                setMode(value);
                updateText(value === 'edit' || mode === 'edit' ? '' : instruction);
              }
            }}>
            {smart && <option value="smart">智能推荐</option>}
            {initialMode === 'ollama' && <option value="auto">本机自动</option>}
            <option value="rules">规则模式</option>
            <option value="ollama" disabled={initialMode !== 'ollama'}>Ollama{initialMode !== 'ollama' && '（未配置）'}</option>
            <option value="cloud" disabled={!host}>云端 API{!host && '（未配置）'}</option>
            <option value="edit">修订当前计划</option>
          </select>
        </div>
        <textarea aria-label="分析指令" rows={2} maxLength={300} value={instruction}
          onChange={e => updateText(e.target.value)}
          placeholder={mode === 'edit' ? '例如，改为全程，取消对齐' : '例如，全程积分并汇总，最小突出度 5%'}
          className="w-full border border-line-strong rounded-md p-2 resize-y text-ink" />
        {missingGoal ? <div role="group" aria-label="补全分析目标"
          className="rounded-md border border-line bg-surface p-2 space-y-2">
          <p className="font-medium text-ink">希望得到什么结果？</p>
          <p>选择目标只会补全指令，保留已填的范围和参数。</p>
          <div className="flex flex-wrap gap-1.5">
            {completions.map(({ label, text }) => (
              <button type="button" key={label}
                className="rounded-md border border-line-strong text-accent-ink px-2 py-1 hover:bg-accent-subtle"
                onClick={() => updateText(text)}>{label}</button>
            ))}
          </div>
        </div> : <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {examples.map(example => (
            <button key={example} className="text-accent-ink hover:underline"
              onClick={() => updateText(example)}>{example}</button>
          ))}
        </div>}
        {mode === 'cloud' ? (
          <div className="space-y-2 rounded-md bg-surface border border-line p-2">
            <p className="break-all">发送至 {host} · 可能计费</p>
            {cloudModel && <p className="break-all text-ink font-medium">模型 {cloudModel}</p>}
            {missingGoal ? <p>补全指令后再核对外发内容。</p>
              : !preview ? <p>输入操作指令后可预览外发内容。</p> : !preview.ok
              ? <p role="alert" className="text-danger-ink">{preview.error}</p>
              : <>
                <p aria-label="外发意图" className="text-ink">{preview.intent}</p>
                <p>仅发送以上意图和固定工具定义。参数数值、曲线和结果留在本机。</p>
                <label className="flex gap-1.5 items-start">
                  <input type="checkbox" checked={approved} onChange={e => setApproved(e.target.checked)} />
                  确认本次云端调用
                </label>
              </>}
          </div>
        ) : mode === 'smart' ? <p>简单任务用本机规则。复杂指令优先推荐云端，确认前不会外发。</p>
          : mode === 'auto' ? <p>规则能完整解析时立即返回，其余需求由本机模型处理。</p>
          : mode === 'edit' ? <p>本机修订，保留其余设置。修改项请用逗号分隔。</p>
          : <p>只向本机发送指令。请勿输入文件名和批次号。</p>}
        <button className="rounded-md border border-accent text-accent-ink py-1.5 hover:bg-accent-subtle disabled:opacity-50"
          disabled={!instruction.trim() || missingGoal || (mode === 'cloud' && (!preview?.ok || !approved))}
          onClick={() => request('generate', generate)}>
          {action === 'generate' ? '规划中…' : mode === 'edit' ? '应用修改' : mode === 'cloud' ? '发送并生成计划' : '生成计划'}
        </button>
        <div className="flex justify-between items-center gap-2 pt-2 border-t border-line">
          <button className="flex gap-1 items-center hover:underline disabled:opacity-50" disabled={!isAnalysisPlan(plan)}
            onClick={() => request('save', async () => {
              const method = await saveMethod(plan);
              setMethods([method, ...methods.filter(m => m.id !== method.id)]);
              select(method.id);
              return '方法 #' + method.id + ' 已保存，仅包含分析参数。';
            })}><Bookmark size={13} />保存当前方法</button>
          <button className="text-accent-ink hover:underline" onClick={() => request('list', async () => {
            const saved = await loadMethods();
            setMethods(saved);
            select(saved[0]?.id ?? 0);
            return saved.length ? '' : '尚未保存方法。';
          })}>查看方法库</button>
        </div>
        {chosen && <>
          <select aria-label="已存方法" value={selected} className="w-full bg-surface border border-line rounded-md py-1.5"
            onChange={e => select(Number(e.target.value))}>
            {methods.map(m => <option key={m.id} value={m.id}>#{m.id} {describe(m.plan)}</option>)}
          </select>
          <div className="flex gap-3 justify-end">
            <button className="text-accent-ink" onClick={() => {
              configure(chosen.plan);
              setMessage('方法已载入，请核对参数后运行。');
              setError('');
            }}>载入方法</button>
            <button className="text-danger-ink" onClick={() => {
              if (!window.confirm('删除方法 #' + chosen.id + '？')) return;
              request('delete', async () => {
                await removeMethod(chosen.id);
                const rest = methods.filter(m => m.id !== chosen.id);
                setMethods(rest);
                select(rest[0]?.id ?? 0);
                return '方法已删除。';
              });
            }}>删除方法</button>
          </div>
        </>}
      </fieldset>
      {planning && <button onClick={cancelPlanning} className="text-accent-ink hover:underline">取消规划</button>}
      {receipt && <div className="tabular-nums text-ink-muted leading-relaxed" aria-label="规划记录">
        当前计划来自{plannerLabels[receipt.mode]} · {receipt.durationMs} ms
        {receipt.attempts > 1 && ' · 已重试 ' + (receipt.attempts - 1) + ' 次'}
        {receipt.usage && <div>输入 {receipt.usage.input} · 输出 {receipt.usage.output} tokens
          {receipt.costUsd !== undefined && ' · 估算 $' + receipt.costUsd.toPrecision(3)}</div>}
      </div>}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert" className="text-danger-ink">{error}</p>}
      {alternative && <button className="text-accent-ink text-left hover:underline" onClick={() => {
        setMode(alternative);
        updateText(instruction);
      }}>切换到{plannerLabels[alternative]}（仍需生成计划）</button>}
    </div>
  );
}
