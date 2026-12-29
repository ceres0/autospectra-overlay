import { useState } from 'react';
import { Download, ShieldCheck, TriangleAlert } from 'lucide-react';
import { saveFile } from '@/lib/platform';
import { taskCheckReport } from '@/lib/taskChecks';
import type { TaskView, MeasurementCheck } from '@/lib/agentTasks';

const verdict = {
  blocked: '未通过', passed: '通过', deferred: '暂缓降阈值', adjusted: '已调整建议',
};
const cause = {
  extra: '原有峰表会新增峰', changed: '峰表不一致', ambiguous: '多个候选峰', missing: '未恢复目标峰',
  integral: '定量结果不一致', alignment: '位移或匹配质量异常', limits: '位移超出授权', unavailable: '缺少有效采样',
};
const fmt = (n: number) => Number(n.toPrecision(7)).toString();

function Check({ item, applied, superseded }: { item: MeasurementCheck; applied: boolean; superseded: boolean }) {
  const [open, setOpen] = useState(item.outcome !== 'passed' && !superseded);
  const color = item.outcome === 'blocked' ? 'text-danger-ink' : 'text-accent-ink';
  return <details className="border-t border-line py-1" open={open} onToggle={e => setOpen(e.currentTarget.open)}>
    <summary className={'cursor-pointer font-medium ' + color}>
      {item.kind === 'threshold' ? '第 ' + (item.cycle + 1) + ' 轮阈值预检' : '最终测量核验'} · {superseded ? '本轮未采用' : verdict[item.outcome]}
    </summary>
    <div className="pt-1 space-y-1">
      <p>{item.reason}</p>
      {applied && <p>本轮已按核验值重测。</p>}
      {superseded && <p>本轮先执行其他操作，后续使用新的观测重新检查。</p>}
      {item.proposedPct != null && <p className="font-medium text-ink tabular-nums">
        原建议 {fmt(item.proposedPct)}%{item.chosenPct != null && ' → 核验值 ' + fmt(item.chosenPct) + '%'}
      </p>}
      {item.ceilingPct != null && <p>弱峰可检出上限 {fmt(item.ceilingPct)}%</p>}
      {Boolean(item.findings?.length) && <div className="max-h-52 overflow-auto space-y-1">
        {item.findings?.map(f => <div key={f.index} className="rounded border border-line p-1.5 bg-surface">
          <p className="font-medium text-ink">曲线 {f.index + 1} · {cause[f.code]}</p>
          <p className="tabular-nums">{item.kind === 'threshold' ? '试算' : '对照'}峰数 {f.originalCount} → {f.candidateCount}
            {f.extraProminencePct != null && ' · 新增峰最高突出度 ' + fmt(f.extraProminencePct) + '%'}</p>
          {f.originalArea != null && f.candidateArea != null && <p className="tabular-nums">
            {item.kind === 'threshold' ? '试算面积' : '对照面积'} {fmt(f.originalArea)} → {fmt(f.candidateArea)}
          </p>}
        </div>)}
      </div>}
    </div>
  </details>;
}

export default function MeasurementChecks({ task }: { task: TaskView }) {
  const [status, setStatus] = useState('');
  if (!task.grant || !task.verification?.length) return null;
  const blocked = task.verification.some(c => c.cycle === task.replans && c.outcome === 'blocked');
  const Icon = blocked ? TriangleAlert : ShieldCheck;
  const save = async () => {
    try {
      const filename = 'autospectra-checks.json';
      if (await saveFile(taskCheckReport(task), filename, { defaultPath: filename })) setStatus('已下载本机核验记录。');
    } catch { setStatus('未能保存，请重试。'); }
  };
  return <div aria-label="测量核验记录" className="rounded-md border border-line px-2 py-1.5 space-y-1">
    <p className="flex items-center gap-1 font-medium text-ink"><Icon size={13} /> 测量核验</p>
    {task.verification.map(c => {
      const applied = task.automatic?.find(entry => entry.cycle === c.cycle + 1);
      return <Check key={c.cycle + c.kind} item={c}
        applied={c.kind === 'threshold' && applied?.kind === 'lower_threshold'}
        superseded={c.kind === 'threshold' && c.outcome === 'adjusted' && !!applied && applied.kind !== 'lower_threshold'}/>;
    })}
    {blocked && <p className="text-ink">请检查受影响曲线，必要时分批测量。预检的试算值不计入结果。</p>}
    <button type="button" className="flex items-center gap-1 text-accent-ink hover:underline" onClick={save}>
      <Download size={12} /> 下载核验记录
    </button>
    {status && <p>{status}</p>}
  </div>;
}
