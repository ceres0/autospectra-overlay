import { useState } from 'react';
import { useAnalysisStore } from '@/store/analysisStore';
import type { IntegratedPeak } from '@/engine/peaks';
import type { DataPoint } from '@/types/curve';

interface Props {
  peak: IntegratedPeak;
  data: DataPoint[];
}

export default function BoundaryEditor({ peak, data }: Props) {
  const adjustBounds = useAnalysisStore(s => s.adjustBounds);
  const [editing, edit] = useState(false);
  const [error, setError] = useState('');
  const original = peak.automatic;
  function apply(bounds: [number, number] | null) {
    try {
      adjustBounds(bounds);
      setError('');
      edit(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : '无法应用边界');
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2 justify-between">
        <span>{original ? '已调整 · 自动面积 ' + Number(original.area.toPrecision(6)) : '自动边界'}</span>
        <button className="text-accent-ink hover:underline"
          onClick={() => { setError(''); edit(!editing); }}>{editing ? '取消调整' : '调整边界'}</button>
      </div>
      {editing && (
        <form className="flex flex-col gap-2 p-2 bg-surface-raised rounded-lg border border-line"
          onSubmit={e => {
            e.preventDefault();
            const values = new FormData(e.currentTarget);
            apply([Number(values.get('left')), Number(values.get('right'))]);
          }}>
          <div className="grid grid-cols-2 gap-2">
            <label>左界（原始 X）
              <input name="left" type="number" step="any" required defaultValue={data[peak.left][0]}
                className="mt-1 px-1.5 py-1 border border-line-strong rounded-md w-full" />
            </label>
            <label>右界（原始 X）
              <input name="right" type="number" step="any" required defaultValue={data[peak.right][0]}
                className="mt-1 px-1.5 py-1 border border-line-strong rounded-md w-full" />
            </label>
          </div>
          <p>吸附到最近采样点。调整仅在本次分析中保留，请及时导出 CSV。</p>
          <button className="rounded-md bg-accent-strong text-white py-1.5" type="submit">应用并重算</button>
        </form>
      )}
      {original && !editing && (
        <button className="text-accent-ink self-start hover:underline" onClick={() => apply(null)}>恢复自动边界</button>
      )}
      {error && <p role="alert" className="text-danger-ink">{error}</p>}
    </div>
  );
}
