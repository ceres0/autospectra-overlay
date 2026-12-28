import { useState, useEffect } from 'react';
import { useCurveStore, useUiStore } from '@/store';
import { roiMaxPeakAlignment } from '@/engine';
import AlignmentWorker from '@/workers/alignment.worker?worker';
import type { CurveOffsets } from '@/store';
import type { AlignmentResult } from '@/types';
import { track } from '@/lib/track';

/** Apply offset to data points, returning offset-adjusted data */
function applyOffset(
  data: [number, number][],
  offset: CurveOffsets,
): [number, number][] {
  if (offset.xOffset === 0 && offset.yOffset === 0) return data;
  return data.map(([x, y]) => [x + offset.xOffset, y + offset.yOffset]);
}

function alignWithWorker(
  refData: [number, number][],
  targetData: [number, number][],
  roiStart: number,
  roiEnd: number,
  searchRange: number,
): Promise<AlignmentResult> {
  return new Promise<AlignmentResult>((resolve, reject) => {
    const worker = new AlignmentWorker();
    worker.onmessage = (e) => {
      resolve(e.data);
      worker.terminate();
    };
    worker.onerror = () => {
      worker.terminate();
      reject(new Error('对齐 Worker 执行失败'));
    };
    worker.onmessageerror = () => {
      worker.terminate();
      reject(new Error('对齐 Worker 消息解析失败'));
    };
    worker.postMessage({ refData, targetData, roiStart, roiEnd, searchRange });
  });
}

export default function AlignmentControls() {
  const curves = useCurveStore((s) => s.curves);
  const visibleCurves = useCurveStore((s) => s.visibleCurves);
  const stagingOrder = useCurveStore((s) => s.stagingOrder);
  const baselineId = useCurveStore((s) => s.baselineId);
  const normalizeAllPeak = useCurveStore((s) => s.normalizeAllPeak);
  const resetCurveScales = useCurveStore((s) => s.resetCurveScales);
  const globalScale = useCurveStore((s) => s.globalScale);
  const xRange = useUiStore((s) => s.xRange);

  const [algorithm, setAlgorithm] = useState<'roi-peak' | 'cross-correlation'>('roi-peak');
  const [roiStart, setRoiStart] = useState(String(xRange[0]));
  const [roiEnd, setRoiEnd] = useState(String(xRange[1]));
  const [progress, setProgress] = useState<number | null>(null);
  const [showNormalizeConfirm, setShowNormalizeConfirm] = useState(false);
  const [showResetConfirm, setShowResetConfirm] = useState(false);

  const visibleIds = stagingOrder.filter((id) => visibleCurves[id] && curves[id]);
  const baselineCurve = baselineId && visibleIds.includes(baselineId) ? curves[baselineId] : null;

  // Sync ROI to current X-axis visible range
  useEffect(() => {
    setRoiStart(String(xRange[0]));
    setRoiEnd(String(xRange[1]));
  }, [xRange]);

  const handleAlign = async () => {
    if (!baselineId || !baselineCurve || visibleIds.length < 2) return;
    const start = Number(roiStart);
    const end = Number(roiEnd);
    const { showToast } = useUiStore.getState();
    if (!roiStart || !roiEnd || !Number.isFinite(start) || !Number.isFinite(end) || start >= end) {
      showToast('请填写有效的 ROI，起始值需小于结束值', 'error');
      return;
    }

    const { offsets, locked } = useCurveStore.getState();
    const targetIds = visibleIds.filter((id) => id !== baselineId && !locked[id]);
    if (!targetIds.length) {
      showToast('其余叠图曲线均已锁定', 'info');
      return;
    }

    setProgress(0);
    try {
      const changes: Record<string, CurveOffsets> = {};
      const baselineOffset = offsets[baselineId] ?? { xOffset: 0, yOffset: 0 };
      const adjBaseline = applyOffset(baselineCurve.data, baselineOffset);
      let skipped = 0;
      for (const [index, id] of targetIds.entries()) {
        const targetOffset = offsets[id] ?? { xOffset: 0, yOffset: 0 };
        // Both inputs use the baseline X frame so repeated alignment is idempotent.
        const adjTarget = applyOffset(curves[id].data, {
          xOffset: baselineOffset.xOffset,
          yOffset: targetOffset.yOffset,
        });
        const result = algorithm === 'roi-peak'
          ? roiMaxPeakAlignment.align(adjBaseline, adjTarget, start, end)
          : await alignWithWorker(adjBaseline, adjTarget, start, end, 120);
        const xOffset = baselineOffset.xOffset + result.xOffset;
        if (!Number.isFinite(result.correlationScore) || result.correlationScore <= 0 || !Number.isFinite(xOffset)) {
          skipped++;
        } else if (xOffset !== targetOffset.xOffset) {
          changes[id] = { ...targetOffset, xOffset };
        }
        setProgress(((index + 1) / targetIds.length) * 100);
      }

      // Do not commit stale worker results over manual edits or a new workspace.
      const current = useCurveStore.getState();
      if (current.curves !== curves || current.stagingOrder !== stagingOrder ||
          current.visibleCurves !== visibleCurves || current.offsets !== offsets ||
          current.locked !== locked || current.baselineId !== baselineId) {
        showToast('叠图状态已变更，请重新对齐', 'info');
        return;
      }
      if (skipped) {
        showToast(`ROI 内有 ${skipped} 条曲线无法匹配，已保留原偏移`, 'info');
        if (skipped === targetIds.length) return;
      }
      if (Object.keys(changes).length) current.applyAlignmentOffsets(changes);
      track('auto_overlay', { status: 'ok' });
    } catch (err) {
      console.error('对齐失败:', err);
      track('error', { errorType: 'overlay' });
      useUiStore.getState().showToast('对齐失败', 'error');
    } finally {
      setProgress(null);
    }
  };

  return (
    <div className="flex flex-col gap-3 p-3">
      <h3 className="text-sm font-medium text-ink-muted">自动叠图</h3>

      <div>
        <label htmlFor="alignment-method" className="text-xs text-ink-faint">算法</label>
        <select
          id="alignment-method"
          className="w-full mt-1 px-2 py-1 text-xs border border-line-strong rounded-md"
          value={algorithm}
          onChange={(e) => setAlgorithm(e.target.value === 'roi-peak' ? 'roi-peak' : 'cross-correlation')}
        >
          <option value="roi-peak">ROI 最大峰对齐</option>
          <option value="cross-correlation">互相关波形对齐</option>
        </select>
      </div>

      <div className="flex gap-2">
        <div className="flex-1">
          <label htmlFor="alignment-start" className="text-xs text-ink-faint">ROI 起始</label>
          <input
            id="alignment-start"
            type="number"
            step={0.1}
            value={roiStart}
            onChange={(e) => setRoiStart(e.target.value)}
            className="w-full mt-1 px-1 py-0.5 text-xs border border-line-strong rounded-md"
          />
        </div>
        <div className="flex-1">
          <label htmlFor="alignment-end" className="text-xs text-ink-faint">ROI 结束</label>
          <input
            id="alignment-end"
            type="number"
            step={0.1}
            value={roiEnd}
            onChange={(e) => setRoiEnd(e.target.value)}
            className="w-full mt-1 px-1 py-0.5 text-xs border border-line-strong rounded-md"
          />
        </div>
      </div>

      <button
        onClick={handleAlign}
        disabled={progress !== null || !baselineCurve || visibleIds.length < 2}
        className="w-full py-1.5 text-xs bg-accent text-white rounded-md hover:bg-accent-strong disabled:bg-line-strong disabled:cursor-not-allowed"
      >
        {progress !== null ? `对齐中... ${Math.round(progress)}%` : '一键对齐'}
      </button>

      {baselineCurve && (
        <p className="text-xs text-ink-faint">
          基准线: {baselineCurve.name}
        </p>
      )}

      <div className="border-t border-line pt-2 flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-ink-faint">全局缩放</span>
          <span className="text-xs text-ink-faint font-mono tabular-nums">×{globalScale.toFixed(1)}</span>
        </div>

        <button
          onClick={() => setShowNormalizeConfirm(true)}
          disabled={!baselineCurve || visibleIds.length === 0}
          className="w-full py-1.5 text-xs bg-accent text-white rounded-md hover:bg-accent-strong disabled:bg-line-strong disabled:cursor-not-allowed"
        >
          归一化
        </button>

        {showNormalizeConfirm && (
          <div className="flex flex-col gap-2 p-2 bg-surface-hover rounded-md border border-line-strong">
            <p className="text-xs text-ink-muted">归一化将覆盖所有单曲线缩放调整</p>
            <div className="flex gap-2">
              <button
                onClick={() => {
                  normalizeAllPeak(xRange);
                  track('normalize');
                  setShowNormalizeConfirm(false);
                }}
                className="flex-1 py-1 text-xs bg-accent text-white rounded-md hover:bg-accent-strong"
              >
                确认
              </button>
              <button
                onClick={() => setShowNormalizeConfirm(false)}
                className="flex-1 py-1 text-xs border border-line-strong text-ink-muted rounded-md hover:bg-surface-hover"
              >
                取消
              </button>
            </div>
          </div>
        )}

        <button
          onClick={() => setShowResetConfirm(true)}
          className="w-full py-1.5 text-xs border border-line-strong text-ink-muted rounded-md hover:bg-surface-hover"
        >
          重置缩放
        </button>

        {showResetConfirm && (
          <div className="flex flex-col gap-2 p-2 bg-surface-hover rounded-md border border-line-strong">
            <p className="text-xs text-ink-muted">将清空所有单曲线缩放和偏移</p>
            <div className="flex gap-2">
              <button
                onClick={() => {
                  resetCurveScales();
                  setShowResetConfirm(false);
                }}
                className="flex-1 py-1 text-xs bg-accent text-white rounded-md hover:bg-accent-strong"
              >
                确认
              </button>
              <button
                onClick={() => setShowResetConfirm(false)}
                className="flex-1 py-1 text-xs border border-line-strong text-ink-muted rounded-md hover:bg-surface-hover"
              >
                取消
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
