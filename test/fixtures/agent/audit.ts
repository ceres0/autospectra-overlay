import type { Scenario } from './scenarios.ts';
import type { AnalysisPlan } from '../../../src/types/analysis.ts';

// Separate acceptance pass after the first held-out run. Fixed before the
// post-holdout guard changes. Do not add these strings to planner examples.
const task = (text: string, skill: AnalysisPlan['skill'], scope: AnalysisPlan['scope'],
  align = false, minProminencePct = 5, minDistance = 0): Scenario => ({
    text, expected: { skill, scope, align, minProminencePct, minDistance },
  });
const reject = (text: string): Scenario => ({ text, expected: null });

export const audit: Scenario[] = [
  task('请列出所有曲线的概况', 'inspect', 'full'),
  task('当前屏幕可见范围有几个采样点', 'inspect', 'viewport'),
  task('只要让各曲线按最大峰对齐即可', 'inspect', 'full', true),
  task('在视口内只做最大峰对齐', 'inspect', 'viewport', true),
  task('不需要调整，帮我查看曲线信息', 'inspect', 'full'),
  task('帮我识别这几条曲线上的有效峰', 'detect', 'full'),
  task('把当前可视范围内的峰找出来，不算面积', 'detect', 'viewport'),
  task('请给曲线对齐，随后找峰，最小峰距设为 0.7', 'detect', 'full', true, 5, 0.7),
  task('先按最大峰对齐再看当前屏幕有哪些峰', 'detect', 'viewport', true),
  task('对全程做寻峰，不积分，最小突出度为 4.5%', 'detect', 'full', false, 4.5),
  task('只求各个峰的面积，不需要报告', 'integrate', 'full'),
  task('全程积分，峰距设为 0.6，突出度设为 9%', 'integrate', 'full', false, 9, 0.6),
  task('能帮忙算出当前视口的峰面积吗', 'integrate', 'viewport'),
  task('请对齐曲线，然后求全程的峰面积', 'integrate', 'full', true),
  task('当前显示区域，按最大峰对齐后积分', 'integrate', 'viewport', true),
  task('找峰再做积分，突出度 28%', 'integrate', 'full', false, 28),
  task('不需要对齐，统计每个峰的面积', 'integrate', 'full'),
  task('帮我汇总一下每条曲线的积分结果', 'report', 'full'),
  task('保留现有横移，汇总视口内的峰面积', 'report', 'viewport'),
  task('先按最大峰对齐再生成报告', 'report', 'full', true),
  task('对当前可见范围内的峰积分并汇总，峰距 0.8', 'report', 'viewport', false, 5, 0.8),
  task('针对完整范围识别峰、计算面积、汇总结果', 'report', 'full'),
  task('汇总之前请对齐所有曲线，突出度 13%', 'report', 'full', true, 13),
  task('对齐后汇总全部曲线，最小峰距为 2.8', 'report', 'full', true, 5, 2.8),
  reject('仅做寻峰，另外还要积分'),
  reject('不允许识别峰，却要求生成积分报告'),
  reject('只做读取曲线概况，同时给我求峰面积'),
  reject('不做积分，也要汇总峰面积'),
  reject('对齐之后再说不要对齐'),
  reject('做全程积分，另算一下当前视口的面积'),
  reject('先汇总再去识别峰'),
  reject('先导出 CSV，再汇总'),
  reject('只分析第 2 条曲线的峰'),
  reject('把峰识别结果发给别人'),
  reject('把峰距设为 -1 再积分'),
  reject('突出度 105%，计算峰面积'),
  reject('请在 1.2 到 3.4 分钟找峰'),
  reject('只做归一化和积分'),
  reject('做个散点图'),
  reject('告诉我本地文件夹里有哪些表格'),
];
