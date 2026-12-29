import { plannerLabels, type PlanningReceipt } from '@/types/planning';
import { skills, toolLabels } from '@/types/analysis';
import type { AnalysisInput, AnalysisResult, Timings } from '@/engine/analysis';

const format = (n: number) => String(Number(n.toPrecision(9)));

export const alignLabel = {
  locked: '已锁定', reference: '基准线', aligned: '已对齐', skipped: '已跳过对齐，保留原横移',
};

/** Report fields are numbers, enums or fixed text. Never interpolate curve IDs,
 * input prompts, untrusted labels, upstream errors or sample metadata. */
export function analysisReport(input: AnalysisInput, result: AnalysisResult, timings?: Timings, receipt?: PlanningReceipt) {
  const { plan, viewport, curves } = input;
  const scope = plan.scope === 'full' ? '全程' : '视口 ' + viewport.map(format).join(' 至 ');
  const lines = [
    '# 色谱分析报告', '',
    '任务为' + skills[plan.skill].label + '，范围为' + scope + '。本次共 ' + result.rows.length + ' 条曲线。',
    '计划来源为' + (result.serviceStrategy ? '本机闭环任务' : receipt ? plannerLabels[receipt.mode] : '本机设置') + '。' +
      (receipt ? '规划耗时 ' + receipt.durationMs + ' ms。' : '') +
      (timings ? '本机计算耗时 ' + timings.durationMs.toFixed(2) + ' ms。' : ''),
    plan.align ? (result.serviceStrategy === 'correlation'
      ? '使用末条可见曲线为基准，包含已确认的互相关调整。' : '使用末条可见曲线为基准，执行最大峰对齐。') : '沿用已有横移。',
  ];
  if (plan.skill !== 'inspect') lines.push(
    '最小突出度 ' + plan.minProminencePct + '%，最小峰距 ' + plan.minDistance + ' 个原始横轴单位。',
  );
  if (result.summary) lines.push(
    '共检出 ' + result.summary.peakCount + ' 个峰，' + result.summary.empty + ' 条无峰，' + result.summary.failures + ' 条失败。',
  );
  lines.push('', '## 工具执行', '', '| 工具 | 完成 | 跳过 | 失败 | 耗时 ms |', '| --- | ---: | ---: | ---: | ---: |');
  for (const step of result.trace) {
    lines.push('| ' + [step.tool === 'align' && result.serviceStrategy === 'correlation'
      ? '含互相关对齐' : toolLabels[step.tool], step.succeeded, step.skipped, step.failed,
      timings?.tools[step.tool]?.toFixed(2) ?? '—'].join(' | ') + ' |');
  }
  if (plan.skill === 'integrate' || plan.skill === 'report') {
    lines.push('', '面积使用原始响应值和原始时间，经直线基线校正后用梯形法计算。面积百分比仅在同一曲线内归一。');
  }
  for (const [index, row] of result.rows.entries()) {
    lines.push('', '## 曲线 ' + (index + 1), '');
    const status = row.alignment ? '，' + alignLabel[row.alignment] : '';
    lines.push('范围内 ' + row.pointCount + ' 个采样点，横移 ' + format(row.xOffset) + status + '。');
    if (row.failedAt) {
      lines.push(toolLabels[row.failedAt] + '失败。详见工作台的错误提示。');
      continue;
    }
    if (plan.skill === 'inspect') continue;
    if (!row.peaks.length) {
      lines.push('未检出正峰。');
      continue;
    }
    if (row.totalArea !== undefined) lines.push('当前总面积 ' + format(row.totalArea) + '。');
    lines.push('', '| 峰 | 左界 | 原始峰顶 | 右界 | 校正峰高 | 自动面积 | 当前面积 | 占比 | 边界 |',
      '| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |');
    const data = curves[index].data;
    row.peaks.forEach((peak, i) => {
      const integrated = 'area' in peak ? peak : undefined;
      const raw = integrated?.automatic ?? integrated;
      lines.push('| ' + [i + 1, format(data[peak.left][0]), format(data[peak.apex][0]), format(data[peak.right][0]),
        format(peak.height), raw ? format(raw.area) : '—', integrated ? format(integrated.area) : '—',
        integrated ? integrated.areaPct.toFixed(2) + '%' : '—', integrated?.automatic ? '人工调整' : '自动'].join(' | ') + ' |');
    });
  }
  lines.push('', '本报告仅用于分析复核，未包含文件名、批次号、指令原文或原始点列。报告中的测量结果仍应妥善保管。', '');
  return lines.join('\n');
}
