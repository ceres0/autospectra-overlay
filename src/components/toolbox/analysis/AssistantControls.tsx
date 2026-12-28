import { useEffect, useState } from 'react';
import { Bookmark, Sparkles } from 'lucide-react';
import { loadMethods, removeMethod, saveMethod, type PlannerMode } from '@/lib/assistant';
import { isAnalysisPlan, skills, type AnalysisPlan } from '@/types/analysis';
import { useAnalysisStore } from '@/store/analysisStore';

function describe(plan: AnalysisPlan) {
  const parts = [plan.scope === 'full' ? '全程' : '视口'];
  if (plan.align) parts.push('对齐');
  if (plan.skill !== 'inspect' || !plan.align) parts.push(skills[plan.skill].label);
  if (plan.skill !== 'inspect') parts.push('突出度 ' + plan.minProminencePct + '%', '峰距 ' + plan.minDistance);
  return parts.join(' · ');
}

export default function AssistantControls({ initialMode }: { initialMode: PlannerMode }) {
  const { plan, pending, configure, planning, propose, cancelPlanning } = useAnalysisStore();
  const [mode, setMode] = useState(initialMode);
  const [instruction, setInstruction] = useState('');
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
      setError(err instanceof Error ? err.message : '请求失败。');
    } finally {
      setAction('');
    }
  }

  async function generate() {
    if (!await propose(instruction.trim(), mode)) return '已取消规划，未载入新计划。';
    return (mode === 'rules' ? '规则' : '本机模型') + '已填入计划，请核对后点击运行分析。';
  }

  return (
    <div className="flex flex-col min-w-0 gap-2 rounded-lg bg-surface-raised border border-line p-2.5">
      <fieldset disabled={!!action || pending} className="flex flex-col min-w-0 gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 font-medium text-ink"><Sparkles size={14} className="text-accent-strong" />本机助手</span>
          <select aria-label="解析模式" className="border border-line-strong rounded-md p-1 bg-surface-raised"
            value={mode} onChange={e => {
              setMode(e.target.value === 'rules' ? 'rules' : 'ollama');
              setMessage(''); setError('');
            }}>
            <option value="rules">规则模式</option>
            <option value="ollama" disabled={initialMode !== 'ollama'}>Ollama{initialMode !== 'ollama' && '（未配置）'}</option>
          </select>
        </div>
        <textarea aria-label="分析指令" rows={2} maxLength={300} value={instruction}
          onChange={e => { setInstruction(e.target.value); setMessage(''); setError(''); }}
          placeholder="例如，全程积分并汇总，最小突出度 5%" className="w-full border border-line-strong rounded-md p-2 resize-y text-ink" />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {['先对齐再积分并汇总', '在当前视口识别峰'].map(example => (
            <button key={example} className="text-accent-ink hover:underline"
              onClick={() => { setInstruction(example); setMessage(''); setError(''); }}>{example}</button>
          ))}
        </div>
        <p>只向本机发送指令。请勿输入文件名和批次号。</p>
        <button className="rounded-md border border-accent text-accent-ink py-1.5 hover:bg-accent-subtle disabled:opacity-50"
          disabled={!instruction.trim()} onClick={() => request('generate', generate)}>
          {action === 'generate' ? '规划中…' : '生成计划'}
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
      {message && <p role="status">{message}</p>}
      {error && <p role="alert" className="text-danger-ink">{error}</p>}
    </div>
  );
}
