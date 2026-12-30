import { qualityCutoff } from '@/engine/weakPeakReview';
import type { NoiseReason } from '@/engine/specificity';
import { noiseDecision, type SpecificityAnnotation } from '@/engine/targetNoise';

const reasons: Record<NoiseReason, string> = {
  'repeated-background': '两侧有类似波动，预期位置的响应较弱，峰形支撑不足。',
  'displaced-impulse': '候选偏离预期时间，周围多处信号处于底值，响应只持续了少数采样点。',
  'under-sampled': '有效支撑点少，难以区分单次尖点和弱峰。',
  'weak-contrast': '周围有相近波动，候选与背景区分度低。',
  displaced: '峰顶远离预期，需排查邻峰或保留时间漂移。',
  'no-baseline': '背景变化太少，无法可靠估计局部对比度。',
  centered: '背景变化少，但预期位置有连续响应。请结合原始峰形判断。',
  supported: '目前证据不足以排除该候选。仍需核对原质量提示和积分边界。',
};
const captions = { retain: '保留候选', review: '建议复核', suppress: '建议不报告', absent: '未检出' };
const format = (n: number) => String(Number(n.toPrecision(4)));

export default function NoiseResult({ value }: { value: SpecificityAnnotation }) {
  const { check, companions, profile, advice } = value;
  if (check.decision === 'absent') return <p>弱峰判别 · 没有可核对的候选。</p>;
  const e = check.evidence;
  const decision = noiseDecision(value);
  return (
    <section
      aria-label="弱峰与噪声判别"
      className="rounded-md border border-line-strong bg-surface p-2 space-y-1.5 tabular-nums"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-1">
        <strong className="font-medium text-ink">弱峰判别</strong>
        <span className={decision === 'retain' ? 'text-ink' : 'font-medium text-accent-ink'}>
          {captions[decision]}
        </span>
      </div>
      <p>
        依据{value.basis === 'proposal' ? '干扰建议' : '原始测量'}
        {value.rt !== null && ' · 峰顶 ' + format(value.rt) + ' min'}
      </p>
      <p>
        {advice.reason === 'profile'
          ? '该候选的强度和形态都与历史置空参考相近。请核对重复背景。'
          : advice.reason === 'protected'
            ? '证据仍有冲突，保留候选并核查弱峰。'
            : advice.reason === 'companion'
              ? '其他通道在预期时间附近有稳定响应，当前候选与其错开。'
              : reasons[check.reason]}
      </p>
      <div className="grid grid-cols-2 gap-1 text-ink">
        <span>连续 {e.support} 点</span>
        <span>偏离 {format(e.offsetMinutes)} min</span>
        <span>背景波动 {e.backgroundBursts} 处</span>
        <span>对比度 {e.localContrast === null ? '未定' : format(e.localContrast)}</span>
      </div>
      {companions && (
        <p>
          同次进样 · {companions.available} 条可对照，{companions.supporting} 条支持当前峰顶
          {companions.nearestAnchor !== null && '，预期附近参考峰 ' + format(companions.nearestAnchor) + ' min'}
          。
        </p>
      )}
      {profile && (
        <div className="space-y-1">
          <p>
            历史参考 · 可用保留 {profile.usableRetained} 条，置空 {profile.usableRemoved} 条
          </p>
          {profile.decision === 'insufficient' ? (
            <p>可比参考不足，未据此排除候选。</p>
          ) : (
            <>
              {profile.nearestRemoved && (
                <p>
                  置空相似度 · 宽窗 {format(profile.nearestRemoved.wide)}，峰区{' '}
                  {format(profile.nearestRemoved.core)}
                </p>
              )}
              {profile.nearestRetained && (
                <p>
                  保留相似度 · 宽窗 {format(profile.nearestRetained.wide)}，峰区{' '}
                  {format(profile.nearestRetained.core)}
                </p>
              )}
              <p>有 {profile.repeatMatches} 条置空对照在两个窗口均高度相似。</p>
            </>
          )}
        </div>
      )}
      <details>
        <summary className="cursor-pointer text-accent-ink">查看判别依据</summary>
        <p>
          峰顶附近最多 9 点的有效支撑为 {format(e.effectiveScans)} 点，最低响应占{' '}
          {(100 * e.floorFraction).toFixed(1)}%。
        </p>
        <p>
          对比度用峰高相对两侧背景二阶差分的非零中位数估算。有效差分 {e.flankChanges} 个，少于 10 个时不作估计。
        </p>
        {e.zeroCurvature && <p>全程二阶差分绝对值的中位数为零，原信噪比可能虚高。</p>}
        {profile && (
          <p>宽窗为预期时间前后各 0.5 分钟，峰区为候选峰顶前后各 0.15 分钟。相似度同时考虑强度和形态。</p>
        )}
        {advice.reason === 'protected' && (
          <p>
            原质量分未低于 {qualityCutoff}{' '}
            或无法沿用时，单次参考或伴峰冲突不能否决候选。至少两条一致的独立置空对照才可另作提示。
          </p>
        )}
        {advice.reason === 'protected' && (
          <p>
            单条曲线的背景波动只能触发复核。伴峰冲突还需偏离至少 0.15 分钟和 4 个采样间隔，且连续支撑仅 1 至 4
            点。
          </p>
        )}
      </details>
      <p className="text-ink-muted">仅作提示，未更改测量或确认记录。</p>
    </section>
  );
}
