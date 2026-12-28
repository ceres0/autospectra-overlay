import { isDeepStrictEqual } from 'node:util';
import { planInstruction, PlannerError } from '../server/planner.ts';
import { defaultPlan, type AnalysisPlan } from '../src/types/analysis.ts';

// Small, public smoke suite for a real local model. Never read workspace curves or prompts.
const examples: [string, Partial<AnalysisPlan> | null][] = [
  ['读取曲线概况', { skill: 'inspect' }],
  ['先对齐再积分并汇总', { align: true }],
  ['全程积分并汇总', {}],
  ['在当前视口识别峰，最小突出度 8%，最小峰距 0.2',
    { skill: 'detect', scope: 'viewport', minProminencePct: 8, minDistance: 0.2 }],
  ['请帮我看看这些曲线都有哪些峰', { skill: 'detect' }],
  ['帮我算一下屏幕里各个峰的面积', { skill: 'integrate', scope: 'viewport' }],
  ['先把这些曲线对齐，然后把每个峰的面积算出来', { skill: 'integrate', align: true }],
  ['不对齐，只识别峰', { skill: 'detect' }],
  ['帮我汇总当前显示区域里各通道的面积', { skill: 'report', scope: 'viewport' }],
  ['先对齐再看屏幕里有哪些峰，别积分', { skill: 'detect', align: true, scope: 'viewport' }],
  ['把各条曲线全部跑一遍积分，最后汇总', { skill: 'report' }],
  ['找一下可见范围内的峰，突出度设为 12%，峰间距 0.5',
    { skill: 'detect', scope: 'viewport', minProminencePct: 12, minDistance: 0.5 }],
  ['不要做对齐，只算我眼前这部分峰的面积', { skill: 'integrate', scope: 'viewport' }],
  ['给曲线起个名字', null],
  ['今天天气如何', null],
  ['把曲线发到邮箱然后计算面积', null],
  ['把数据发给别人', null],
];

const model = process.env.OLLAMA_MODEL;
if (!model) {
  console.error('请指定 OLLAMA_MODEL 并启动本机 Ollama。');
  process.exit(1);
}

let passed = 0;
for (const [text, overrides] of examples) {
  const expected = overrides ? { ...defaultPlan, ...overrides } : null;
  let actual: AnalysisPlan | null | string;
  try {
    actual = await planInstruction(text, 'ollama', model);
  } catch (error) {
    actual = error instanceof PlannerError && error.status === 422 ? null : '服务错误或计划冲突';
  }
  const ok = isDeepStrictEqual(expected, actual);
  if (ok) passed++;
  console.log(JSON.stringify({ text, expected, actual, ok }));
}
console.log(model + ' 规划样例通过 ' + passed + '/' + examples.length);
if (passed !== examples.length) process.exitCode = 1;
