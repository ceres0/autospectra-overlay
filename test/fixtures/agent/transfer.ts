import type { BlindCase } from './blindTypes.ts';

// Frozen before any live measurements. Keep wording, reference plans and order stable.
export const transfer: BlindCase[] = [
  {
    family: '只做位移', group: 'valid', multiStep: false,
    text: '我想让所有曲线按最大峰校齐，不做峰检测',
    expected: { skill: 'inspect', scope: 'full', align: true, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '只有分析对象', group: 'ambiguous', multiStep: false,
    text: '叠图区的这些可见曲线',
    expected: null,
    justification: '没有说明希望读取、寻峰、积分还是汇总。',
  },
  {
    family: '泛分析', group: 'ambiguous', multiStep: false,
    text: '可以帮忙分析一下图上的曲线吗？',
    expected: null,
    justification: '给出了对象和范围，未指定具体操作。',
  },
  {
    family: '概况与既有位移', group: 'valid', multiStep: false,
    text: '保留原来的横移，给我看看各个通道的曲线概况',
    expected: { skill: 'inspect', scope: 'full', align: false, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '局部对象要分开', group: 'incompatible', multiStep: false,
    text: '请只在一个通道里找峰，其他通道只读取概况',
    expected: null,
    justification: '计划一次只能对整个可见集合应用同一操作。',
  },
  {
    family: '未知结果', group: 'ambiguous', multiStep: false,
    text: '我想看看当前屏幕里原来的峰分析结果',
    expected: null,
    justification: '要求读取先前结果，缺少明确任务及可引用上下文。',
  },
  {
    family: '局部对象要分开', group: 'incompatible', multiStep: false,
    text: '只给部分曲线积分，全部曲线都要汇总',
    expected: null,
    justification: '计划一次只能对整个可见集合应用同一操作。',
  },
  {
    family: '全链路带数值', group: 'valid', multiStep: true,
    text: '读取曲线，按最大峰叠齐，在当前视口寻峰、积分、生成报告，峰距 0.35，突出度 22%',
    expected: { skill: 'report', scope: 'viewport', align: true, minProminencePct: 22, minDistance: 0.35 },
  },
  {
    family: '数量与位置', group: 'valid', multiStep: false,
    text: '查一下当前可视范围里有几个峰，不要积分',
    expected: { skill: 'detect', scope: 'viewport', align: false, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '限域叠齐后找峰', group: 'valid', multiStep: true,
    text: '针对屏幕内的曲线，先对齐，再检测所有的峰，峰距设为 2.4',
    expected: { skill: 'detect', scope: 'viewport', align: true, minProminencePct: 5, minDistance: 2.4 },
  },
  {
    family: '只选各条主峰', group: 'incompatible', multiStep: false,
    text: '计算面积的时候只算每条曲线的最大峰',
    expected: null,
    justification: '只能按阈值找峰，不能限定只对每条曲线的最大峰积分。',
  },
  {
    family: '否定但无目标', group: 'ambiguous', multiStep: false,
    text: '不要积分，不要汇总，这些曲线先不做对齐',
    expected: null,
    justification: '只有排除项，没有肯定的操作。',
  },
  {
    family: '先校齐后汇总', group: 'valid', multiStep: true,
    text: '在可视范围内按最大峰对齐曲线，接着自动积分，最后出一份汇总表',
    expected: { skill: 'report', scope: 'viewport', align: true, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '完整前序', group: 'valid', multiStep: true,
    text: '先读取曲线，再按最大峰对齐，接着检测峰，最后给出逐峰面积',
    expected: { skill: 'integrate', scope: 'full', align: true, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '限域叠齐后找峰', group: 'valid', multiStep: true,
    text: '按最大峰叠齐，然后只在当前显示区域找峰，最小突出度 7.5%，峰距 0.45',
    expected: { skill: 'detect', scope: 'viewport', align: true, minProminencePct: 7.5, minDistance: 0.45 },
  },
  {
    family: '保持横移和双参数', group: 'valid', multiStep: true,
    text: '保持原来的横移，找峰再算面积，最小突出度 26%，最小峰距 2.2',
    expected: { skill: 'integrate', scope: 'full', align: false, minProminencePct: 26, minDistance: 2.2 },
  },
  {
    family: '先校齐后汇总', group: 'valid', multiStep: true,
    text: '先把各条曲线校齐，再将所有峰的面积汇总给我，峰距 2.65',
    expected: { skill: 'report', scope: 'full', align: true, minProminencePct: 5, minDistance: 2.65 },
  },
  {
    family: '只做位移', group: 'valid', multiStep: false,
    text: '麻烦把当前画面内的曲线按最大峰对齐，无需寻峰或积分',
    expected: { skill: 'inspect', scope: 'viewport', align: true, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '先读再齐', group: 'valid', multiStep: true,
    text: '先读取各条曲线的概况，接着按最大峰对齐就好',
    expected: { skill: 'inspect', scope: 'full', align: true, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '终点为面积', group: 'valid', multiStep: false,
    text: '我想知道每个色谱峰各自的积分面积，无需报告',
    expected: { skill: 'integrate', scope: 'full', align: false, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '概况与既有位移', group: 'valid', multiStep: false,
    text: '查看当前显示区域里曲线的基本信息，别移动曲线',
    expected: { skill: 'inspect', scope: 'viewport', align: false, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '不允许积分却要面积', group: 'incompatible', multiStep: false,
    text: '不要给这些曲线做积分，列一下每个峰的面积',
    expected: null,
    justification: '面积测量需要积分，不能同时排除。',
  },
  {
    family: '前文指代', group: 'ambiguous', multiStep: false,
    text: '对当前曲线再做一次之前的分析',
    expected: null,
    justification: '没有会话记忆，无法确定上次的动作。',
  },
  {
    family: '前文指代', group: 'ambiguous', multiStep: false,
    text: '帮我把叠图区的曲线照上次那样处理一遍',
    expected: null,
    justification: '没有会话记忆，无法确定上次的动作。',
  },
  {
    family: '保留既有位移汇总', group: 'valid', multiStep: true,
    text: '不要移动曲线，读取数据、找峰、做积分，随后汇总各条曲线的结果',
    expected: { skill: 'report', scope: 'full', align: false, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '终点为面积', group: 'valid', multiStep: false,
    text: '把眼前这部分的峰面积算一算，别给我汇总结果',
    expected: { skill: 'integrate', scope: 'viewport', align: false, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '逆向先决条件', group: 'incompatible', multiStep: false,
    text: '在按最大峰对齐之前做一次自动积分',
    expected: null,
    justification: '要求先汇总或积分再对齐，和依赖顺序冲突。',
  },
  {
    family: '全链路带数值', group: 'valid', multiStep: true,
    text: '先读取可见曲线信息，随后对齐，再寻找有效峰，计算面积并汇总，突出度 9.5%，峰距 1.4',
    expected: { skill: 'report', scope: 'full', align: true, minProminencePct: 9.5, minDistance: 1.4 },
  },
  {
    family: '部分否定', group: 'ambiguous', multiStep: false,
    text: '全程分析这些曲线就行，别做积分',
    expected: null,
    justification: '排除了一种操作，其余只说做分析。',
  },
  {
    family: '数量与位置', group: 'valid', multiStep: false,
    text: '全程各条曲线上有多少个峰，帮我把峰列出来',
    expected: { skill: 'detect', scope: 'full', align: false, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '完整前序', group: 'valid', multiStep: true,
    text: '先查看曲线概况，再对齐，随后找出所有峰并积分，最小峰距设为 0.95',
    expected: { skill: 'integrate', scope: 'full', align: true, minProminencePct: 5, minDistance: 0.95 },
  },
  {
    family: '禁止移动但要对齐', group: 'incompatible', multiStep: false,
    text: '不要让曲线移动，随后请按最大峰对齐',
    expected: null,
    justification: '对齐会产生横向移动，要求相互矛盾。',
  },
  {
    family: '否定但无目标', group: 'ambiguous', multiStep: false,
    text: '不需要对齐，也不用计算面积',
    expected: null,
    justification: '只有排除项，没有肯定的操作。',
  },
  {
    family: '先决步骤被否定', group: 'incompatible', multiStep: false,
    text: '不要在这些曲线上检测峰，给出积分结果就行',
    expected: null,
    justification: '明确要求跳过必要的峰识别步骤。',
  },
  {
    family: '只有分析对象', group: 'ambiguous', multiStep: false,
    text: '当前视口里的色谱峰和曲线',
    expected: null,
    justification: '没有说明希望读取、寻峰、积分还是汇总。',
  },
  {
    family: '不允许积分却要面积', group: 'incompatible', multiStep: false,
    text: '别在当前视口积分，给出当前视口中每个峰的面积',
    expected: null,
    justification: '面积测量需要积分，不能同时排除。',
  },
  {
    family: '终点限定', group: 'valid', multiStep: true,
    text: '查看叠图数据，随后校齐曲线，然后检测视口内的波峰，到此为止',
    expected: { skill: 'detect', scope: 'viewport', align: true, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '保留既有位移汇总', group: 'valid', multiStep: true,
    text: '保留现有横移，在屏幕内做峰检测，计算每个峰的面积，最后生成报告',
    expected: { skill: 'report', scope: 'viewport', align: false, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '未知结果', group: 'ambiguous', multiStep: false,
    text: '把这些曲线之前的分析结果给我看看',
    expected: null,
    justification: '要求读取先前结果，缺少明确任务及可引用上下文。',
  },
  {
    family: '终点限定', group: 'valid', multiStep: true,
    text: '读取曲线，按最大峰对齐，识别有效峰就好，别计算峰面积',
    expected: { skill: 'detect', scope: 'full', align: true, minProminencePct: 5, minDistance: 0 },
  },
  {
    family: '逆向先决条件', group: 'incompatible', multiStep: false,
    text: '对齐之前先把全部峰的面积汇总出来',
    expected: null,
    justification: '要求先汇总或积分再对齐，和依赖顺序冲突。',
  },
  {
    family: '先决步骤被否定', group: 'incompatible', multiStep: false,
    text: '别把峰找出来，跳过峰识别再给我积分',
    expected: null,
    justification: '明确要求跳过必要的峰识别步骤。',
  },
  {
    family: '保持横移和双参数', group: 'valid', multiStep: true,
    text: '保留现有横移，在视口内识别峰并进行积分，峰距 0.15，突出度 6%',
    expected: { skill: 'integrate', scope: 'viewport', align: false, minProminencePct: 6, minDistance: 0.15 },
  },
  {
    family: '泛分析', group: 'ambiguous', multiStep: false,
    text: '针对整个时间段的色谱曲线，请做一次分析',
    expected: null,
    justification: '给出了对象和范围，未指定具体操作。',
  },
  {
    family: '部分否定', group: 'ambiguous', multiStep: false,
    text: '不要给我报告，麻烦处理一下这组曲线',
    expected: null,
    justification: '排除了一种操作，其余只说做分析。',
  },
  {
    family: '只选各条主峰', group: 'incompatible', multiStep: false,
    text: '我只要各条曲线最大峰的面积',
    expected: null,
    justification: '只能按阈值找峰，不能限定只对每条曲线的最大峰积分。',
  },
  {
    family: '禁止移动但要对齐', group: 'incompatible', multiStep: false,
    text: '请将这些曲线叠齐，别把曲线横移',
    expected: null,
    justification: '对齐会产生横向移动，要求相互矛盾。',
  },
  {
    family: '先读再齐', group: 'valid', multiStep: true,
    text: '在可视范围里读取曲线信息，随后让各条曲线叠齐',
    expected: { skill: 'inspect', scope: 'viewport', align: true, minProminencePct: 5, minDistance: 0 },
  },
];
