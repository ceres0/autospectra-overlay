import { lazy, Suspense } from 'react';
import { useCurveStore, useUiStore } from '@/store';
import { useAnalysisStore } from '@/store/analysisStore';
import { defaultPlan, isAnalysisPlan, isSkill, planSteps, skills, toolLabels } from '@/types/analysis';
import PeakReview, { fmt } from './PeakReview';
import { assistantMode, hasAgentService } from '@/lib/assistant';
import AssistantControls from './AssistantControls';

const TargetedAnalysis = lazy(() => import('./TargetedAnalysis'));
const ReferenceEvaluation = lazy(() => import('./ReferenceEvaluation'));
const AgentTasks = lazy(() => import('./AgentTasks'));

const field = 'mt-1 w-full bg-surface-raised border border-line-strong rounded-md px-2 py-1.5 text-ink tabular-nums';

export default function PeakAnalysisPanel() {
  const { plan, configure, pending, planning, progress, error, result, run, cancel, workspaceRevision } = useAnalysisStore();
  const count = useCurveStore(s => s.stagingOrder.filter(id => s.visibleCurves[id] && s.curves[id]).length);
  const range = useUiStore(s => s.xRange);
  const invalid: boolean = !isAnalysisPlan(plan);
  const needsReference = plan.align && count < 2;
  const mode = assistantMode();

  return (
    <div className="flex flex-col gap-3 pt-1 text-xs text-ink-muted">
      <div className="flex justify-between items-center">
        <span>可见曲线 · {count} 条</span>
        <span className="text-ink-muted">原始信号</span>
      </div>
      {mode && <AssistantControls initialMode={mode} key={workspaceRevision} />}
      <fieldset disabled={pending} className="grid grid-cols-2 gap-2 min-w-0">
        <label>分析任务
          <select className={field} value={plan.skill} onChange={({ target: { value } }) => {
            if (isSkill(value)) {
              configure({ ...(invalid ? { ...defaultPlan, scope: plan.scope, align: plan.align } : plan), skill: value });
            }
          }}>
            {Object.entries(skills).map(([id, skill]) => <option key={id} value={id}>{skill.label}</option>)}
          </select>
        </label>
        <label>分析范围
          <select className={field} value={plan.scope} onChange={e =>
            configure({ ...plan, scope: e.target.value === 'full' ? 'full' : 'viewport' })}>
            <option value="full">全程</option>
            <option value="viewport">当前视口</option>
          </select>
        </label>
        {plan.skill !== 'inspect' && <>
          <label>最小突出度 (%)
            <input className={field} type="number" min="0" max="100" step="any"
              value={Number.isFinite(plan.minProminencePct) ? plan.minProminencePct : ''}
              onChange={e => configure({ ...plan, minProminencePct: e.target.valueAsNumber })} />
          </label>
          <label>最小峰距 (X)
            <input className={field} type="number" min="0" step="any"
              value={Number.isFinite(plan.minDistance) ? plan.minDistance : ''}
              onChange={e => configure({ ...plan, minDistance: e.target.valueAsNumber })} />
          </label>
        </>}
        <label className="col-span-2 flex gap-1.5 items-center mt-1">
          <input type="checkbox" checked={plan.align} className="accent-accent-strong"
            onChange={e => configure({ ...plan, align: e.target.checked })} />
          先按最大峰对齐（会更新横移，可撤销）
        </label>
      </fieldset>
      <div className="leading-relaxed">
        {plan.scope === 'viewport' && <p>视口 {fmt(range[0])} 至 {fmt(range[1])}</p>}
        {plan.skill !== 'inspect' && <p>突出度按范围内信号极差计算。仅识别正峰。</p>}
        {(plan.skill === 'integrate' || plan.skill === 'report') && <p>谷间直线基线 · 梯形积分 · 原始 X 单位</p>}
        {plan.align && <p>以末条可见曲线为基准，跳过锁定曲线。</p>}
      </div>
      <div className="flex flex-col gap-1.5">
        <p aria-label="执行计划" className="leading-relaxed">{planSteps(plan).map(step => toolLabels[step]).join(' → ')}</p>
        {pending && progress && (
          <div role="status" className="space-y-1 tabular-nums">
            <p>第 {progress.step}/{progress.steps} 步 · {toolLabels[progress.tool]} · {progress.processed}/{progress.total} 条</p>
            <progress aria-label="分析进度" max={progress.steps} className="w-full h-1.5 accent-accent-strong"
              value={progress.step - 1 + progress.processed / progress.total} />
          </div>
        )}
        {!count ? <p>请在左侧勾选曲线加入叠图区。</p>
          : needsReference ? <p>对齐至少需要两条可见曲线。</p>
            : invalid && <p role="alert" className="text-danger-ink">突出度应为 0–100%，最小峰距应为非负数。</p>}
        <button className="rounded-md bg-accent-strong py-2 font-medium text-white disabled:bg-line-strong disabled:text-ink-muted"
          disabled={planning || !count || invalid || needsReference} onClick={pending ? cancel : run}>
          {pending ? '取消分析' : result ? '重新分析' : '运行分析'}
        </button>
        {error && <p role="alert" className="text-danger-ink">{error}</p>}
      </div>
      {hasAgentService() && <Suspense fallback={<p>正在载入本机闭环工具…</p>}><AgentTasks /></Suspense>}
      {result && <PeakReview />}
      <Suspense fallback={null}><TargetedAnalysis /></Suspense>
      <Suspense fallback={null}><ReferenceEvaluation /></Suspense>
    </div>
  );
}
