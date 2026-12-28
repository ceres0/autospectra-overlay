import { useState } from 'react';
import { Download } from 'lucide-react';
import { useCurveStore, useUiStore } from '@/store';
import { analysisInput, useAnalysisStore } from '@/store/analysisStore';
import type { DataPoint } from '@/types/curve';
import type { Peak } from '@/engine/peaks';
import { saveFile } from '@/lib/platform';
import { peakCsv } from '@/lib/peakCsv';

export const fmt = (n: number) => String(Number(n.toPrecision(6)));

// The thumbnail is decimated for display only. Keep both boundaries and the apex.
function PeakProfile({ data, peak }: { data: DataPoint[]; peak: Peak }) {
  const { left, right, apex } = peak;
  const step = Math.ceil((right - left) / 300);
  const indices = [left, apex, right];
  for (let i = left + step; i < right; i += step) if (i !== apex) indices.push(i);
  indices.sort((a, b) => a - b);
  const ys = indices.map(i => data[i][1]);
  const lo = Math.min(...ys);
  const hi = Math.max(...ys);
  const fraction = (i: number) => (data[i][0] - data[left][0]) / (data[right][0] - data[left][0]);
  const x = (i: number) => 6 + 238 * fraction(i);
  const y = (i: number) => 72 - 62 * ((data[i][1] - lo) / (hi - lo));
  const points = indices.map(i => x(i) + ',' + y(i)).join(' ');
  // SVG Y increases downward. Clip only the fill to the integration baseline.
  const fill = indices.map(i => {
    const baseline = y(left) + (y(right) - y(left)) * fraction(i);
    return x(i) + ',' + Math.min(y(i), baseline);
  }).join(' ');
  return (
    <figure className="rounded-lg border border-line bg-surface-raised p-2">
      <svg role="img" aria-label="原始峰形与直线基线" viewBox="0 0 250 80" className="w-full h-20">
        <polygon points={fill} className="fill-accent/10" />
        <polyline points={points} strokeWidth="1.75" className="fill-none stroke-accent-strong" />
        <line x1={x(left)} x2={x(right)} y1={y(left)} y2={y(right)} strokeDasharray="4 3" className="stroke-ink-muted" />
        <circle cx={x(apex)} cy={y(apex)} r="3" className="fill-accent-strong" />
      </svg>
      <figcaption className="flex justify-between text-ink-muted">
        <span>{fmt(data[left][0])}</span><span>峰顶 {fmt(data[apex][0])}</span><span>{fmt(data[right][0])}</span>
      </figcaption>
    </figure>
  );
}

const alignLabel = { locked: '已锁定', reference: '基准线', aligned: '已对齐', skipped: '已跳过对齐，保留原横移' };
const pageSize = 8;

export default function PeakReview() {
  const { result, plan } = useAnalysisStore();
  const curves = useCurveStore(s => s.curves);
  const [curveIndex, setCurveIndex] = useState(0);
  const [peakIndex, setPeakIndex] = useState(0);
  if (!result) return null;
  const { rows, summary } = result;
  const row = rows[curveIndex] ?? rows[0];
  const curve = curves[row.id];
  if (!curve) return null;
  const peak = row.peaks[peakIndex] ?? row.peaks[0];
  const start = Math.floor(peakIndex / pageSize) * pageSize;
  const integrated = plan.skill === 'integrate' || plan.skill === 'report';

  async function download() {
    if (!result || result !== useAnalysisStore.getState().result) return;
    try {
      await saveFile(peakCsv(analysisInput(plan), result, curves), 'peaks.csv',
        { filters: [{ name: 'CSV', extensions: ['csv'] }] });
    } catch {
      useUiStore.getState().showToast('CSV 保存失败', 'error');
    }
  }

  return (
    <section aria-label="分析结果" className="flex flex-col gap-2 border-t border-line pt-3 tabular-nums">
      <div className="flex items-center justify-between">
        <strong className="font-medium">分析结果 · {rows.length} 条</strong>
        {plan.skill !== 'inspect' && (
          <button className="flex items-center gap-1 text-accent-ink hover:underline" onClick={download}>
            <Download size={13} />导出 CSV
          </button>
        )}
      </div>
      {summary && (
        <div role="status" className="rounded-md bg-accent-subtle text-accent-ink p-2">
          共 {summary.peakCount} 个峰 · {summary.empty} 条无峰 · {summary.failures} 条失败
        </div>
      )}
      <select aria-label="复核曲线" className="bg-surface-raised p-1.5 rounded-md border border-line-strong"
        value={curveIndex} onChange={e => { setCurveIndex(Number(e.target.value)); setPeakIndex(0); }}>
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
      {row.error ? <div className="text-danger-ink">{row.error}</div> : !peak
        ? plan.skill !== 'inspect' && <p>未检出峰，可降低突出度或扩大范围。</p>
        : <>
          <PeakProfile data={curve.data} peak={peak} />
          <div className="flex justify-between text-ink-muted">
            <span>校正峰高 {fmt(peak.height)}</span>
            <span>突出度 {fmt(peak.prominence)}</span>
          </div>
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
                      onClick={() => setPeakIndex(start + i)}>{fmt(curve.data[p.apex][0])}</button></td>
                    <td>{fmt('area' in p ? p.area : p.height)}</td>
                    <td>{'areaPct' in p ? p.areaPct.toFixed(2) + '%' : fmt(p.prominence)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {row.peaks.length > pageSize && (
            <div className="flex justify-between">
              <button disabled={!start} onClick={() => setPeakIndex(start - pageSize)}>上一页</button>
              <span>{start / pageSize + 1} / {Math.ceil(row.peaks.length / pageSize)}</span>
              <button disabled={start + pageSize >= row.peaks.length} onClick={() => setPeakIndex(start + pageSize)}>下一页</button>
            </div>
          )}
        </>}
    </section>
  );
}
