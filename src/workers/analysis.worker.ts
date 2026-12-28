import { runAnalysis, type AnalysisInput, type WorkerResult } from '@/engine/analysis';

self.onmessage = (event: MessageEvent<AnalysisInput>) => {
  let message: WorkerResult;
  try {
    message = { result: runAnalysis(event.data) };
  } catch (error) {
    message = { error: error instanceof Error ? error.message : '分析失败' };
  }
  self.postMessage(message);
};
