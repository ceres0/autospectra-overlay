import { blankReferences, evaluateReference, isLinked, type ReferenceJob, type ReferenceReply } from '@/engine/referenceCheck';
import type { DataPoint } from '@/types/curve';

async function fingerprint(data: DataPoint[]) {
  if (!crypto.subtle) throw new Error('浏览器不支持数据绑定，请使用本机地址或 HTTPS 打开的页面。');
  const payload = new TextEncoder().encode(JSON.stringify(data));
  const hash = await crypto.subtle.digest('SHA-256', payload);
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function run(job: ReferenceJob): Promise<ReferenceReply> {
  const signals = job.task === 'blank' ? job.signals : job.input.signals;
  let value: unknown;
  if (job.task === 'compare') {
    try { value = JSON.parse(job.text.replace(/^\uFEFF/, '')); }
    catch { return { type: 'problem', message: '标注不是完整的 JSON，请检查文件格式。' }; }
  }
  const keys: string[] = [];
  if (job.task === 'blank' || isLinked(value)) {
    for (const samples of signals) keys.push(await fingerprint(samples));
  }
  if (job.task === 'blank') {
    return { type: 'template', text: JSON.stringify(blankReferences(signals, keys), null, 2) };
  }
  return { type: 'evaluated', report: evaluateReference(value, job.input, keys) };
}

self.onmessage = async ({ data }: MessageEvent<ReferenceJob>) => {
  let reply: ReferenceReply;
  try { reply = await run(data); }
  catch (error) {
    reply = { type: 'problem', message: error instanceof Error ? error.message : '核对失败，请检查文件。' };
  }
  self.postMessage(reply);
};
