import { runAnalysis, type AnalysisInput, type AnalysisResult } from './analysis.ts';
import type { AnalysisPlan } from '@/types/analysis';
import type { Peak, IntegratedPeak } from './peaks';

export interface Reproduction {
  input: AnalysisInput;
  plan: AnalysisPlan;
  measured: AnalysisResult;
}

export type ReproductionResult =
  | { ok: true; curves: number; peaks: number }
  | { ok: false; issue: 'shape' | 'range' | 'peaks' | 'area' | 'summary' | 'measurement' | 'control'; index?: number };

function close(a: number | undefined, b: number | undefined) {
  if (a === undefined || b === undefined) return a === b;
  return Number.isFinite(a) && Number.isFinite(b)
    && Math.abs(a - b) <= 1e-8 * Math.max(1, Math.abs(a), Math.abs(b));
}

function areaMatches(a: Peak | IntegratedPeak, b: Peak | IntegratedPeak) {
  if ('area' in a && 'area' in b) return close(a.area, b.area) && close(a.areaPct, b.areaPct);
  return !('area' in a) && !('area' in b);
}

/** Recreate measurements in the independent browser implementation.
 * Correlation uses the already approved transform. It is not estimated a second time. */
export function reproduce({ input, plan, measured }: Reproduction): ReproductionResult {
  if (!input.curves.length || input.curves.length !== measured.rows.length ||
    plan.skill !== input.plan.skill || plan.align !== input.plan.align || plan.minDistance !== input.plan.minDistance ||
    plan.minProminencePct > input.plan.minProminencePct || (plan.scope === 'viewport' && input.plan.scope !== 'viewport')) {
    return { ok: false, issue: 'shape' };
  }
  const correlated = measured.serviceStrategy === 'correlation';
  if (correlated && !plan.align) return { ok: false, issue: 'shape' };
  const curves = input.curves.map((source, i) => {
    const row = measured.rows[i];
    if (correlated && !source.locked && i < input.curves.length - 1 && row.alignment === 'aligned') {
      return { ...source, xOffset: row.xOffset };
    }
    return source;
  });
  const local = runAnalysis({ ...input, curves, plan: { ...plan, align: !correlated && plan.align } });
  for (const [index, expected] of local.rows.entries()) {
    const result = measured.rows[index];
    if (result.id !== expected.id || Boolean(result.error) !== Boolean(expected.error)) {
      return { ok: false, issue: 'shape', index };
    }
    if (result.pointCount !== expected.pointCount || !close(result.xOffset, expected.xOffset)) {
      return { ok: false, issue: 'range', index };
    }
    if (result.peaks.length !== expected.peaks.length) return { ok: false, issue: 'peaks', index };
    for (const [k, peak] of result.peaks.entries()) {
      const reference = expected.peaks[k];
      if (peak.left !== reference.left || peak.apex !== reference.apex || peak.right !== reference.right ||
        !close(peak.height, reference.height) || !close(peak.prominence, reference.prominence)) {
        return { ok: false, issue: 'peaks', index };
      }
      if (!areaMatches(peak, reference)) return { ok: false, issue: 'area', index };
    }
    if (!close(result.totalArea, expected.totalArea)) return { ok: false, issue: 'area', index };
  }
  if (local.summary?.peakCount !== measured.summary?.peakCount || local.summary?.empty !== measured.summary?.empty ||
    local.summary?.failures !== measured.summary?.failures) return { ok: false, issue: 'summary' };
  if (plan.minProminencePct < input.plan.minProminencePct) {
    // Control and final result use exactly the same region and offsets.
    const controls = runAnalysis({ viewport: input.viewport,
      curves: curves.map((c, i) => ({ ...c, xOffset: local.rows[i].xOffset })),
      plan: { ...plan, align: false, minProminencePct: input.plan.minProminencePct } });
    for (const [index, before] of controls.rows.entries()) {
      const after = local.rows[index];
      if (before.error && after.error) continue;
      const preserved = before.peaks.length === after.peaks.length && before.peaks.every((p, i) =>
        p.left === after.peaks[i].left && p.apex === after.peaks[i].apex && p.right === after.peaks[i].right);
      if (before.error || (before.peaks.length ? !preserved : after.peaks.length !== 1)) {
        return { ok: false, issue: 'control', index };
      }
    }
  }
  return { ok: true, curves: curves.length, peaks: local.rows.reduce((total, row) => total + row.peaks.length, 0) };
}
