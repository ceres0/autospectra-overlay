import type { BlindCase } from './blindTypes.ts';

// Final paired audit. Frozen after the post-transfer planner in d28c34e.
export const contrast: BlindCase[] = [
  {
    family: '视口是否切换', group: 'valid', multiStep: true,
    text: '在可视范围内按最大峰对齐，积分并汇总，最小峰距 1.12',
    expected: { skill: 'report', scope: 'viewport', align: true, minProminencePct: 5, minDistance: 1.12 },
  },
  {
    family: '先后互换', group: 'incompatible', multiStep: false,
    text: '在当前窗口先计算面积，再检测峰',
    expected: null,
    justification: '积分在峰检测之后。',
  },
  {
    family: '是否允许前置操作', group: 'valid', multiStep: true,
    text: '读取所有曲线数据，再统计峰面积并汇总',
    expected: { skill: 'report', scope: 'full', align: false, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '询问或要求积分', group: 'valid', multiStep: false,
    text: '给我算一下各个通道的峰面积，可以吗？',
    expected: { skill: 'integrate', scope: 'full', align: false, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '书写顺序与参数重复', group: 'incompatible', multiStep: false,
    text: '以 27.5% 为最小突出度，对齐以后自动积分，再做一份报告，突出度 8%',
    expected: null,
    justification: '同一请求两次指定突出度。',
  },
  {
    family: '是否有附加任务', group: 'valid', multiStep: true,
    text: '先读取曲线信息，然后只检测峰，突出度为 13.5%',
    expected: { skill: 'detect', scope: 'full', align: false, minProminencePct: 13.5, minDistance: 0 },
  },
  {
    family: '视口是否切换', group: 'incompatible', multiStep: false,
    text: '在可视范围内按最大峰对齐，全程积分并汇总，最小峰距 1.12',
    expected: null,
    justification: '一份计划不能分阶段使用两个范围。',
  },
  {
    family: '列峰与求建议', group: 'valid', multiStep: true,
    text: '请先把曲线叠齐，接着列出当前视口有哪些峰',
    expected: { skill: 'detect', scope: 'viewport', align: true, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '校齐或询问', group: 'valid', multiStep: false,
    text: '请将各个通道的曲线校齐，别做峰检测',
    expected: { skill: 'inspect', scope: 'full', align: true, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '逐峰或主峰', group: 'incompatible', multiStep: false,
    text: '全程先对齐，随后只给出每条曲线最大峰的面积',
    expected: null,
    justification: '当前不能限制只对最大峰积分。',
  },
  {
    family: '有无检测任务', group: 'valid', multiStep: false,
    text: '针对当前视口，最小峰距 0.73，请把峰找出来',
    expected: { skill: 'detect', scope: 'viewport', align: false, minProminencePct: 5, minDistance: 0.73 },
  },
  {
    family: '点数查看或编辑', group: 'valid', multiStep: false,
    text: '我想看当前屏幕里各条曲线的采样点数',
    expected: { skill: 'inspect', scope: 'viewport', align: false, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '是否允许前置操作', group: 'incompatible', multiStep: false,
    text: '禁止读取所有曲线数据，再统计峰面积并汇总',
    expected: null,
    justification: '积分和汇总必须读取曲线。',
  },
  {
    family: '是否有附加任务', group: 'incompatible', multiStep: false,
    text: '先读取曲线信息，然后只检测峰，突出度为 13.5%，并生成报告',
    expected: null,
    justification: '限定只检测与生成报告冲突。',
  },
  {
    family: '校齐或询问', group: 'ambiguous', multiStep: false,
    text: '各个通道的曲线需要校齐吗？别做峰检测',
    expected: null,
    justification: '需要用户决定是否校齐。',
  },
  {
    family: '询问或要求积分', group: 'ambiguous', multiStep: false,
    text: '各个通道的峰面积都要算吗？',
    expected: null,
    justification: '希望判断是否都需要计算而未选定操作。',
  },
  {
    family: '逐峰或主峰', group: 'valid', multiStep: true,
    text: '全程先对齐，随后给出每条曲线各个峰的面积',
    expected: { skill: 'integrate', scope: 'full', align: true, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '读取的时间上下文', group: 'valid', multiStep: false,
    text: '给我查看这些曲线的基本信息',
    expected: { skill: 'inspect', scope: 'full', align: false, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '先后互换', group: 'valid', multiStep: true,
    text: '在当前窗口先检测峰，再计算面积',
    expected: { skill: 'integrate', scope: 'viewport', align: false, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '列峰与求建议', group: 'ambiguous', multiStep: false,
    text: '是不是要先把曲线叠齐，接着列出当前视口有哪些峰？',
    expected: null,
    justification: '询问执行方案是否合适。',
  },
  {
    family: '点数查看或编辑', group: 'incompatible', multiStep: false,
    text: '我想改当前屏幕里各条曲线的采样点数',
    expected: null,
    justification: '编辑采样点数超出能力。',
  },
  {
    family: '书写顺序与参数重复', group: 'valid', multiStep: true,
    text: '以 27.5% 为最小突出度，对齐以后自动积分，再做一份报告',
    expected: { skill: 'report', scope: 'full', align: true, minProminencePct: 27.5, minDistance: 0 },
  },
  {
    family: '有无检测任务', group: 'ambiguous', multiStep: false,
    text: '针对当前视口，最小峰距 0.73',
    expected: null,
    justification: '只有范围和检测参数，未说明动作。',
  },
  {
    family: '读取的时间上下文', group: 'ambiguous', multiStep: false,
    text: '给我查看上次分析这些曲线的结果',
    expected: null,
    justification: '未提供可引用的历史结果。',
  },
];
