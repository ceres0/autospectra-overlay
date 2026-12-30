import { useEffect, useRef, useState } from 'react';
import type { DataPoint } from '@/types/curve';
import type { TargetReport } from '@/engine/targetBatch';
import type { ComparisonPeak } from '@/engine/transfer';
import type { RevisionReply, TargetReviewRequest, TargetRevision } from '@/engine/targetReview';
import ReviewWorker from '@/workers/targetReview.worker?worker';

interface Draft {
  peak: ComparisonPeak;
  source: TargetReviewRequest['source'];
  left: string;
  right: string;
  preview?: TargetRevision;
  error?: string;
}

export function useTargetReview(report: TargetReport | undefined, index: number, points?: DataPoint[]) {
  const [draft, setDraft] = useState<Draft>();
  const [committed, setCommitted] = useState<TargetRevision[]>([]);
  const [approvals, setApprovals] = useState<number[]>([]);
  const [working, setWorking] = useState(false);
  const worker = useRef<Worker>();
  function stop() {
    worker.current?.terminate();
    worker.current = undefined;
  }
  function cancel() {
    stop();
    setWorking(false);
    setDraft(undefined);
  }
  useEffect(() => {
    setCommitted([]);
    setApprovals([]);
  }, [report]);
  useEffect(() => {
    cancel();
    return stop;
  }, [report, index, points]);
  const row = report?.rows[index];
  const current = committed.find((r) => r.curve === row?.curve);
  const approved = !!row && approvals.includes(row.curve);
  function accept() {
    if (!row || !('result' in row) || !row.proposal || !('peak' in row.proposal) || current || draft) return;
    setApprovals((list) =>
      list.includes(row.curve)
        ? list.filter((id) => id !== row.curve)
        : [...list, row.curve].sort((a, b) => a - b),
    );
  }
  function open(peak: ComparisonPeak, source: Draft['source']) {
    if (approved) return;
    cancel();
    const last = current?.source === source ? current.integral : peak.integral;
    setDraft({ peak, source, left: String(last.start), right: String(last.end) });
  }
  function edit(side: 'left' | 'right', text: string) {
    stop();
    setWorking(false);
    setDraft((d) => d && { ...d, [side]: text, preview: undefined, error: undefined });
  }
  function tryBounds() {
    if (!report || !points || !draft || !row || working || 'problem' in row) return;
    const { left, right, source, peak } = draft;
    if (!left.trim() || !right.trim()) return;
    const job: TargetReviewRequest = {
      curve: row.curve,
      source,
      points,
      peak,
      unit: report.unit,
      requestedMinutes: [Number(left), Number(right)],
    };
    stop();
    setWorking(true);
    function fail() {
      stop();
      setWorking(false);
      setDraft((d) => d && { ...d, preview: undefined, error: '本次试算中断，请重试。' });
    }
    try {
      const instance = new ReviewWorker();
      worker.current = instance;
      instance.onmessage = ({ data }: MessageEvent<RevisionReply>) => {
        if (instance !== worker.current) return;
        stop();
        setWorking(false);
        setDraft(
          (d) =>
            d && {
              ...d,
              error: 'error' in data ? data.error : undefined,
              preview: 'preview' in data ? data.preview : undefined,
            },
        );
      };
      instance.onerror = instance.onmessageerror = () => {
        if (instance === worker.current) fail();
      };
      instance.postMessage(job);
    } catch {
      fail();
    }
  }
  function keep() {
    const preview = draft?.preview;
    if (!row || !preview || preview.curve !== row.curve || working || approved) return;
    setCommitted((list) =>
      [...list.filter((r) => r.curve !== preview.curve), preview].sort((a, b) => a.curve - b.curve),
    );
    cancel();
  }
  function revert() {
    setCommitted((list) => list.filter((r) => r.curve !== row?.curve));
    cancel();
  }
  return {
    current,
    committed,
    approved,
    approvals,
    accept,
    draft,
    working,
    open,
    edit,
    tryBounds,
    keep,
    cancel,
    revert,
  };
}
