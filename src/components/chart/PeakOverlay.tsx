import { useId, useLayoutEffect, useState } from 'react';
import type { EChartsInstance } from 'echarts-for-react';
import { useCurveStore, useUiStore } from '@/store';
import { useAnalysisStore } from '@/store/analysisStore';
import { peakGeometry } from './peakGeometry';

interface OverlayProps {
  chart: EChartsInstance | null;
  yRange: [number, number];
  yRangeForLayer: number;
}

interface Frame {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export default function PeakOverlay(props: OverlayProps) {
  const active = useAnalysisStore(s => s.reviewOpen && !!s.result?.rows[s.curveIndex]?.peaks[s.peakIndex]);
  return active && props.chart ? <Highlight {...props} chart={props.chart} /> : null;
}

function Highlight({ chart, yRange, yRangeForLayer }: OverlayProps & { chart: EChartsInstance }) {
  const { result, curveIndex, peakIndex } = useAnalysisStore();
  const row = result?.rows[curveIndex];
  const peak = row?.peaks[peakIndex];
  const { curves, offsets, curveScales, curveScaleOffsets, globalScale, layerSpacing } = useCurveStore();
  const xRange = useUiStore(s => s.xRange);
  const clip = useId();
  const [frame, setFrame] = useState<Frame>();

  // Read the actual grid after ECharts has applied zoom and resize. Do not
  // recreate series or write to dataZoom when the user changes the selection.
  useLayoutEffect(() => {
    function measure() {
      if (chart.isDisposed()) return;
      const left = chart.convertToPixel({ xAxisIndex: 0 }, xRange[0]);
      const right = chart.convertToPixel({ xAxisIndex: 0 }, xRange[1]);
      const top = chart.convertToPixel({ yAxisIndex: 0 }, yRange[1]);
      const bottom = chart.convertToPixel({ yAxisIndex: 0 }, yRange[0]);
      if (![left, right, top, bottom].every(Number.isFinite) || left >= right || top >= bottom) {
        setFrame(undefined);
        return;
      }
      setFrame(prev => prev && prev.left === left && prev.right === right && prev.top === top && prev.bottom === bottom
        ? prev : { left, right, top, bottom });
    }
    measure();
    chart.on('rendered', measure);
    return () => { if (!chart.isDisposed()) chart.off('rendered', measure); };
  }, [chart, xRange, yRange]);

  if (!frame || !row || !peak || !result || !curves[row.id]) return null;
  const { left, right, top, bottom } = frame;
  const data = curves[row.id].data;
  const scale = globalScale * (curveScales[row.id] ?? 1);
  const layer = (result.rows.length - 1 - curveIndex) * layerSpacing * yRangeForLayer;
  const shiftY = layer + (offsets[row.id]?.yOffset ?? 0) + (curveScaleOffsets[row.id] ?? 0);
  const shape = peakGeometry(data, peak,
    x => left + (x + row.xOffset - xRange[0]) / (xRange[1] - xRange[0]) * (right - left),
    y => top + (yRange[1] - y * scale - shiftY) / (yRange[1] - yRange[0]) * (bottom - top));
  const label = '峰 ' + (peakIndex + 1) + ' · X ' + Number((data[peak.apex][0] + row.xOffset).toPrecision(6));
  const labelWidth = label.length * 7 + 18;
  const labelX = shape.apex.x + 16 + labelWidth <= right
    ? shape.apex.x + 16 : Math.max(left, shape.apex.x - 16 - labelWidth);
  const labelY = Math.max(top, shape.apex.y - 28);
  const visible = shape.apex.x >= left && shape.apex.x <= right && shape.apex.y >= top && shape.apex.y <= bottom;
  return (
    <svg className="absolute inset-0 w-full h-full pointer-events-none" role="img" aria-label="当前峰与积分基线">
      <defs><clipPath id={clip}><rect x={left} y={top} width={right - left} height={bottom - top} /></clipPath></defs>
      <g clipPath={'url(#' + clip + ')'}>
        <polygon className="fill-accent/20" points={shape.fill} />
        <polyline points={shape.line} className="fill-none stroke-accent-strong" strokeWidth={2} />
        <line x1={shape.left.x} y1={shape.left.y} x2={shape.right.x} y2={shape.right.y}
          className="stroke-accent-ink" strokeWidth={1.5} strokeDasharray="5 3" />
        {[shape.left, shape.right].map((p, i) =>
          <circle key={i} cx={p.x} cy={p.y} r={3.5} className="fill-canvas stroke-accent-strong" strokeWidth={2} />)}
        <circle data-testid="review-apex" cx={shape.apex.x} cy={shape.apex.y} r={4}
          className="fill-accent-strong stroke-canvas" strokeWidth={1.5} />
        {visible && <>
          <rect x={labelX} y={labelY} width={labelWidth} height={22} rx={6} className="fill-accent-strong" />
          <text x={labelX + labelWidth / 2} y={labelY + 15} textAnchor="middle" className="text-xs fill-canvas">{label}</text>
        </>}
      </g>
    </svg>
  );
}
