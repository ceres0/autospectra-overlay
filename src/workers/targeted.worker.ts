import { targetBatch, type TargetJob, type TargetReply } from '@/engine/targetBatch';

function send(reply: TargetReply) {
  self.postMessage(reply);
}

self.onmessage = ({ data }: MessageEvent<TargetJob>) => {
  try {
    const report = targetBatch(data, (processed) => send({ kind: 'progress', processed }));
    send({ kind: 'done', report });
  } catch (error) {
    send({ kind: 'problem', message: error instanceof Error ? error.message : '靶向分析失败。' });
  }
};
