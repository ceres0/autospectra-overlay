import { useEffect, useRef, useState } from 'react';
import { Download, ScanSearch } from 'lucide-react';
import type { DataPoint } from '@/types/curve';
import type { AxisUnit, TargetJob, TargetReply, TargetReport, TargetRow } from '@/engine/targetBatch';
import type { TargetPeak, TargetWarning } from '@/engine/targeted';
import { saveFile } from '@/lib/platform';
import { useCurveStore } from '@/store';
import { useAnalysisStore } from '@/store/analysisStore';
import { useTargetReview } from './useTargetReview';
import type { TargetRevision } from '@/engine/targetReview';
import ReferenceSelection from './ReferenceSelection';
import { noiseDecision, type ControlAssignment } from '@/engine/targetNoise';
import NoiseResult from './NoiseResult';
import ProposalView from './ProposalView';
import TargetWorker from '@/workers/targeted.worker?worker';

const field =
  'mt-1 w-full rounded-md border border-line-strong bg-surface-raised px-2 py-1.5 text-ink tabular-nums';
const button =
  'flex w-full items-center justify-center gap-1 rounded-md border border-line-strong px-2 py-1.5 text-ink hover:bg-surface disabled:opacity-50';
const reasons: Record<TargetWarning, string> = {
  marginal: '未过选峰门槛，接近可检出范围',
  uncertain: '峰形或时间证据较弱',
  competing: '存在其他可能的候选峰',
  sensitive: '不同积分区间或基线的面积差异超过 10%',
  boundary: '区间触及采集边界',
};
const background = { raw: '原始端点连线', lower: '较低端点水平线', smoothed: '平滑端点连线' };
const fmt = (x: number) => String(Number(x.toPrecision(6)));

function Preview({ points, peak }: { points: DataPoint[]; peak: TargetPeak | TargetRevision }) {
  const w = peak.integral;
  if (!points[w.right] || !points[peak.apex]) return null;
  const pad = Math.max(3, Math.floor((w.right - w.left) * 0.18));
  const start = Math.max(0, w.left - pad),
    end = Math.min(points.length - 1, w.right + pad);
  let lo = Math.min(w.leftY, w.rightY),
    hi = Math.max(w.leftY, w.rightY);
  for (let i = start; i <= end; i++) {
    lo = Math.min(lo, points[i][1]);
    hi = Math.max(hi, points[i][1]);
  }
  const x = (i: number) => 6 + (238 * (points[i][0] - points[start][0])) / (points[end][0] - points[start][0]);
  const y = (v: number) => 79 - (68 * (v - lo)) / (hi - lo || 1);
  // Only decimate the preview. The worker measures every original point.
  const stride = Math.max(1, Math.ceil((end - start) / 1200));
  const indices = new Set([start, end, w.left, w.right, peak.apex]);
  for (let i = start; i < end; i += stride) indices.add(i);
  const line = Array.from(indices)
    .sort((a, b) => a - b)
    .map((i) => x(i) + ',' + y(points[i][1]))
    .join(' ');
  return (
    <svg viewBox="0 0 250 88" className="w-full h-24" role="img" aria-label="靶向峰原始信号、区间与基线">
      <rect x={x(w.left)} width={x(w.right) - x(w.left)} y="4" height="80" className="fill-accent/10" />
      <polyline points={line} className="fill-none stroke-accent-strong" strokeWidth="1.5" />
      <line
        x1={x(w.left)}
        x2={x(w.right)}
        y1={y(w.leftY)}
        y2={y(w.rightY)}
        className="stroke-ink-muted"
        strokeDasharray="4 2"
      />
      <circle cx={x(peak.apex)} cy={y(points[peak.apex][1])} r="3" className="fill-accent-strong" />
    </svg>
  );
}
function Detail({ row, points }: { row: TargetRow; points?: DataPoint[] }) {
  if ('problem' in row) return <p className="text-danger-ink">本条未计算 · {row.problem}</p>;
  const { peak, reason, score, quality, spread, warnings, candidates } = row.result;
  return (
    <div className="space-y-1 tabular-nums">
      {peak && (
        <>
          {points && <Preview points={points} peak={peak} />}
          <strong className="text-ink font-medium">
            峰顶 {fmt(peak.rt)} min · 面积 {fmt(peak.integral.area)}
          </strong>
          <p>
            区间 {fmt(peak.integral.start)} 至 {fmt(peak.integral.end)} min
          </p>
          <p>
            {background[peak.integral.baseline]} · 平滑尺度 {peak.integral.scale} 点
          </p>
          {spread != null && <p>候选区间面积最大偏差 {fmt(spread * 100)}%</p>}
        </>
      )}
      {!peak && (
        <p className="font-medium text-ink">
          {reason === 'weak' ? '选峰证据不足，未定量' : '范围内没有可用的正峰'}
        </p>
      )}
      <p>
        候选 {candidates} 个{score != null && ' · 选峰分 ' + score.toFixed(3)}
      </p>
      {quality && (
        <p className="font-medium text-ink">
          {quality.recommend ? '建议保留' : '暂缓报告，请复核'} · 质量分 {quality.score.toFixed(3)}
        </p>
      )}
      {row.priority?.flagged && (
        <p className="text-accent-ink">优先核查选峰与面积 · 复核排序分 {row.priority.score.toFixed(3)}</p>
      )}
      {row.secondLook && (
        <div className="rounded-md border border-line-strong p-2">
          <p className="font-medium text-ink">规则与模型有分歧，优先复核</p>
          {row.secondLook.apex === peak?.apex ? (
            <p>固定形态规则也找到了此峰，请核对暂缓建议。</p>
          ) : (
            <>
              <p>
                规则峰顶 {fmt(row.secondLook.rt)} min · 面积 {fmt(row.secondLook.integral.area)}
              </p>
              <p>
                区间 {fmt(row.secondLook.integral.start)} 至 {fmt(row.secondLook.integral.end)} min
              </p>
              {points && <Preview points={points} peak={row.secondLook} />}
              <p>此峰仅供对照，未加入主结果。</p>
            </>
          )}
        </div>
      )}
      {!!warnings?.length && (
        <ul className="space-y-1 rounded-md bg-accent-subtle text-accent-ink p-2">
          {warnings.map((k) => (
            <li key={k}>复核 · {reasons[k]}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function rowLabel(r: TargetRow) {
  if ('problem' in r) return '输入异常';
  if (r.specificity && noiseDecision(r.specificity) === 'suppress') return '疑似干扰或噪声';
  if (r.specificity && noiseDecision(r.specificity) === 'review') return '弱峰复核';
  if (r.proposal && 'peak' in r.proposal) return '干扰复核';
  if (r.secondLook) return '规则分歧';
  if (r.priority?.flagged) return '优先复核';
  if (!r.result.peak) return r.result.warnings?.length ? '临界未检出' : '未检出';
  if (!r.result.quality?.recommend) return '暂缓报告';
  return r.result.warnings?.length ? '复核提示' : '建议保留';
}

export default function TargetedAnalysis() {
  const { curves, stagingOrder, visibleCurves } = useCurveStore();
  const revision = useAnalysisStore((s) => s.workspaceRevision);
  const [time, setTime] = useState('');
  const [unit, setUnit] = useState<AxisUnit>('min');
  const [compare, setCompare] = useState(false);
  const [noise, setNoise] = useState(false);
  const [references, setReferences] = useState<ControlAssignment[]>([]);
  const [sameInjection, setSameInjection] = useState(false);
  const [report, setReport] = useState<TargetReport>();
  const [processed, setProcessed] = useState<number>();
  const [selected, select] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const worker = useRef<Worker>();
  const epoch = useRef(0);
  const ids = stagingOrder.filter((id) => visibleCurves[id] && curves[id]);
  const measuredCount = ids.length - references.length;
  const selectedId = ids[(report?.rows[selected]?.curve ?? selected + 1) - 1];
  const review = useTargetReview(report, selected, curves[selectedId]?.data);
  const center = Number(time);
  const ready = ids.length > 0 && !!time.trim() && Number.isFinite(center) && center >= 0;
  const busy = processed != null;
  const measured = report?.rows.filter((r) => 'result' in r && r.result.peak).length;
  const held = report?.rows.filter((r) => 'result' in r && r.result.quality?.recommend === false).length;
  const invalid = report?.rows.filter((r) => 'problem' in r).length;

  function stop() {
    epoch.current++;
    worker.current?.terminate();
    worker.current = undefined;
  }
  // The declaration only covers the current selection and method.
  useEffect(() => {
    setSameInjection(false);
    setReferences((previous) => (previous.length ? [] : previous));
  }, [curves, stagingOrder, visibleCurves, revision, time, unit, compare, noise]);
  useEffect(() => {
    setProcessed(undefined);
    setReport(undefined);
    setError('');
    setNotice('');
    select(0);
    return stop;
  }, [curves, stagingOrder, visibleCurves, revision, time, unit, compare, noise, sameInjection, references]);

  function run() {
    if (!ready || busy) return;
    stop();
    setError('');
    setNotice('');
    setReport(undefined);
    select(0);
    setProcessed(0);
    function fail() {
      stop();
      setProcessed(undefined);
      setError('本机分析中断，请检查数据量和浏览器的 Worker 支持。');
    }
    try {
      const instance = new TargetWorker();
      worker.current = instance;
      instance.onmessage = ({ data }: MessageEvent<TargetReply>) => {
        if (instance !== worker.current) return;
        if (data.kind === 'progress') {
          setProcessed(data.processed);
          return;
        }
        stop();
        setProcessed(undefined);
        if (data.kind === 'problem') setError(data.message);
        else setReport(data.report);
      };
      instance.onerror = instance.onmessageerror = () => {
        if (instance === worker.current) fail();
      };
      const job: TargetJob = {
        center,
        unit,
        checkInterference: compare,
        specificity: compare && noise ? (sameInjection ? 'same-injection' : 'single') : undefined,
        controls: compare && noise ? references : undefined,
        signals: ids.map((id) => curves[id].data),
      };
      instance.postMessage(job);
    } catch {
      fail();
    }
  }

  async function save() {
    if (!report) return;
    const ticket = epoch.current;
    try {
      const saved = await saveFile(
        JSON.stringify(
          {
            ...report,
            manualReviews: review.committed,
            ...(report.comparison ? { acceptedInterferenceCurves: review.approvals } : {}),
          },
          null,
          2,
        ),
        'autospectra-target.json',
        {
          filters: [{ name: 'JSON', extensions: ['json'] }],
        },
      );
      if (saved && epoch.current === ticket) setNotice('已导出所有测量与建议，不含曲线名称和原始采样。');
    } catch {
      if (epoch.current === ticket) setError('保存失败，请重试。');
    }
  }

  const flagged = report?.rows.flatMap((r, i) => ('result' in r && r.secondLook ? [i] : [])) ?? [];
  const queue =
    report?.rows
      .flatMap((r, i) => ('result' in r && r.priority?.flagged ? [{ i, score: r.priority.score }] : []))
      .sort((a, b) => b.score - a.score || a.i - b.i) ?? [];
  const noiseQueue =
    report?.rows
      .flatMap((r, i) => {
        if (!('result' in r) || !r.specificity) return [];
        const kind = noiseDecision(r.specificity);
        return kind === 'review' || kind === 'suppress' ? [{ i, kind }] : [];
      })
      .sort((a, b) => Number(b.kind === 'suppress') - Number(a.kind === 'suppress') || a.i - b.i) ?? [];
  const focus = report?.rows[selected];
  const comparison = focus && 'result' in focus ? focus.proposal : undefined;
  const proposed = comparison && 'peak' in comparison ? comparison : undefined;
  const changed =
    report?.rows.flatMap((r, i) => ('result' in r && r.proposal && 'peak' in r.proposal ? [i] : [])) ?? [];
  return (
    <details className="rounded-md border border-line bg-surface-raised px-2.5 text-xs leading-relaxed">
      <summary className="flex items-center gap-1.5 cursor-pointer py-2 font-medium text-ink">
        <ScanSearch size={15} className="text-accent-ink" /> 靶向峰分析{' '}
        <span className="text-ink-muted font-normal">MRM 试验</span>
      </summary>
      <div className="space-y-2 pb-2">
        <p>适用于同一目标的单通道曲线。请填写方法预期时间，按全程原始信号在前后 0.5 分钟内找一个峰。</p>
        <div className="grid grid-cols-2 gap-2">
          <label>
            预期峰顶 (min)
            <input
              className={field}
              type="number"
              min="0"
              step="any"
              value={time}
              placeholder="例如 2.3"
              onChange={(e) => setTime(e.target.value)}
            />
          </label>
          <label>
            原始 X 单位
            <select
              className={field}
              value={unit}
              onChange={(e) => setUnit(e.target.value === 's' ? 's' : 'min')}
            >
              <option value="min">分钟</option>
              <option value="s">秒</option>
            </select>
          </label>
        </div>
        <label className="flex items-center gap-1.5 text-ink">
          <input
            className="accent-accent-strong"
            type="checkbox"
            checked={compare}
            onChange={(e) => setCompare(e.target.checked)}
          />{' '}
          比较干扰峰和积分边界
        </label>
        {compare && <p>仅在本机提出备选。标准未检出时，可能在前后最多 1.75 分钟内继续搜索。原结果保留。</p>}
        {compare && (
          <div className="space-y-1.5 border-l border-line-strong pl-2.5">
            <label className="flex items-center gap-1.5 text-ink">
              <input
                type="checkbox"
                className="accent-accent-strong"
                checked={noise}
                onChange={(e) => setNoise(e.target.checked)}
              />
              区分弱峰与噪声
            </label>
            {noise && <p>优先检查干扰建议峰，无建议时检查原峰。可查看全部原值。</p>}
            {noise && ids.length >= 3 && (
              <ReferenceSelection
                key={revision + '-' + unit + '-' + time + '-' + ids.join('|')}
                names={ids.map((id) => curves[id].displayName || curves[id].name)}
                assignments={references}
                update={(list) => {
                  setReferences(list);
                  setSameInjection(false);
                }}
              />
            )}
            {noise && measuredCount >= 2 && (
              <>
                <label className="flex items-start gap-1.5 text-ink">
                  <input
                    type="checkbox"
                    className="mt-1 accent-accent-strong"
                    checked={sameInjection}
                    onChange={(e) => setSameInjection(e.target.checked)}
                  />
                  确认全部待测曲线为同次进样、同一目标的不同通道，启用互证
                </label>
                <p>不同样本、重复进样或不同目标请勿勾选。</p>
              </>
            )}
          </div>
        )}
        <button
          type="button"
          disabled={!busy && !ready}
          className={button}
          onClick={
            busy
              ? () => {
                  stop();
                  setProcessed(undefined);
                  setNotice('已取消。');
                }
              : run
          }
        >
          {busy ? '取消靶向分析' : '在本机分析 ' + measuredCount + ' 条曲线'}
        </button>
        {processed != null && (
          <progress aria-label="靶向分析进度" className="w-full" max={measuredCount || 1} value={processed} />
        )}
        {error && (
          <p role="alert" className="text-danger-ink">
            {error}
          </p>
        )}
        {report && focus && (
          <section aria-label="靶向测量结果" className="space-y-2 border-t border-line pt-2">
            <p role="status" className="font-medium text-ink">
              已定量 {measured}/{report.rows.length} · 暂缓 {held} · 异常 {invalid}
            </p>
            {report.specificity && (
              <p>
                {report.specificity.mode === 'single' ? '单通道判别' : '同次进样互证'} · 建议不报告{' '}
                {noiseQueue.filter((x) => x.kind === 'suppress').length} · 建议复核{' '}
                {noiseQueue.filter((x) => x.kind === 'review').length}
              </p>
            )}
            {noiseQueue.length > 0 && (
              <button
                type="button"
                className="block text-accent-ink hover:underline"
                onClick={() =>
                  select(noiseQueue[(noiseQueue.findIndex((x) => x.i === selected) + 1) % noiseQueue.length].i)
                }
              >
                下一条弱峰或噪声提示（{noiseQueue.length} 条）
              </button>
            )}
            {report.comparison && changed.length > 0 && (
              <button
                type="button"
                className="text-accent-ink hover:underline"
                onClick={() => select(changed.find((i) => i > selected) ?? changed[0])}
              >
                下一条干扰建议（{changed.length} 条，已确认 {review.approvals.length} 条）
              </button>
            )}
            {queue.length > 0 && (
              <button
                type="button"
                className="block text-accent-ink hover:underline"
                onClick={() => select(queue[(queue.findIndex((q) => q.i === selected) + 1) % queue.length].i)}
              >
                按风险查看定量（优先 {queue.length} 条）
              </button>
            )}
            {flagged.length > 0 && (
              <button
                type="button"
                className="text-accent-ink hover:underline"
                onClick={() => select(flagged.find((i) => i > selected) ?? flagged[0])}
              >
                查看下一个分歧项（共 {flagged.length} 条）
              </button>
            )}
            <label className="block">
              查看曲线
              <select className={field} value={selected} onChange={(e) => select(Number(e.target.value))}>
                {report.rows.map((r, i) => (
                  <option key={r.curve} value={i}>
                    曲线 {r.curve} · {rowLabel(r)}
                  </option>
                ))}
              </select>
            </label>
            <Detail row={focus} points={curves[selectedId]?.data} />
            {'result' in focus && focus.specificity && <NoiseResult value={focus.specificity} />}
            {'result' in focus && focus.specificityError && (
              <p role="alert" className="text-danger-ink">
                {focus.specificityError}
              </p>
            )}
            {'result' in focus && focus.comparisonError && (
              <p role="alert" className="text-danger-ink">
                {focus.comparisonError}
              </p>
            )}
            {comparison && !proposed && <p>干扰复核未发现有足够依据的调整。</p>}
            {'result' in focus && proposed && (
              <section
                aria-label="干扰峰对照"
                className="rounded-md border border-line-strong bg-surface p-2 space-y-2"
              >
                <ProposalView
                  key={focus.curve}
                  suggestion={proposed}
                  before={focus.result.peak}
                  points={curves[selectedId]?.data}
                />
                {review.current ? (
                  <p>本条已有自定义复核，撤回后可以确认建议。</p>
                ) : (
                  !review.draft && (
                    <>
                      <button
                        type="button"
                        className={button}
                        onClick={() => {
                          review.accept();
                          setNotice(
                            review.approved ? '已撤回建议确认。' : '已确认此建议，和原始测量分开导出。',
                          );
                        }}
                      >
                        {review.approved ? '撤回建议确认' : '确认单列此建议'}
                      </button>
                      {!review.approved && (
                        <button
                          type="button"
                          className={button}
                          onClick={() => {
                            review.open(proposed.peak, 'interference');
                            setNotice('');
                          }}
                        >
                          试算建议峰边界
                        </button>
                      )}
                    </>
                  )
                )}
              </section>
            )}
            {review.current && (
              <div aria-label="已确认靶向复核" className="rounded-md border border-line-strong p-2 space-y-1">
                <p className="text-ink font-medium">
                  已确认复核 ·{' '}
                  {review.current.source === 'rule'
                    ? '规则提示峰'
                    : review.current.source === 'interference'
                      ? '干扰建议峰'
                      : '原测量峰'}
                </p>
                <p>
                  区间 {fmt(review.current.integral.start)} 至 {fmt(review.current.integral.end)} min
                </p>
                <p>
                  面积 {fmt(review.current.integral.area)} · 变化 {fmt(review.current.relativeChangePct)}%
                </p>
                <button
                  type="button"
                  className="text-accent-ink hover:underline"
                  onClick={() => {
                    review.revert();
                    setNotice('已撤回本条复核。');
                  }}
                >
                  撤回复核
                </button>
              </div>
            )}
            {'result' in focus && !review.draft && !review.approved && (
              <div className="space-y-1">
                {focus.result.peak && (
                  <button
                    type="button"
                    className={button}
                    onClick={() => {
                      if (focus.result.peak) review.open(focus.result.peak, 'measurement');
                      setNotice('');
                    }}
                  >
                    试算积分边界
                  </button>
                )}
                {focus.secondLook && focus.secondLook.apex !== focus.result.peak?.apex && (
                  <button
                    type="button"
                    className={button}
                    onClick={() => {
                      if (focus.secondLook) review.open(focus.secondLook, 'rule');
                      setNotice('');
                    }}
                  >
                    试算规则提示峰
                  </button>
                )}
              </div>
            )}
            {review.draft && (
              <section
                aria-label="试算靶向积分"
                className="rounded-md border border-line-strong p-2 space-y-1.5"
              >
                <div className="flex justify-between items-center">
                  <strong className="font-medium text-ink">
                    {review.draft.source === 'rule'
                      ? '规则提示峰'
                      : review.draft.source === 'interference'
                        ? '干扰建议峰'
                        : '原测量峰'}{' '}
                    · 试算
                  </strong>
                  <button type="button" onClick={review.cancel} className="text-accent-ink hover:underline">
                    取消试算
                  </button>
                </div>
                <p>边界就近吸附到采样点，改用原始端点连线作基线。仅导出已确认的复核。</p>
                <div className="grid grid-cols-2 gap-2">
                  <label>
                    左界 (min)
                    <input
                      className={field}
                      type="number"
                      step="any"
                      value={review.draft.left}
                      onChange={(e) => review.edit('left', e.target.value)}
                    />
                  </label>
                  <label>
                    右界 (min)
                    <input
                      className={field}
                      type="number"
                      step="any"
                      value={review.draft.right}
                      onChange={(e) => review.edit('right', e.target.value)}
                    />
                  </label>
                </div>
                <button
                  type="button"
                  className={button}
                  disabled={review.working || !review.draft.left.trim() || !review.draft.right.trim()}
                  onClick={review.tryBounds}
                >
                  {review.working ? '正在试算…' : '查看试算'}
                </button>
                {review.draft.error && (
                  <p role="alert" className="text-danger-ink">
                    {review.draft.error}
                  </p>
                )}
                {review.draft.preview && (
                  <>
                    {curves[selectedId] && (
                      <Preview peak={review.draft.preview} points={curves[selectedId].data} />
                    )}
                    <p>
                      实际区间 {fmt(review.draft.preview.integral.start)} 至{' '}
                      {fmt(review.draft.preview.integral.end)} min
                    </p>
                    <p>
                      原面积 {fmt(review.draft.preview.originalArea)} · 试算{' '}
                      {fmt(review.draft.preview.integral.area)}
                    </p>
                    <p>
                      差额 {fmt(review.draft.preview.difference)}（{fmt(review.draft.preview.relativeChangePct)}
                      %）
                    </p>
                    <button
                      type="button"
                      className={button}
                      onClick={() => {
                        review.keep();
                        setNotice('已单列复核结果，原始测量不变。请及时导出。');
                      }}
                    >
                      {review.current ? '确认替换本条复核' : '确认保留复核'}
                    </button>
                  </>
                )}
              </section>
            )}
            <p>
              面积单位为响应值 × 秒。选峰门槛 {report.detectionThreshold}，质量门槛 {report.qualityThreshold}
              。分数仅供排序。
            </p>
            <button type="button" className={button} onClick={() => void save()}>
              <Download size={13} /> 导出靶向结果
            </button>
          </section>
        )}
        {notice && <p role="status">{notice}</p>}
        <p>离线模型以公开 MRM 数据训练，未针对当前方法验证。请独立复核，不覆盖通用积分。</p>
      </div>
    </details>
  );
}
