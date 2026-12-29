import type { AnalysisPlan } from '@/types/analysis';
import type { TaskView } from './agentTasks';

function samePlan(a: AnalysisPlan, b: AnalysisPlan) {
  return a.align === b.align && a.skill === b.skill && a.scope === b.scope &&
    a.minDistance === b.minDistance && a.minProminencePct === b.minProminencePct;
}

export function blockedResult(task: TaskView): boolean {
  return Boolean(task.verification?.some(c => c.kind === 'final' && c.outcome === 'blocked'));
}

export function checkRevisionHistory(task: TaskView) {
  if (!task.grant) {
    if (task.automatic?.length || task.verification?.length) throw new Error('修订记录缺少对应授权，未载入。');
    return;
  }
  if (blockedResult(task)) throw new Error('终态核验未通过，无法载入。请检查本次任务的核验记录。');
  const { grant, recovery, snapshots, initialPlan } = task;
  const changes = task.automatic ?? [];
  const seen = new Set<string>();
  const fail = () => { throw new Error('修订记录与本任务授权不一致，未载入。'); };
  if (!recovery || !snapshots.length || snapshots.length !== changes.length + 1 ||
    task.replans !== changes.length || changes.length > recovery.maxChanges ||
    !samePlan(snapshots[0].plan, initialPlan) || snapshots[0].strategy !== 'maximum') return fail();
  for (const [i, step] of changes.entries()) {
    const before = snapshots[i];
    const next = snapshots[i + 1];
    const allowed = { ...before.plan };
    let strategy = before.strategy;
    if (step.cycle !== i + 1 || seen.has(step.kind) || !samePlan(step.before, before.plan)) return fail();
    seen.add(step.kind);
    if (step.kind === 'expand_scope') {
      if (!grant.expandToFull || recovery.lockScope || allowed.scope !== 'viewport') return fail();
      allowed.scope = 'full';
    } else if (step.kind === 'lower_threshold') {
      const n = step.after.minProminencePct;
      if (grant.minProminencePct == null || recovery.lockThreshold || n < grant.minProminencePct ||
        n <= 0 || n >= allowed.minProminencePct) return fail();
      allowed.minProminencePct = n;
    } else {
      if (!allowed.align || grant.maxShiftDelta == null || recovery.lockAlignment) return fail();
      strategy = 'correlation';
    }
    if (!samePlan(allowed, step.after) || !samePlan(allowed, next.plan) || strategy !== step.strategy ||
      strategy !== next.strategy || before.measurement.rows.length !== next.measurement.rows.length) return fail();
    for (const [index, row] of next.measurement.rows.entries()) {
      const delta = row.xOffset - before.measurement.rows[index].xOffset;
      const total = row.xOffset - snapshots[0].measurement.rows[index].xOffset;
      const cap = recovery.lockAlignment ? 0 : grant.maxShiftDelta ?? 0;
      if (Math.abs(delta) > cap || Math.abs(total) > cap ||
        Math.abs((step.offsetDeltas[String(index)] ?? 0) - delta) > 1e-8) return fail();
    }
  }
}

// Export only numeric measurements, known enumerations and ordinals. Never copy
// the task envelope, input samples, identifiers, prompt, messages or provider URL.
export function taskCheckReport(task: TaskView) {
  const report = {
    format: 'autospectra-measurement-checks-1',
    status: task.status, steps: task.steps, retries: task.retries, revisions: task.replans, policy: task.policy,
    authorization: task.grant && task.recovery ? {
      expandToFull: task.grant.expandToFull,
      minProminencePct: task.grant.minProminencePct, maxShiftDelta: task.grant.maxShiftDelta,
      maxChanges: task.recovery.maxChanges, lockScope: task.recovery.lockScope,
      lockThreshold: task.recovery.lockThreshold, lockAlignment: task.recovery.lockAlignment,
    } : null,
    verification: task.verification?.map(c => ({
      cycle: c.cycle, kind: c.kind, outcome: c.outcome, proposedPct: c.proposedPct, chosenPct: c.chosenPct,
      appliedThreshold: c.kind === 'threshold' && task.automatic?.some(x =>
        x.cycle === c.cycle + 1 && x.kind === 'lower_threshold') === true,
      ceilingPct: c.ceilingPct, protectedRows: c.protectedRows, checks: c.checks,
      findings: c.findings?.map(f => ({ curve: f.index + 1, code: f.code, originalCount: f.originalCount,
        candidateCount: f.candidateCount, originalArea: f.originalArea, candidateArea: f.candidateArea,
        extraProminencePct: f.extraProminencePct })),
    })),
    decisions: task.routing?.map(r => ({ cycle: r.cycle, source: r.source, selected: r.selected })),
    measurements: task.snapshots.map((s, cycle) => ({
      cycle, plan: s.plan, strategy: s.strategy, reused: s.reusedTools,
      observations: s.findings.map(f => ({ curve: f.index + 1, code: f.code, value: f.value })),
      rows: s.measurement.rows.map(r => ({
        curve: r.index + 1, points: r.pointCount, xOffset: r.xOffset, failedAt: r.failedAt, totalArea: r.totalArea,
        peaks: r.peaks?.map(p => ({ left: p.left, apex: p.apex, right: p.right, prominence: p.prominence,
          height: p.height, area: p.area, areaPct: p.areaPct })),
      })),
    })),
  };
  return JSON.stringify(report, null, 2);
}
