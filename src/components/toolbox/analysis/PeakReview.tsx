import { useEffect, useRef } from 'react';
import { Download } from 'lucide-react';
import { useCurveStore, useUiStore } from '@/store';
import { analysisInput, useAnalysisStore } from '@/store/analysisStore';
import type { DataPoint } from '@/types/curve';
import type { Peak } from '@/engine/peaks';
import { toolLabels } from '@/types/analysis';
import { saveFile } from '@/lib/platform';
import { peakCsv } from '@/lib/peakCsv';
import { analysisReport, alignLabel } from '@/lib/analysisReport';
import { recommend } from '@/engine/feedback';
import { peakGeometry } from '@/components/chart/peakGeometry';
import BoundaryEditor from './BoundaryEditor';

export const fmt = (n: number) => String(Number(n.toPrecision(6)));

function PeakProfile({ data, peak }: { data: DataPoint[]; peak: Peak }) {
  const { left, right, apex } = peak;
  let lo = data[left][1];
  let hi = lo;
  for (let i = left + 1; i <= right; i++) {
    lo = Math.min(lo, data[i][1]);
    hi = Math.max(hi, data[i][1]);
  }
  const shape = peakGeometry(data, peak,
    x => 6 + 238 * ((x - data[left][0]) / (data[right][0] - data[left][0])),
    y => 72 - 62 * ((y - lo) / (hi - lo)));
  return (
    <figure className="rounded-lg border border-line bg-surface-raised p-2">
      <svg role="img" aria-label="原始峰形与直线基线" viewBox="0 0 250 80" className="w-full h-20">
        <polygon points={shape.fill} className="fill-accent/10" />
        <polyline points={shape.line} strokeWidth="1.75" className="fill-none stroke-accent-strong" />
        <line x1={shape.left.x} x2={shape.right.x} y1={shape.left.y} y2={shape.right.y} strokeDasharray="4 3" className="stroke-ink-muted" />
        <circle cx={shape.apex.x} cy={shape.apex.y} r="3" className="fill-accent-strong" />
      </svg>
      <figcaption className="flex justify-between text-ink-muted">
        <span>{fmt(data[left][0])}</span><span>峰顶 {fmt(data[apex][0])}</span><span>{fmt(data[right][0])}</span>
      </figcaption>
    </figure>
  );
}

const pageSize = 8;

export default function PeakReview() {
  const { result, plan, curveIndex, peakIndex, selectPeak, setReviewOpen, configure, timings, receipt } = useAnalysisStore();
  const curves = useCurveStore(s => s.curves);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    setReviewOpen(true);
    panel.current?.scrollIntoView({ block: 'nearest' });
    return () => setReviewOpen(false);
  }, [setReviewOpen]);
  if (!result) return null;
  const { rows, summary } = result;
  const row = rows[curveIndex] ?? rows[0];
  const curve = curves[row.id];
  if (!curve) return null;
  const peak = row.peaks[peakIndex] ?? row.peaks[0];
  const start = Math.floor(peakIndex / pageSize) * pageSize;
  const integrated = plan.skill === 'integrate' || plan.skill === 'report';
  const suggestion = recommend(plan, result, rows.map(r => curves[r.id]?.data.length ?? 0));

  async function download(kind: 'csv' | 'md') {
    if (!result || result !== useAnalysisStore.getState().result) return;
    try {
      const input = analysisInput(plan);
      const content = kind === 'csv' ? peakCsv(input, result, curves) : analysisReport(input, result, timings, receipt);
      await saveFile(content, kind === 'csv' ? 'peaks.csv' : 'analysis.md',
        { filters: [{ name: kind === 'csv' ? 'CSV' : 'Markdown', extensions: [kind] }] });
    } catch {
      useUiStore.getState().showToast('分析结果保存失败', 'error');
    }
  }

  return (
    <section ref={panel} aria-label="分析结果" className="flex flex-col gap-2 border-t border-line pt-3 tabular-nums">
      <div className="flex items-center justify-between">
        <strong className="font-medium">分析结果 · {rows.length} 条</strong>
        <div className="flex gap-2">
          <button className="text-accent-ink hover:underline" onClick={() => download('md')}>保存报告</button>
          {plan.skill !== 'inspect' && (
            <button className="flex items-center gap-1 text-accent-ink hover:underline" onClick={() => download('csv')}>
              <Download size={13} />导出 CSV
            </button>
          )}
        </div>
      </div>
      {summary && (
        <div role="status" className="rounded-md bg-accent-subtle text-accent-ink p-2">
          共 {summary.peakCount} 个峰 · {summary.empty} 条无峰 · {summary.failures} 条失败
        </div>
      )}
      {suggestion && (
        <div className="rounded-md bg-surface-raised p-2 border border-line space-y-1">
          <p>{suggestion.reason}</p>
          <button className="text-accent-ink hover:underline" onClick={() => {
            if (rows.some(r => r.peaks.some(p => 'area' in p && p.automatic))
              && !window.confirm('更改参数会清除本次人工调整，建议先保存报告。继续吗？')) return;
            configure(suggestion.plan);
            useUiStore.getState().showToast('已填入建议参数，请核对后重新运行。', 'info');
          }}>{suggestion.label}</button>
        </div>
      )}
      <details className="text-ink-muted">
        <summary className="cursor-pointer hover:text-accent-ink">
          <span>执行记录 · {result.trace.length} 步</span>
          {timings && <span className="ml-2">{timings.durationMs.toFixed(2)} ms</span>}
        </summary>
        <table className="w-full mt-2 text-right tabular-nums">
          <thead><tr>
            <th className="text-left font-medium">工具</th><th>完成</th><th>跳过</th><th>失败</th><th>ms</th>
          </tr></thead>
          <tbody>{result.trace.map(run => (
            <tr key={run.tool}>
              <td className="text-left py-0.5">{run.tool === 'align' && result.serviceStrategy === 'correlation'
                ? '含互相关对齐' : toolLabels[run.tool]}</td>
              <td>{run.succeeded}</td><td>{run.skipped}</td>
              <td className={run.failed ? 'text-danger-ink' : ''}>{run.failed}</td>
              <td>{timings?.tools[run.tool]?.toFixed(2) ?? '—'}</td>
            </tr>
          ))}</tbody>
        </table>
        <p className="pt-1">按曲线计数。基准线、锁定或无法匹配的曲线跳过对齐，无峰曲线跳过积分。</p>
      </details>
      <select aria-label="复核曲线" className="bg-surface-raised p-1.5 rounded-md border border-line-strong"
        value={curveIndex} onChange={e => selectPeak(Number(e.target.value), 0)}>
        {rows.map((r, i) => (
          <option key={r.id} value={i}>
            {i + 1}. {curves[r.id]?.displayName || curves[r.id]?.name} · {r.error ? '失败' : plan.skill === 'inspect' ? r.pointCount + ' 点' : r.peaks.length + ' 峰'}
          </option>
        ))}
      </select>
      <div className="text-ink-muted">
        {row.pointCount} 个采样点{row.alignment && ' · ' + alignLabel[row.alignment]}
        {row.xOffset !== 0 && ' · 横移 ' + fmt(row.xOffset)}
        {row.totalArea !== undefined && ' · 总面积 ' + fmt(row.totalArea)}
      </div>
      {row.error ? <div className="text-danger-ink">{row.failedAt && toolLabels[row.failedAt] + '失败 · '}{row.error}</div> : !peak
        ? plan.skill !== 'inspect' && <p>未检出峰，可降低突出度或扩大范围。</p>
        : <>
          <PeakProfile data={curve.data} peak={peak} />
          <div className="flex justify-between text-ink-muted">
            <span>校正峰高 {fmt(peak.height)}</span>
            <span>突出度 {fmt(peak.prominence)}</span>
          </div>
          {'area' in peak && <BoundaryEditor key={row.id + '-' + peak.apex} data={curve.data} peak={peak} />}
          <div className="overflow-x-auto">
            <table className="w-full text-right whitespace-nowrap">
              <thead className="text-ink-muted"><tr>
                <th className="text-left font-medium">原始峰顶</th>
                <th className="font-medium">{integrated ? '面积' : '峰高'}</th>
                <th className="font-medium">{integrated ? '占比' : '突出度'}</th>
              </tr></thead>
              <tbody>
                {row.peaks.slice(start, start + pageSize).map((p, i) => (
                  <tr key={p.apex} className={p === peak ? 'bg-accent-subtle' : ''}>
                    <td className="text-left"><button className="text-accent-ink py-1 hover:underline" aria-pressed={p === peak}
                      onClick={() => selectPeak(curveIndex, start + i)}>{fmt(curve.data[p.apex][0])}</button>
                      {'area' in p && p.automatic && <span className="ml-1 text-ink-muted">已调</span>}</td>
                    <td>{fmt('area' in p ? p.area : p.height)}</td>
                    <td>{'areaPct' in p ? p.areaPct.toFixed(2) + '%' : fmt(p.prominence)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {row.peaks.length > pageSize && (
            <div className="flex justify-between">
              <button disabled={!start} onClick={() => selectPeak(curveIndex, start - pageSize)}>上一页</button>
              <span>{start / pageSize + 1} / {Math.ceil(row.peaks.length / pageSize)}</span>
              <button disabled={start + pageSize >= row.peaks.length} onClick={() => selectPeak(curveIndex, start + pageSize)}>下一页</button>
            </div>
          )}
        </>}
    </section>
  );
}
