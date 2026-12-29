import { defaultPlan, type AnalysisPlan } from '../types/analysis.ts';

type Settings = Pick<AnalysisPlan, 'minProminencePct' | 'minDistance'>;
type Slots = { ok: true; settings: Settings; masked: string } | { ok: false; error: string };
const numberField = /(?:最小|最低)?(突出度|峰间距|峰距)(?:阈值)?(?:设为|设置为|改为|改成|调到|为|:|=)?([+-]?(?:\d+(?:\.\d+)?|\.\d+))(%?)/g;
// Do not let a second number join the first one during reordering, e.g.
// “以 1 为峰距 5” must never be rewritten as a distance of 15.
const reversedField = /以([+-]?(?:\d+(?:\.\d+)?|\.\d+)%?)(?:作为|为)((?:最小|最低)?(?:突出度|峰间距|峰距)(?:阈值)?)(?!阈值|[+\-.\d%])/g;

/** Bind numerical literals locally, independent of the language model.
 * A missing or ambiguous value must never silently become a default. */
export function readSettings(instruction: string, base: Settings = defaultPlan): Slots {
  const settings: Settings = { minProminencePct: base.minProminencePct, minDistance: base.minDistance };
  const seen = new Set<keyof Settings>();
  const source = instruction.normalize('NFKC');
  if (/\d\s+\d/.test(source)) return { ok: false, error: '参数数字之间不能包含空格。' };
  // Normalize both word orders before binding. Units, bounds, duplicates
  // and remaining numeric fragments are checked by the same code below.
  const normalized = source.replace(/\s+/g, '').replace(reversedField, '$2为$1');
  let error = '';
  const masked = normalized.replace(numberField, (_match, name: string, raw: string, unit: string) => {
    const prominence = name === '突出度';
    const key = prominence ? 'minProminencePct' : 'minDistance';
    const value = Number(raw);
    if (seen.has(key)) error = '同一参数只能指定一次。';
    if ((unit === '%') !== prominence) error = '突出度请使用百分比，峰距请使用原始横轴单位的数值。';
    if (!Number.isFinite(value) || value < 0 || (prominence && value > 100)) {
      error = '突出度应在 0% 到 100% 之间，峰距应为非负有限数。';
    }
    seen.add(key);
    settings[key] = value;
    return prominence ? '〈高〉' : '〈距〉';
  });
  if (error) return { ok: false, error };
  if (/(?:突出度|峰间?距)|[0-9%]|〈[高距]〉(?:秒|分钟|分|毫|[a-z])/i.test(masked)
    || /[〈〉]/.test(instruction)) {
    return { ok: false, error: '仅支持数值峰距和百分比突出度。请移除其他数字或不明确的参数。' };
  }
  return { ok: true, settings, masked };
}

/** Negating "keep the existing shift" does not specify whether to reset
 * offsets or run a new alignment. Never rewrite such a phrase to "do not align". */
export function ambiguousShift(instruction: string) {
  return /(?:不|不要|不做|不想|不需要|无需|不用|别|跳过|禁止)(?:再|继续|做)*(?:保持|保留|沿用)(?:现有|原来|原有)?的?横移/
    .test(instruction.replace(/\s+/g, ''));
}

/** Offer completions only for a fully recognized fragment. No free-form
 * part of an instruction may be dropped to produce a valid command. */
export function goalCompletions(instruction: string): { label: string; text: string }[] {
  if (!instruction.trim() || instruction.length > 300) return [];
  const parsed = readSettings(instruction);
  if (!parsed.ok) return [];
  const { masked, settings } = parsed;
  const scopes = masked.match(/(?:当前)?(?:视口|可视范围|可见范围|屏幕|窗口)|全程|全范围|完整范围|全部范围/g) ?? [];
  if (scopes.length > 1) return [];
  const remainder = (scopes[0] ? masked.replace(scopes[0], '') : masked)
    .replace(/〈[高距]〉|[,;、。]/g, '');
  if (!/^(?:在|对)?(?:这些|全部|所有)?(?:可见)?(?:曲线)?$/.test(remainder)) return [];
  const hasHeight = masked.includes('〈高〉');
  const hasDistance = masked.includes('〈距〉');
  if (!scopes.length && !hasHeight && !hasDistance && !remainder.includes('曲线')) return [];
  const prefix = [scopes[0] && !/全|完整/.test(scopes[0]) ? '当前视口' : '全程'];
  if (hasHeight) prefix.push('最小突出度 ' + settings.minProminencePct + '%');
  if (hasDistance) prefix.push('最小峰距 ' + settings.minDistance);
  if (prefix.some(p => /e[+-]/i.test(p))) return [];
  const actions = ['识别峰', '计算峰面积', '积分并汇总'];
  if (!hasHeight && !hasDistance) actions.unshift('读取曲线概况', '按最大峰对齐');
  return actions.map(label => ({ label, text: [...prefix, label].join('，') }));
}

// Every token below is authored here. Do not copy free-form fragments or strip
// unrecognized identifiers and then act on the remaining partial command.
const vocabulary = [
  '按最大峰', '最大峰', '对齐', '叠齐', '校齐', '横移', '移动', '保持', '原来的',
  '曲线', '采样点', '概况', '信息', '读取', '采样点数', '通道', '数据', '色谱', '图上', '叠图区',
  '叠图', '识别', '寻找', '查找', '找出', '检测', '寻峰', '找峰', '峰值', '有效', '峰',
  '统计', '计算', '自动', '积分', '面积', '汇总', '生成', '报告', '结果', '分析',
  '全程', '全范围', '全部范围', '完整范围', '当前', '可见', '可视', '显示', '视口',
  '屏幕', '眼前', '区域', '范围', '部分', '内', '里面', '里', '中', '上',
  '窗口', '视窗', '画面', '视野', '位置', '这个', '之后', '直接', '为', '也', '想',
  '麻烦', '逐峰', '各自', '知道', '列', '波峰', '到此为止', '汇总表', '出一份', '或',
  '不需要', '不要', '不用', '无需', '不做', '跳过', '不要做', '不', '别', '仅需', '仅', '只需', '只',
  '先', '再', '然后', '接着', '最后', '并且', '并', '以及', '和', '后', '以后', '再做',
  '看看', '查看', '看', '查一下', '列出', '列一下', '给出', '给我', '帮忙', '帮我', '我想',
  '基本信息', '这部分', '几个', '这几条', '让', '即可', '调整', '随后', '能', '保留', '现有', '针对', '之前', '找',
  '一下', '一次', '一遍', '一份', '算一算', '算出', '算', '求', '跑', '出来', '做', '进行', '给',
  '请', '你', '我', '要', '可以', '吗', '就好', '就行', '就', '了', '对', '在', '按', '将', '把',
  '的', '都', '所有', '全部', '这些', '每条', '各条', '各个', '每个', '各', '有', '哪些', '多少', '个',
  '〈高〉', '〈距〉', '，',
].sort((a, b) => b.length - a.length);

export function cloudIntent(instruction: string): { ok: true; intent: string } | { ok: false; error: string } {
  if (!instruction.trim() || instruction.length > 300) return { ok: false, error: '请输入 1 到 300 字的分析指令。' };
  const parsed = readSettings(instruction);
  if (!parsed.ok) return parsed;
  if (ambiguousShift(parsed.masked)) return { ok: false, error: '请明确是否需要按最大峰对齐。' };
  const text = parsed.masked.replace(/[,;、。.!?]/g, '，');
  // A prefix is eligible only if the entire suffix is also covered. For
  // “算出来”, “算出” would strand “来”, whereas “算” + “出来” covers it.
  const match = new Array<string | undefined>(text.length);
  for (let i = text.length - 1; i >= 0; i--) {
    match[i] = vocabulary.find(word => text.startsWith(word, i)
      && (i + word.length === text.length || match[i + word.length] !== undefined));
  }
  const tokens: string[] = [];
  for (let i = 0; i < text.length;) {
    const word = match[i];
    if (!word) return { ok: false, error: '指令含未获准外发的内容。请改用本机模式，或只保留分析动作、范围和参数。' };
    // The local skill “生成报告” is the summary action. Show exactly the
    // same expanded wording to the user and the model before authorization.
    if (word === '报告' && tokens[tokens.length - 1] === '生成') tokens.push('汇总');
    tokens.push(word === '〈高〉' ? '指定突出度' : word === '〈距〉' ? '指定峰距' : word);
    i += word.length;
  }
  // Resolve only complete, already-approved sequences. The client and server
  // both reconstruct these terms without looking at workspace data.
  const intent = tokens.join(' ');
  return {
    ok: true,
    intent: intent
      .replace(/这几条 曲线/g, '当前 可见 曲线')
      .replace(/(?:保持|保留) (?:现有|原来的) 横移/g, '不 再 对齐'),
  };
}
