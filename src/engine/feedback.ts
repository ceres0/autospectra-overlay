import type { AnalysisPlan } from '../types/analysis.ts';
import type { AnalysisResult } from './analysis.ts';

export interface Recommendation {
  reason: string;
  label: string;
  plan: AnalysisPlan;
}

/** Deterministic, one-step edits. No network calls or automatic retries.
 * Never propose another alignment when responding to a failed measurement. */
export function recommend(
  plan: AnalysisPlan, result: AnalysisResult, lengths: number[],
): Recommendation | undefined {
  const rows = result.rows;
  const short = rows.filter((row, i) => row.failedAt === 'detect' && row.pointCount < 3 && lengths[i] >= 3);
  if (plan.scope === 'viewport' && short.length) return {
    reason: short.length + ' 条曲线在当前视口不足 3 点。可沿用现有横移检查全程信号。',
    label: '改用全程，不再对齐', plan: { ...plan, scope: 'full', align: false },
  };
  const missed = rows.filter(row => row.alignment === 'skipped' && !row.error);
  if (plan.align && missed.length) return {
    reason: missed.length + ' 条曲线无法匹配参考峰，已保留原横移。请检查参考曲线和范围。',
    label: '沿用现有横移', plan: { ...plan, align: false },
  };
  const empty = rows.filter(row => !row.error && !row.peaks.length);
  if (plan.skill !== 'inspect' && empty.length && plan.minProminencePct > 0) {
    const value = Number((plan.minProminencePct / 2).toPrecision(6));
    return {
      reason: empty.length + ' 条曲线未检出峰。降低突出度可能引入噪声峰，请复核基线。',
      label: '突出度改为 ' + value + '%，不再对齐',
      plan: { ...plan, align: false, minProminencePct: value },
    };
  }
  return;
}
