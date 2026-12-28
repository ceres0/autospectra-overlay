import { readFileSync } from 'node:fs';
import { evaluatePeaks } from '../src/engine/evaluation.ts';

function readDataset(): unknown {
  if (process.argv.length !== 3) throw new Error('用法：npm run evaluate -- <标注文件.json>');
  try {
    return JSON.parse(readFileSync(process.argv[2], 'utf8'));
  } catch {
    throw new Error('无法读取标注文件，请检查路径和 JSON 格式');
  }
}

try {
  console.log(JSON.stringify(evaluatePeaks(readDataset()), null, 2));
} catch (err) {
  console.error(err instanceof Error ? err.message : '评估失败');
  process.exitCode = 1;
}
