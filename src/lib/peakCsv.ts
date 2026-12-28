import type { AnalysisInput, AnalysisResult } from '@/engine/analysis';
import type { CurveData } from '@/types/curve';

function cell(value: string | number) {
  if (typeof value === 'number') return String(value);
  // Escape spreadsheet formulas even after leading whitespace, then RFC 4180 quotes.
  const safe = /^[\s\u0000-\u001f]*[=+@-]/.test(value) ? "'" + value : value;
  return '"' + safe.replace(/"/g, '""') + '"';
}

export function peakCsv(input: AnalysisInput, result: AnalysisResult, curves: Record<string, CurveData>) {
  const { plan, viewport } = input;
  const lines = ['曲线序号,曲线,状态,范围,视口起点,视口终点,最小突出度(%),最小峰距,横移,采样点数,峰序号,左界,峰顶时间,右界,校正峰高,突出度,面积,面积占比(%),总面积,边界来源,自动左界,自动右界,自动面积,对齐状态,失败步骤'];
  result.rows.forEach((row, index) => {
    const curve = curves[row.id];
    const range = plan.scope === 'viewport' ? viewport : ['', ''];
    const prefix = [
      index + 1, curve.displayName || curve.name, row.error ?? (row.peaks.length ? '成功' : '未检出'),
      plan.scope, ...range, plan.minProminencePct, plan.minDistance, row.xOffset, row.pointCount,
    ];
    if (!row.peaks.length) {
      lines.push([...prefix, ...Array<string>(8).fill(''), row.totalArea ?? '', '', '', '', '', row.alignment ?? '', row.failedAt ?? ''].map(cell).join(','));
    }
    row.peaks.forEach((peak, i) => {
      const automatic = 'area' in peak ? peak.automatic : undefined;
      const original = automatic ?? peak;
      lines.push([
        ...prefix, i + 1, curve.data[peak.left][0], curve.data[peak.apex][0], curve.data[peak.right][0],
        peak.height, peak.prominence, ...('area' in peak ? [peak.area, peak.areaPct] : ['', '']), row.totalArea ?? '',
        automatic ? '手动' : '自动', curve.data[original.left][0], curve.data[original.right][0],
        'area' in original ? original.area : '', row.alignment ?? '', '',
      ].map(cell).join(','));
    });
  });
  return '\uFEFF' + lines.join('\r\n');
}
