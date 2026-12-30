import { previewRevision, type RevisionReply, type TargetReviewRequest } from '@/engine/targetReview';

self.onmessage = ({ data }: MessageEvent<TargetReviewRequest>) => {
  let reply: RevisionReply;
  try {
    reply = { preview: previewRevision(data) };
  } catch (error) {
    reply = { error: error instanceof Error ? error.message : '无法计算该区间。' };
  }
  self.postMessage(reply);
};
