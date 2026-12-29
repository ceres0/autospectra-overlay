import VerificationWorker from '@/workers/verifyMeasurement.worker?worker';
import type { Reproduction, ReproductionResult } from '@/engine/verifyMeasurement';

const problems = {
  shape: '曲线或参数', range: '范围或位移', peaks: '峰界或峰参数', area: '面积或占比',
  summary: '测量汇总', measurement: '测量', control: '初始阈值对照',
};

export function verifyTask(request: Reproduction, abort: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (abort.aborted) { reject(new Error('已取消复算。')); return; }
    const worker = new VerificationWorker();
    const timeout = setTimeout(() => finish('浏览器复算超时，未载入。'), 30_000);
    const cancel = () => finish('已取消复算，未载入。');
    function finish(problem?: string) {
      clearTimeout(timeout);
      abort.removeEventListener('abort', cancel);
      worker.terminate();
      if (problem) reject(new Error(problem));
      else resolve();
    }
    abort.addEventListener('abort', cancel, { once: true });
    worker.onmessage = ({ data }: MessageEvent<ReproductionResult>) => {
      if (data?.ok === true && data.curves === request.input.curves.length) { finish(); return; }
      if (!data || data.ok !== false) { finish('复算响应无效，未载入。'); return; }
      const curve = data.index == null ? '' : '曲线 ' + (data.index + 1) + ' 的';
      finish(curve + problems[data.issue] + '与浏览器复算不符，未载入。请核对原始采样和任务记录。');
    };
    worker.onerror = worker.onmessageerror = () => finish('浏览器复算异常，未载入。');
    try { worker.postMessage(request); }
    catch { finish('无法发送本机复算请求，未载入。'); }
  });
}
