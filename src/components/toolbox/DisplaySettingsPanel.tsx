import { useState, useEffect, useRef, useCallback } from 'react';
import { useUiStore } from '@/store';

export default function DisplaySettingsPanel() {
  const showGrid = useUiStore((s) => s.showGrid);
  const showXAxis = useUiStore((s) => s.showXAxis);
  const showYAxis = useUiStore((s) => s.showYAxis);
  const showLegend = useUiStore((s) => s.showLegend);
  const toggleShowGrid = useUiStore((s) => s.toggleShowGrid);
  const toggleShowXAxis = useUiStore((s) => s.toggleShowXAxis);
  const toggleShowYAxis = useUiStore((s) => s.toggleShowYAxis);
  const toggleShowLegend = useUiStore((s) => s.toggleShowLegend);
  const xAxisTitle = useUiStore((s) => s.xAxisTitle);
  const yAxisTitle = useUiStore((s) => s.yAxisTitle);
  const setXAxisTitle = useUiStore((s) => s.setXAxisTitle);
  const setYAxisTitle = useUiStore((s) => s.setYAxisTitle);

  const [draftX, setDraftX] = useState(xAxisTitle);
  const [draftY, setDraftY] = useState(yAxisTitle);
  const xRef = useRef<HTMLInputElement>(null);
  const yRef = useRef<HTMLInputElement>(null);
  const setXAxisTitleRef = useRef(setXAxisTitle);
  const setYAxisTitleRef = useRef(setYAxisTitle);
  setXAxisTitleRef.current = setXAxisTitle;
  setYAxisTitleRef.current = setYAxisTitle;

  useEffect(() => { setDraftX(xAxisTitle); }, [xAxisTitle]);
  useEffect(() => { setDraftY(yAxisTitle); }, [yAxisTitle]);

  const commitX = useCallback(() => setXAxisTitleRef.current(draftX), [draftX]);
  const commitY = useCallback(() => setYAxisTitleRef.current(draftY), [draftY]);

  useEffect(() => {
    const el = xRef.current;
    if (!el) return;
    el.addEventListener('change', commitX);
    return () => el.removeEventListener('change', commitX);
  }, [commitX]);

  useEffect(() => {
    const el = yRef.current;
    if (!el) return;
    el.addEventListener('change', commitY);
    return () => el.removeEventListener('change', commitY);
  }, [commitY]);

  return (
    <div className="flex flex-col gap-2">
      <label className="flex items-center gap-2 text-xs text-ink-muted cursor-pointer">
        <input
          type="checkbox"
          checked={showGrid}
          onChange={toggleShowGrid}
          className="rounded-md"
        />
        显示网格
      </label>
      <label className="flex items-center gap-2 text-xs text-ink-muted cursor-pointer">
        <input
          type="checkbox"
          checked={showXAxis}
          onChange={toggleShowXAxis}
          className="rounded-md"
        />
        显示 X 轴
      </label>
      {showXAxis && (
        <div className="ml-4">
          <input
            ref={xRef}
            type="text"
            maxLength={20}
            value={draftX}
            onChange={(e) => setDraftX(e.target.value)}
            className="w-full text-xs bg-surface-raised border border-line rounded px-2 py-1 text-ink outline-none focus:border-accent"
            placeholder="X 轴标题"
          />
        </div>
      )}
      <label className="flex items-center gap-2 text-xs text-ink-muted cursor-pointer">
        <input
          type="checkbox"
          checked={showYAxis}
          onChange={toggleShowYAxis}
          className="rounded-md"
        />
        显示 Y 轴
      </label>
      {showYAxis && (
        <div className="ml-4">
          <input
            ref={yRef}
            type="text"
            maxLength={20}
            value={draftY}
            onChange={(e) => setDraftY(e.target.value)}
            className="w-full text-xs bg-surface-raised border border-line rounded px-2 py-1 text-ink outline-none focus:border-accent"
            placeholder="Y 轴标题"
          />
        </div>
      )}
      <div className="border-t border-line pt-2 mt-1">
        <label className="flex items-center gap-2 text-xs text-ink-muted cursor-pointer">
          <input
            type="checkbox"
            checked={showLegend}
            onChange={toggleShowLegend}
            className="rounded-md"
          />
          显示图例
        </label>
      </div>
    </div>
  );
}