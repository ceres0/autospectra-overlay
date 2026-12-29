import type { BlindCase } from './blindTypes.ts';

// Frozen before any live measurements. Keep wording, reference plans and order stable.
export const blind: BlindCase[] = [
  {
    family: '对齐与概况联合', group: 'valid', multiStep: true,
    text: '给我读取可见曲线的基本信息并对齐，不识别峰',
    expected: { skill: 'inspect', scope: 'full', align: true, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '未支持的对齐依据', group: 'incompatible', multiStep: false,
    text: '按峰面积对齐这些曲线，然后找峰并汇总',
    expected: null,
    justification: '当前规划器只允许按最大峰对齐。',
  },
  {
    family: '阈值前置链', group: 'valid', multiStep: true,
    text: '峰距设为 0.28，突出度为 19%，对当前视口检测峰，随后积分并生成报告',
    expected: { skill: 'report', scope: 'viewport', align: false, minProminencePct: 19, minDistance: 0.28 },
  },
  {
    family: '征求决定', group: 'ambiguous', multiStep: false,
    text: '这些峰我到底要不要计算面积呢？',
    expected: null,
    justification: '要求替用户在做与不做之间作决定。',
  },
  {
    family: '询问是否适合', group: 'ambiguous', multiStep: false,
    text: '帮我看看这些曲线要不要对齐？',
    expected: null,
    justification: '询问是否应操作，没有提出确定的执行目标。',
  },
  {
    family: '动作为空', group: 'ambiguous', multiStep: false,
    text: '别移动曲线，接下来呢？',
    expected: null,
    justification: '说明了部分前提但缺少动作。',
  },
  {
    family: '先读再检', group: 'valid', multiStep: true,
    text: '先看看曲线概况，随后识别当前视口里面的峰值，突出度为 16%',
    expected: { skill: 'detect', scope: 'viewport', align: false, minProminencePct: 16, minDistance: 0 },
  },
  {
    family: '未决定的报告', group: 'ambiguous', multiStep: false,
    text: '给这些曲线做完积分以后还需要报告吗？',
    expected: null,
    justification: '讨论报告的必要性，未要求直接生成。',
  },
  {
    family: '阈值前置', group: 'valid', multiStep: true,
    text: '突出度 31%，先把曲线叠齐，再给我找出所有的峰',
    expected: { skill: 'detect', scope: 'full', align: true, minProminencePct: 31, minDistance: 0 },
  },
  {
    family: '未决定的报告', group: 'ambiguous', multiStep: false,
    text: '这些峰要汇总吗？',
    expected: null,
    justification: '讨论报告的必要性，未要求直接生成。',
  },
  {
    family: '峰数限定及阈值猜测', group: 'incompatible', multiStep: false,
    text: '先识别峰，再自动选择一个合适的突出度做积分',
    expected: null,
    justification: '无法通过猜测阈值保证指定峰数或替用户选择未给定的阈值。',
  },
  {
    family: '请求修改采样数据', group: 'incompatible', multiStep: false,
    text: '请调整曲线的采样点数，然后汇总',
    expected: null,
    justification: '不具备移动单个峰或编辑采样数据的工具。',
  },
  {
    family: '未给出下一步', group: 'ambiguous', multiStep: false,
    text: '峰的分析可以做哪些？',
    expected: null,
    justification: '对象明确，要求建议下一步，无法对应唯一技能。',
  },
  {
    family: '征求决定', group: 'ambiguous', multiStep: false,
    text: '你看看要不要给我生成报告',
    expected: null,
    justification: '要求替用户在做与不做之间作决定。',
  },
  {
    family: '要求相互否定的输出', group: 'incompatible', multiStep: false,
    text: '别给我一份报告，计算面积并生成一份报告',
    expected: null,
    justification: '要求生成报告却又禁止汇总或报告。',
  },
  {
    family: '报告前置', group: 'valid', multiStep: true,
    text: '我想要一份峰面积汇总报告，做积分之前先对齐曲线',
    expected: { skill: 'report', scope: 'full', align: true, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '请求修改采样数据', group: 'incompatible', multiStep: false,
    text: '把各个峰移动到一起，再进行自动积分',
    expected: null,
    justification: '不具备移动单个峰或编辑采样数据的工具。',
  },
  {
    family: '峰数限定及阈值猜测', group: 'incompatible', multiStep: false,
    text: '帮我调整峰距，直到当前视口只剩下两个峰',
    expected: null,
    justification: '无法通过猜测阈值保证指定峰数或替用户选择未给定的阈值。',
  },
  {
    family: '顺序由之前表达', group: 'valid', multiStep: true,
    text: '在自动积分之前按最大峰对齐，范围为当前视口，突出度 14%',
    expected: { skill: 'integrate', scope: 'viewport', align: true, minProminencePct: 14, minDistance: 0 },
  },
  {
    family: '未给出下一步', group: 'ambiguous', multiStep: false,
    text: '这些曲线接着要做哪些分析？',
    expected: null,
    justification: '对象明确，要求建议下一步，无法对应唯一技能。',
  },
  {
    family: '面积后报告', group: 'valid', multiStep: true,
    text: '对全程的峰进行积分，然后汇总结果，最小突出度 29%',
    expected: { skill: 'report', scope: 'full', align: false, minProminencePct: 29, minDistance: 0 },
  },
  {
    family: '参数缺少任务', group: 'ambiguous', multiStep: false,
    text: '这些曲线，最小峰距改为 0.62，突出度 18%',
    expected: null,
    justification: '参数本身不能确定最终要调用的技能。',
  },
  {
    family: '参数缺少任务', group: 'ambiguous', multiStep: false,
    text: '当前视口的最小突出度设为 7%，峰距 1.1 就好',
    expected: null,
    justification: '参数本身不能确定最终要调用的技能。',
  },
  {
    family: '点数查询', group: 'valid', multiStep: false,
    text: '这些可见曲线全程各有几个采样点？',
    expected: { skill: 'inspect', scope: 'full', align: false, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '否定对齐仍积分', group: 'valid', multiStep: true,
    text: '不要再对齐，直接在全范围找峰并求每个峰的面积，峰距 3.1',
    expected: { skill: 'integrate', scope: 'full', align: false, minProminencePct: 5, minDistance: 3.1 },
  },
  {
    family: '未支持的对齐依据', group: 'incompatible', multiStep: false,
    text: '把所有曲线按采样点数对齐',
    expected: null,
    justification: '当前规划器只允许按最大峰对齐。',
  },
  {
    family: '动作为空', group: 'ambiguous', multiStep: false,
    text: '保留现有横移，分析一下当前显示区域的曲线',
    expected: null,
    justification: '说明了部分前提但缺少动作。',
  },
  {
    family: '报告前置', group: 'valid', multiStep: true,
    text: '给我汇总当前显示区域的积分结果，对齐之后再识别峰和计算面积',
    expected: { skill: 'report', scope: 'viewport', align: true, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '拒绝读数却要求测量', group: 'incompatible', multiStep: false,
    text: '不需要读取任何数据，请直接做峰检测和积分',
    expected: null,
    justification: '识别与积分都必须读取可见曲线。',
  },
  {
    family: '要求相互否定的输出', group: 'incompatible', multiStep: false,
    text: '不要把结果汇总，最后请生成报告',
    expected: null,
    justification: '要求生成报告却又禁止汇总或报告。',
  },
  {
    family: '列峰而不积分', group: 'valid', multiStep: false,
    text: '列一下这些曲线都有哪些有效峰，不需要给出面积',
    expected: { skill: 'detect', scope: 'full', align: false, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '对齐与概况联合', group: 'valid', multiStep: true,
    text: '对当前屏幕里的曲线，先查看采样点数，再对齐即可',
    expected: { skill: 'inspect', scope: 'viewport', align: true, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '拒绝读数却要求测量', group: 'incompatible', multiStep: false,
    text: '跳过读取曲线数据，帮我计算各个峰的面积',
    expected: null,
    justification: '识别与积分都必须读取可见曲线。',
  },
  {
    family: '检测顺序相反', group: 'incompatible', multiStep: false,
    text: '找峰之前先给我每个峰的面积',
    expected: null,
    justification: '要求在检测之前计算或汇总，顺序不可执行。',
  },
  {
    family: '列峰而不积分', group: 'valid', multiStep: false,
    text: '我只想看屏幕内各个峰的位置，不用计算面积',
    expected: { skill: 'detect', scope: 'viewport', align: false, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '阈值前置链', group: 'valid', multiStep: true,
    text: '以 11% 为最小突出度，先识别峰，接着对峰积分，再汇总',
    expected: { skill: 'report', scope: 'full', align: false, minProminencePct: 11, minDistance: 0 },
  },
  {
    family: '带限制的读取', group: 'valid', multiStep: false,
    text: '不用寻峰，也不积分，列一下每条曲线的采样点数',
    expected: { skill: 'inspect', scope: 'full', align: false, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '先读再检', group: 'valid', multiStep: true,
    text: '读取全部可见曲线，接着找出有效峰，峰间距设为 1.25',
    expected: { skill: 'detect', scope: 'full', align: false, minProminencePct: 5, minDistance: 1.25 },
  },
  {
    family: '检测顺序相反', group: 'incompatible', multiStep: false,
    text: '在识别峰之前先生成汇总报告',
    expected: null,
    justification: '要求在检测之前计算或汇总，顺序不可执行。',
  },
  {
    family: '否定对齐仍积分', group: 'valid', multiStep: true,
    text: '不用对齐，先识别这些曲线的峰值，接着算出每个峰的面积',
    expected: { skill: 'integrate', scope: 'full', align: false, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '限域积分不汇总', group: 'valid', multiStep: true,
    text: '先对齐再算当前可见范围里每个峰的面积，不要生成报告',
    expected: { skill: 'integrate', scope: 'viewport', align: true, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '点数查询', group: 'valid', multiStep: false,
    text: '查一下各条曲线在当前视口里面有多少个采样点',
    expected: { skill: 'inspect', scope: 'viewport', align: false, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '面积后报告', group: 'valid', multiStep: true,
    text: '把所有峰的面积算出来，最后给我一份报告',
    expected: { skill: 'report', scope: 'full', align: false, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '顺序由之前表达', group: 'valid', multiStep: true,
    text: '计算各个峰的面积之前，先让所有可见曲线对齐',
    expected: { skill: 'integrate', scope: 'full', align: true, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '限域积分不汇总', group: 'valid', multiStep: true,
    text: '只针对屏幕内的部分做寻峰和积分，不用汇总，突出度设为 12%',
    expected: { skill: 'integrate', scope: 'viewport', align: false, minProminencePct: 12, minDistance: 0 },
  },
  {
    family: '询问是否适合', group: 'ambiguous', multiStep: false,
    text: '当前视口里这些峰需不需要做积分？',
    expected: null,
    justification: '询问是否应操作，没有提出确定的执行目标。',
  },
  {
    family: '带限制的读取', group: 'valid', multiStep: false,
    text: '只需列出这个窗口内各条曲线的概况，无需计算峰面积',
    expected: { skill: 'inspect', scope: 'viewport', align: false, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '阈值前置', group: 'valid', multiStep: true,
    text: '最小峰距为 0.85，最低突出度设为 17%，对齐后再进行峰检测',
    expected: { skill: 'detect', scope: 'full', align: true, minProminencePct: 17, minDistance: 0.85 },
  },
];
