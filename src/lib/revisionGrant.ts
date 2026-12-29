import type { AnalysisPlan } from '@/types/analysis';
import type { RecoveryOptions, RevisionGrant } from './agentTasks';

export interface GrantDraft {
  active: boolean;
  expand: boolean;
  threshold: boolean;
  shift: boolean;
  floor: string;
  delta: string;
}

export const noGrant: GrantDraft = { active: false, expand: false, threshold: false, shift: false, floor: '', delta: '' };

type Check = { status: 'manual' } | { status: 'invalid'; message: string } | { status: 'ready'; grant: RevisionGrant };

export function checkGrant(draft: GrantDraft, prefs: RecoveryOptions, plan: AnalysisPlan): Check {
  const fail = (message: string): Check => ({ status: 'invalid', message });
  if (!draft.active) return prefs.maxChanges <= 2 ? { status: 'manual' } : fail('逐项确认最多修订两次。');
  if (plan.skill === 'inspect' || !Number.isInteger(prefs.maxChanges) || prefs.maxChanges < 1 || prefs.maxChanges > 3) {
    return fail('请选择可修订的分析任务及 1 至 3 次修订。');
  }
  if (!draft.expand && !draft.threshold && !draft.shift) return fail('请至少选择一项允许自动执行的操作。');
  if (draft.expand && (prefs.lockScope || plan.scope !== 'viewport')) return fail('只能为未锁定的当前视口授权扩大范围。');
  const floor = draft.threshold && draft.floor.trim() ? Number(draft.floor) : null;
  if (draft.threshold && (prefs.lockThreshold || floor === null || !Number.isFinite(floor)
    || floor < 0 || floor >= plan.minProminencePct)) return fail('请填写非负且低于当前突出度的下限。');
  const delta = draft.shift && draft.delta.trim() ? Number(draft.delta) : null;
  if (draft.shift && (prefs.lockAlignment || !plan.align || delta === null || !Number.isFinite(delta) || delta <= 0)) {
    return fail('请启用对齐并填写大于零的最大位移改变量。');
  }
  return {
    status: 'ready',
    grant: { confirmed: true, resolveAll: true, expandToFull: draft.expand, minProminencePct: floor, maxShiftDelta: delta },
  };
}

export function grantSummary(g: RevisionGrant, max: number) {
  const scope: string[] = [];
  if (g.expandToFull) scope.push('视口可扩大到全程');
  if (g.minProminencePct != null) scope.push('突出度不低于 ' + g.minProminencePct + '%');
  if (g.maxShiftDelta != null) scope.push('位移改变量不超过 ' + g.maxShiftDelta);
  return scope.join('、') + '。最多修订 ' + max + ' 次，每项一次。';
}
