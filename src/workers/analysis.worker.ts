import { runAnalysis, type AnalysisInput, type WorkerResult, type Timings } from '@/engine/analysis';

self.onmessage = (event: MessageEvent<AnalysisInput>) => {
  let message: WorkerResult;
  try {
    const start = performance.now();
    const tools: Timings['tools'] = {};
    let stageStart = start;
    const result = runAnalysis(event.data, progress => {
      if (!progress.processed) stageStart = performance.now();
      if (progress.processed === progress.total) {
        tools[progress.tool] = performance.now() - stageStart;
      }
      self.postMessage({ progress });
    });
    message = { result, timings: { durationMs: performance.now() - start, tools } };
  } catch (error) {
    message = { error: error instanceof Error ? error.message : '分析失败' };
  }
  self.postMessage(message);
};
