// Shared by the browser, worker and local planner. Only named capabilities are callable.
export const toolLabels = {
  read: '读取可见曲线',
  align: '最大峰对齐',
  detect: '识别峰',
  integrate: '计算面积',
  summarize: '汇总结果',
};
export type ToolId = keyof typeof toolLabels;

interface Skill {
  label: string;
  steps: Exclude<ToolId, 'read' | 'align'>[];
}

export const skills = {
  inspect: { label: '读取概况', steps: [] },
  detect: { label: '仅识别峰', steps: ['detect'] },
  integrate: { label: '逐峰积分', steps: ['detect', 'integrate'] },
  report: { label: '积分与汇总', steps: ['detect', 'integrate', 'summarize'] },
} satisfies Record<string, Skill>;

export interface AnalysisPlan {
  skill: keyof typeof skills;
  align: boolean;
  scope: 'full' | 'viewport';
  minProminencePct: number;
  minDistance: number;
}

export const defaultPlan: AnalysisPlan = {
  skill: 'report', align: false, scope: 'full', minProminencePct: 5, minDistance: 0,
};

export function planSteps(plan: AnalysisPlan): ToolId[] {
  const steps: ToolId[] = ['read'];
  if (plan.align) steps.push('align');
  return steps.concat(skills[plan.skill].steps);
}

export function isSkill(value: unknown): value is AnalysisPlan['skill'] {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(skills, value);
}

export function isAnalysisPlan(value: unknown): value is AnalysisPlan {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.keys(value).length === Object.keys(defaultPlan).length
    && 'skill' in value && isSkill(value.skill)
    && 'align' in value && typeof value.align === 'boolean'
    && 'scope' in value && (value.scope === 'full' || value.scope === 'viewport')
    && 'minProminencePct' in value && typeof value.minProminencePct === 'number'
    && value.minProminencePct >= 0 && value.minProminencePct <= 100
    && 'minDistance' in value && typeof value.minDistance === 'number'
    && Number.isFinite(value.minDistance) && value.minDistance >= 0;
}
