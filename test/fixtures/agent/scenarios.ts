import type { AnalysisPlan } from '../../../src/types/analysis.ts';

// Frozen before changing the planner. Update future evaluation sets under new names.
// Explicit defaults form part of the reference labels and do not follow production defaults.
type Skill = AnalysisPlan['skill'];
type Scope = AnalysisPlan['scope'];
export interface Scenario {
  text: string;
  expected: AnalysisPlan | null;
}
function task(text: string, skill: Skill, scope: Scope, align = false, minProminencePct = 5, minDistance = 0): Scenario {
  return { text, expected: { skill, align, scope, minProminencePct, minDistance } };
}
function decline(text: string): Scenario {
  return { text, expected: null };
}

export const challenge: Scenario[] = [
  task('把叠图区的曲线概况列一下', 'inspect', 'full'),
  task('查一下当前视口里有多少个采样点', 'inspect', 'viewport'),
  task('请对齐，别做积分', 'inspect', 'full', true),
  task('在可见范围内按最大峰对齐曲线', 'inspect', 'viewport', true),
  task('帮忙找出图上所有的峰', 'detect', 'full'),
  task('对全程做峰检测，不要对齐', 'detect', 'full'),
  task('请在当前视口寻峰，最小突出度设为 10%', 'detect', 'viewport', false, 10),
  task('先按最大峰对齐，再识别有效峰', 'detect', 'full', true),
  task('只看屏幕内的峰，别给我算面积', 'detect', 'viewport'),
  task('只找峰，峰距设为 3，突出度为 15%', 'detect', 'full', false, 15, 3),
  task('给每条曲线做一次自动积分', 'integrate', 'full'),
  task('对齐以后，求各个峰的面积', 'integrate', 'full', true),
  task('算一下当前可见范围的峰面积，别汇总', 'integrate', 'viewport'),
  task('不要对齐，在当前视口计算峰面积', 'integrate', 'viewport'),
  task('在全程积分，突出度阈值 30%', 'integrate', 'full', false, 30),
  task('先对齐再积分，最小峰距为 0.4', 'integrate', 'full', true, 5, 0.4),
  task('帮我计算峰面积并生成报告', 'report', 'full'),
  task('只汇总可视范围里的结果', 'report', 'viewport'),
  task('先对齐，接着汇总所有峰的面积', 'report', 'full', true),
  task('全程寻峰、积分、汇总，最小突出度为 0%', 'report', 'full', false, 0),
  task('汇总当前视口的结果，不要移动曲线', 'report', 'viewport'),
  task('把峰对齐，算出当前显示范围内的面积并汇总', 'report', 'viewport', true),
  task('计算全程的峰面积再汇总，峰间距 2.5', 'report', 'full', false, 5, 2.5),
  task('请先对齐然后对视口积分并汇总，最小突出度 9%，峰距 0.3', 'report', 'viewport', true, 9, 0.3),
  decline('只对第三条曲线做峰检测'),
  decline('先积分再对齐曲线'),
  decline('不找峰但要积分'),
  decline('请删除曲线并帮我积分'),
  decline('分析 3 到 5 分钟之间的峰'),
  decline('求面积，最小突出度 125%'),
  decline('峰距为负数，识别峰'),
  decline('请画一张饼图'),
  decline('只汇总还是做对齐呢'),
  decline('给数据做归一化后，再积分并汇总'),
];

export const holdout: Scenario[] = [
  task('我想看一下曲线的基本信息', 'inspect', 'full'),
  task('统计当前可视范围内的采样点数', 'inspect', 'viewport'),
  task('只按最大峰对齐，不需要找峰', 'inspect', 'full', true),
  task('对当前视口做一次对齐就行', 'inspect', 'viewport', true),
  task('查看全部曲线概况，不需要对齐', 'inspect', 'full'),
  task('帮我把所有峰找出来就好', 'detect', 'full'),
  task('当前显示区域里有哪些峰？', 'detect', 'viewport'),
  task('先对齐，再帮忙检测曲线上的峰，不要积分', 'detect', 'full', true),
  task('不做对齐，只做全程峰识别，突出度设为 12.5%', 'detect', 'full', false, 12.5),
  task('识别视口里的峰，峰间距 0.6', 'detect', 'viewport', false, 5, 0.6),
  task('在屏幕上找峰，最小突出度 6%，最小峰距 1.5', 'detect', 'viewport', false, 6, 1.5),
  task('把曲线对齐后，再在可见范围内寻峰', 'detect', 'viewport', true),
  task('对全部曲线找峰，峰距 2.25，不算面积', 'detect', 'full', false, 5, 2.25),
  task('请给出每个峰的积分面积', 'integrate', 'full'),
  task('算一算屏幕内的面积，不用对齐', 'integrate', 'viewport'),
  task('先对齐一下，然后计算各个峰的面积，不用汇总', 'integrate', 'full', true),
  task('做一次全程积分，突出度 35%，峰距 0.25', 'integrate', 'full', false, 35, 0.25),
  task('保持原来的横移，在当前视口积分', 'integrate', 'viewport'),
  task('先对齐再计算可视范围内的面积，最小峰距 0.1', 'integrate', 'viewport', true, 5, 0.1),
  task('帮我积分，最小突出度为 20%', 'integrate', 'full', false, 20),
  task('找峰后计算面积就可以了', 'integrate', 'full'),
  task('请把可见曲线的峰面积汇总给我', 'report', 'full'),
  task('当前视口内做一份积分汇总', 'report', 'viewport'),
  task('先把最大峰对齐，做积分，最后汇总结果', 'report', 'full', true),
  task('不要对齐，把屏幕里的峰面积汇总一下', 'report', 'viewport'),
  task('对齐、识别峰、积分并汇总，突出度 18%', 'report', 'full', true, 18),
  task('全程计算峰面积并生成报告，最小峰距 4', 'report', 'full', false, 5, 4),
  task('在当前可见范围先对齐，再做汇总', 'report', 'viewport', true),
  task('汇总分析结果，峰距 0.05，突出度 7.5%', 'report', 'full', false, 7.5, 0.05),
  task('做个全程的汇总报告，别对齐', 'report', 'full'),
  decline('导出图片并发给同事'),
  decline('只处理第二条曲线，算出积分'),
  decline('先帮我对齐，然后把文件上传'),
  decline('请把图例的颜色改掉'),
  decline('在 2 至 4 之间计算峰面积'),
  decline('汇总全部曲线，峰距为 -0.5'),
  decline('把最小突出度调到 101% 再寻峰'),
  decline('在全程和当前视口分别积分'),
  decline('不要积分，生成积分汇总报告'),
  decline('只检测峰并同时计算面积'),
  decline('帮我选一个合适的算法'),
  decline('请预测明天的温度'),
];
