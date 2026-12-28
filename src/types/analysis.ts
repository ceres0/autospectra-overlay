// Shared by the browser, worker and optional local planner. No application state here.
export interface AnalysisPlan {
  skill: 'inspect' | 'detect' | 'integrate' | 'report';
  align: boolean;
  scope: 'full' | 'viewport';
  minProminencePct: number;
  minDistance: number;
}

export const defaultPlan: AnalysisPlan = {
  skill: 'report', align: false, scope: 'full', minProminencePct: 5, minDistance: 0,
};

export const toolLabels = {
  read: '读取可见曲线',
  align: '最大峰对齐',
  detect: '识别峰',
  integrate: '计算面积',
  summarize: '汇总结果',
};

export function planSteps(plan: AnalysisPlan) {
  const steps: (keyof typeof toolLabels)[] = ['read'];
  if (plan.align) steps.push('align');
  if (plan.skill !== 'inspect') steps.push('detect');
  if (plan.skill === 'integrate' || plan.skill === 'report') steps.push('integrate');
  if (plan.skill === 'report') steps.push('summarize');
  return steps;
}

export function isAnalysisPlan(value: unknown): value is AnalysisPlan {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.keys(value).length === Object.keys(defaultPlan).length
    && 'skill' in value && (value.skill === 'inspect' || value.skill === 'detect'
      || value.skill === 'integrate' || value.skill === 'report')
    && 'align' in value && typeof value.align === 'boolean'
    && 'scope' in value && (value.scope === 'full' || value.scope === 'viewport')
    && 'minProminencePct' in value && typeof value.minProminencePct === 'number'
    && value.minProminencePct >= 0 && value.minProminencePct <= 100
    && 'minDistance' in value && typeof value.minDistance === 'number'
    && Number.isFinite(value.minDistance) && value.minDistance >= 0;
}
