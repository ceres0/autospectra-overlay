import { useState } from 'react';
import type { Resolution } from '@/engine/broadPeaks';
import type { DataPoint } from '@/types/curve';
import type { ComparisonPeak } from '@/engine/transfer';

type Suggestion = Extract<Resolution, { reviewRequired: true }>;
const fmt = (value: number) => String(Number(value.toPrecision(6)));
const descriptions = {
  split: ['肩峰切分', '相邻信号和肩部使标准区间偏宽。按谷底或斜率趋缓的位置截断，向背景垂直落下。'],
  recover: ['弱峰复核', '两个细尺度都找到了靠近预期时间的正峰。请先核实信号是否高于背景。'],
  replace: ['强峰干扰', '更靠近预期时间的小峰在两个尺度均存在。请确认是否应排除原峰。'],
  interval: ['区间重选', '保留峰顶，按峰宽和不同基线计算的候选区间进行比较。'],
  expanded: ['时间漂移', '标准窗没有检出目标，扩大搜索后出现候选。远处峰更容易误认，请核对方法时间。'],
  adjacent: ['近邻双峰', '两个峰之间存在明显的谷底。更靠近预期时间的弱峰可能受邻峰影响，请核对峰身份和面积。'],
  tail: ['拖尾收窄', '稠密采样的窄峰右侧拖尾较长。按相对峰高限制区间，注意核对峰尾。'],
  compact: ['稀疏短峰', '预期时间附近有连续采样支持的短峰。请确认是否为噪声。'],
  broad: ['宽峰复核', '宽尺度下检测到持续的响应，需确认是否为宽峰或基线起伏。'],
};
const bases = { lower: '较低端点', raw: '原始端点连线', smoothed: '平滑端点连线', localFloor: '局部水平背景' };

function Profile({
  points,
  before,
  after,
}: {
  points: DataPoint[];
  before: ComparisonPeak | null;
  after: ComparisonPeak;
}) {
  const [magnified, magnify] = useState(false);
  const group = before && !magnified ? [before, after] : [after];
  const left = Math.min(...group.map((q) => q.integral.left)),
    right = Math.max(...group.map((q) => q.integral.right));
  if (!points[left] || !points[right] || left >= right) return null;
  const pad = magnified ? 0 : Math.max(4, Math.round((right - left) * 0.12));
  const from = Math.max(0, left - pad),
    end = Math.min(points.length - 1, right + pad);
  let min = Math.min(...group.flatMap((q) => [q.integral.leftY, q.integral.rightY])),
    max = min;
  const stride = Math.max(1, Math.ceil((end - from) / 280)),
    samples = new Set([from, end]);
  // Preserve each bin's extrema so narrow adjacent peaks remain visible.
  for (let i = from; i <= end; i += stride) {
    let lo = i,
      hi = i;
    for (let j = i; j <= end && j < i + stride; j++) {
      if (points[lo][1] > points[j][1]) lo = j;
      if (points[hi][1] < points[j][1]) hi = j;
    }
    samples.add(lo);
    samples.add(hi);
    min = Math.min(min, points[lo][1]);
    max = Math.max(max, points[hi][1]);
  }
  const x = (i: number) => 5 + (240 * (points[i][0] - points[from][0])) / (points[end][0] - points[from][0]);
  const y = (v: number) => 99 - (72 * (v - min)) / (max - min || 1);
  const path = Array.from(samples)
    .sort((a, b) => a - b)
    .map((i) => x(i) + ',' + y(points[i][1]))
    .join(' ');
  return (
    <figure>
      <svg
        viewBox="0 0 250 106"
        className="w-full"
        role="img"
        aria-label={magnified ? '建议峰原始采样放大图' : '同轴对比标准和建议的峰顶、区间与基线'}
      >
        <polyline points={path} className="fill-none stroke-ink" strokeWidth="1.3" />
        {group.map((q) => {
          const a = q.integral,
            original = q === before;
          const color = original ? 'stroke-ink-muted' : 'stroke-accent-strong';
          const yy = original ? 6 : 16;
          return (
            <g key={original ? 'before' : 'after'}>
              {!original && (
                <rect
                  x={x(a.left)}
                  width={x(a.right) - x(a.left)}
                  y="21"
                  height="80"
                  className="fill-accent/10"
                />
              )}
              <line
                x1={x(a.left)}
                x2={x(a.right)}
                y1={yy}
                y2={yy}
                className={color}
                strokeWidth="2.5"
                strokeDasharray={original ? '4 2' : undefined}
              />
              <line
                x1={x(a.left)}
                x2={x(a.right)}
                y1={y(a.leftY)}
                y2={y(a.rightY)}
                className={color}
                strokeWidth="1.5"
                strokeDasharray={original ? '4 2' : undefined}
              />
              <line
                x1={x(q.apex)}
                x2={x(q.apex)}
                y1={yy}
                y2={y(points[q.apex][1])}
                className={color}
                strokeDasharray="2 2"
              />
            </g>
          );
        })}
      </svg>
      <figcaption className="flex justify-between">
        <span>{magnified ? '局部放大' : before ? '虚线 · 标准' : '标准未检出'}</span>
        <span className="text-accent-ink">实线 · 建议区间</span>
      </figcaption>
      <button
        type="button"
        className="mt-1 text-accent-ink hover:underline"
        aria-pressed={magnified}
        onClick={() => magnify((v) => !v)}
      >
        {magnified ? '恢复对照范围' : '放大建议峰'}
      </button>
    </figure>
  );
}

export default function ProposalView({
  suggestion,
  before,
  points,
}: {
  suggestion: Suggestion;
  before: ComparisonPeak | null;
  points?: DataPoint[];
}) {
  const { peak, evidence } = suggestion;
  const [title, reason] = descriptions[suggestion.action];
  const delta = before ? peak.integral.area - before.integral.area : null;
  const change = before && delta !== null ? (100 * delta) / before.integral.area : null;
  return (
    <div className="text-xs space-y-1.5 tabular-nums">
      <p className="font-medium text-accent-ink">{title} · 待独立复核</p>
      <p>{reason}</p>
      {points && <Profile points={points} before={before} after={peak} />}
      <table className="w-full text-right">
        <thead>
          <tr>
            <th className="text-left">测量</th>
            <th>标准</th>
            <th>建议</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td className="text-left">峰顶</td>
            <td>{before ? fmt(before.rt) : '—'}</td>
            <td>{fmt(peak.rt)}</td>
          </tr>
          <tr>
            <td className="text-left">左界</td>
            <td>{before ? fmt(before.integral.start) : '—'}</td>
            <td>{fmt(peak.integral.start)}</td>
          </tr>
          <tr>
            <td className="text-left">右界</td>
            <td>{before ? fmt(before.integral.end) : '—'}</td>
            <td>{fmt(peak.integral.end)}</td>
          </tr>
          <tr className="text-ink font-medium">
            <td className="text-left">面积</td>
            <td>{before ? fmt(before.integral.area) : '—'}</td>
            <td>{fmt(peak.integral.area)}</td>
          </tr>
        </tbody>
      </table>
      {delta !== null && change !== null && (
        <p>
          面积差 {fmt(delta)}（{fmt(change)}%）
        </p>
      )}
      <p>
        建议基线 · {bases[peak.integral.baseline]}
        <br />
        距预期时间 {fmt(evidence.deviation * 60)} 秒
      </p>
      {'extent' in evidence && (
        <p>
          搜索半径 {fmt(evidence.extent)} min · 评分差 {fmt(evidence.scoreGap)}
        </p>
      )}
      {'valleyDrop' in evidence && evidence.valleyDrop != null && (
        <p>峰间谷底降幅 {fmt(evidence.valleyDrop * 100)}%</p>
      )}
      {'asymmetry' in evidence && evidence.asymmetry != null && (
        <p>10% 峰高处右侧与左侧宽度比 {fmt(evidence.asymmetry)}</p>
      )}
      {'consecutive' in evidence && evidence.consecutive != null && <p>连续采样点 {evidence.consecutive} 个</p>}
      {'support' in evidence && <p>峰内连续响应占比 {fmt(100 * evidence.support)}%</p>}
      <p>时间单位为分钟。原质量分数仅适用于标准测量。</p>
    </div>
  );
}
