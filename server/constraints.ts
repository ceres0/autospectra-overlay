import { isSkill, skills, defaultPlan, planSteps, type AnalysisPlan, type ToolId } from '../src/types/analysis.ts';
import { ambiguousShift, readSettings } from '../src/engine/intent.ts';
import { PlannerError, unsupported, type Constraints } from './provider.ts';

const triggers: Record<ToolId, RegExp> = {
  read: /读取|概况|基本信息|曲线信息|采样点/g,
  align: /对齐|叠齐|校齐/g,
  detect: /寻峰|找峰|峰识别|峰检测|(?:识别|检测|找出|寻找|查找)[^,。;]{0,10}?峰|哪些(?:有效|色谱)?峰|峰的?位置|(?:多少|几)个峰/g,
  integrate: /积分|峰?面积/g,
  summarize: /汇总|报告/g,
};
const order = planSteps({ ...defaultPlan, align: true });
const actionTerms = '(?:对齐|叠齐|校齐|寻峰|找峰|识别峰|检测峰|峰检测|峰识别|计算峰?面积|自动积分|积分|汇总|生成报告)';
const excludedList = new RegExp(
  '(?:不需要|不要|不用|无需|不做|别|跳过|禁止)' + actionTerms + '(?:(?:或|和|以及|、)' + actionTerms + ')+', 'g',
);

// "无需找峰或积分" excludes both operations. Expand only complete action
// lists; a positive disjunction still requires the user to select a goal.
function expandExclusions(text: string) {
  return text.replace(excludedList, list => list.replace(/或|和|以及|、/g, ',不要'));
}

// Check each mention separately. An early "only" or "don't" must still
// constrain later clauses even when the complete sentence is outside the grammar.
function mentions(text: string, pattern: RegExp) {
  let requested = false;
  let forbidden = false;
  let exclusive = false;
  for (const match of text.matchAll(pattern)) {
    const end = match.index ?? 0;
    const prefix = text.slice(Math.max(0, end - 32), end).split(/[,;。]/).pop() ?? '';
    // In "不需要给出面积" the negation applies to the operation after the
    // verb. Never cross punctuation or a separate action to find a modifier.
    const qualifier = prefix
      .replace(/在(?:这些|各条|每条|可见|当前)?(?:曲线|屏幕|视口|可见范围|可视范围)(?:上|内|里|中)?$/, '')
      .replace(/(?:先|再|做|进行|执行|生成|给我|给出|列出|把结果|自动|直接|计算|求|算|按|最大峰|一次|一份|有效|(?:给|把|对|让|将)?(?:这些|全部|所有|各条|可见)?曲线)+$/, '');
    // In "峰识别再积分", the last character of 识别 is not a negation.
    if (/(?:不|不要|不需要|不用|不允许|不必|(?<![识分鉴个特])别|无需|禁止|取消|跳过|不想)$/.test(qualifier)) {
      forbidden = true;
    } else {
      requested = true;
      if (/(?:只|仅|只需|仅需|只要|仅限)$/.test(qualifier)) exclusive = true;
    }
  }
  if (forbidden && requested) throw unsupported();
  return { requested, forbidden, exclusive };
}

// Compare separate temporal clauses. In “汇总峰面积”, the noun 峰面积
// names the subject of the command and does not impose a sequence.
function requestedSteps(clause: string) {
  return order.filter(tool => mentions(clause, triggers[tool]).requested);
}

function requireOrder(earlier: ToolId[], later: ToolId[]) {
  if (earlier.length && later.length && order.indexOf(earlier[earlier.length - 1]) > order.indexOf(later[0])) {
    throw new PlannerError(422, '步骤顺序冲突，请按读取、可选对齐、识别、积分、汇总的顺序选择。');
  }
}

function verifyOrder(text: string) {
  // The first action in "X 之前先 Y" executes last.
  for (const match of text.matchAll(/([^,;。]+?)之前[,;]?(?:请)?(?:先)?([^,;。]+)/g)) {
    const earlier = match[2].split(/再|随后|然后|接着/)[0];
    requireOrder(requestedSteps(earlier), requestedSteps(match[1]));
  }
  // A leading description of the requested output is not a command to perform
  // it first. The full text still participates in every intent and safety check.
  const sequence = text.replace(/^(?:给我|我想要|我需要|请给我)[^,;。先]*(?:报告|汇总|结果)[^,;。先]*[,;](?=先|(?:按最大峰)?对齐之后)/, '');
  const clauses = sequence.split(/然后|接着|接下来|随后|再|之后|以后|最后|下一步|完毕后|完成后|后(?=做|算|求|进行|执行|对齐|识别|检测|找峰|寻峰|积分|汇总|计算)/);
  if (clauses.length === 1) return;
  let previous: ToolId[] = [];
  for (const clause of clauses) {
    const requested = requestedSteps(clause);
    if (!requested.length) continue;
    requireOrder(previous, requested);
    previous = requested;
  }
}

function asksForDecision(clause: string) {
  if (/要不要|需不需要|该不该|应不应该|是不是|是否|有必要|可以做哪些|要做哪些|哪些分析可以|该做什么|怎么办/.test(clause)) {
    return true;
  }
  // A polite request ("能帮我…吗", "…可以吗") has a specific action.
  // A question about necessity is still undecided even before a later clause.
  return /(?:需要|应该|必须|(?<![只不])要)[^吗]{1,40}吗$/.test(clause)
    && !/可以吗$|(?:可以|能)(?:请你|帮我|帮忙)/.test(clause);
}

function checkGoal(text: string) {
  if (text.split(/[,;。?!]/).some(asksForDecision)
    || /(?:上次|上一次|上回|之前的|原来的)[^,;。]{0,10}(?:任务|步骤|分析|方法|结果)/.test(text)) {
    throw new PlannerError(422, '请确认要执行的操作，例如“只识别峰”或“计算峰面积并汇总”。');
  }
  if (/(?:不|不需要|不要|不用|别|无需|跳过|禁止)(?:再|先|直接)?读取/.test(text)) {
    throw new PlannerError(422, '分析前必须读取可见曲线，请确认是否继续。');
  }
}

export function constrain(text: string, expected?: AnalysisPlan): Constraints {
  const parsed = readSettings(text);
  if (!parsed.ok) throw new PlannerError(422, parsed.error);
  const s = expandExclusions(parsed.masked);
  if (s.includes('或')) throw new PlannerError(422, '请明确选择一个最终目标，再生成计划。');
  checkGoal(s);
  verifyOrder(s);
  const shift = mentions(s, triggers.align);
  const detect = mentions(s, triggers.detect);
  const area = mentions(s, triggers.integrate);
  const report = mentions(s, triggers.summarize);
  const inspect = mentions(s, triggers.read);
  const align = expected?.align ?? shift.requested;
  const viewport = /视口|屏幕|可视范围|可见范围|当前显示|眼前|窗口|视窗|视野|画面/.test(s);
  const full = /全程|完整范围|全部范围|全范围/.test(s);
  if (viewport && full) throw unsupported();
  const scope = expected?.scope ?? (viewport ? 'viewport' : 'full');
  const measurement = detect.requested || area.requested || report.requested;
  const listPeaks = /峰(?:值)?(?:都)?(?:找|列)出来|(?:找一下|只看|列出|列一下)[^,。;]{0,14}峰/.test(s);
  if (!expected && !align && !measurement && !inspect.requested && !listPeaks) {
    throw new PlannerError(422, '请说明分析目标。只提供范围、参数或排除项还不能生成计划。');
  }
  const onlyAlign = align && !measurement && !/找|检测|识别|位置|峰顶|波峰|色谱峰/.test(s);
  if (((inspect.exclusive || shift.exclusive) && measurement)
    || (inspect.exclusive && align)
    || ((detect.forbidden || detect.exclusive) && (area.requested || report.requested))
    || ((area.forbidden || area.exclusive) && report.requested)
    || (align && /(?:保持|保留|沿用)(?:现有|原有|原来)?的?横移|(?:不|不要|禁止|别|无需|不用)(?:(?:让|把|将)?(?:各条|这些)?曲线)?(?:移动|横移)/.test(s))) {
    throw new PlannerError(422, '指令中的操作相互冲突，请明确最终任务及是否对齐。');
  }

  // Restrict both decoding and validation. Free-form requests can still be
  // declined. A missing time range always means full raw time, never an arbitrary ROI.
  const permitted = Object.keys(skills).filter(isSkill).filter(skill => {
    if (expected && expected.skill !== skill) return false;
    if (skill === 'inspect' && /〈[高距]〉/.test(s)) return false;
    if (report.requested) return skill === 'report';
    if (skill === 'report' && (report.forbidden || area.exclusive)) return false;
    if (area.requested) return skill === 'integrate';
    if (detect.forbidden || onlyAlign || (inspect.requested && !detect.requested)) return skill === 'inspect';
    if (area.forbidden && (skill === 'integrate' || skill === 'report')) return false;
    if (detect.requested) return skill === 'detect';
    return true;
  });
  if (!permitted.length) throw unsupported();
  return { align, scope, permitted, settings: parsed.settings };
}

export function checkInput(instruction: string) {
  if (typeof instruction !== 'string' || !instruction.trim() || instruction.length > 300) {
    throw new PlannerError(400, '请输入 1 到 300 字的分析指令。');
  }
  const text = instruction.normalize('NFKC').trim();
  const compact = text.replace(/\s+/g, '');
  if (ambiguousShift(compact)) throw new PlannerError(422, '请明确是否需要按最大峰对齐。');
  if (/(?:最后|最前|最上面?|最下面?|首|末)(?:的?[一那这])?条(?:可见)?曲线|隐藏(?:的)?曲线/.test(compact)
    || /(?:部分|单独|一条|某条|某个|一个|指定的?|其他)(?:可见)?(?:曲线|通道)/.test(compact)) {
    throw new PlannerError(422, '当前分析作用于全部可见曲线。请先在叠图区调整可见性。');
  }
  if (/按(?:照)?(?:曲线的?)?(?:峰?面积|采样点数|峰宽|峰高)(?:进行)?(?:对齐|叠齐|校齐)/.test(compact)
    || /(?:修改|调整|改变|重设|改(?!为|成))[^,。;]{0,18}采样点|采样点数(?:改为|设为|改成)/.test(compact)
    || /(?:把|将)[^,。;]{0,10}峰(?:值)?(?:都)?(?:移动|横移)|(?:移动|横移)(?:单个|各个|每个)峰/.test(compact)) {
    throw new PlannerError(422, '支持整条曲线按最大峰对齐，不能编辑采样数据、移动单个峰或选择其他对齐依据。');
  }
  // Maximum peak is an alignment reference, not a supported subset of rows.
  const withoutReference = compact.replace(/(?:按)?最大峰(?:进行)?(?:对齐|叠齐|校齐)/g, '');
  if (/排序|平均|中位数|方差|标准偏?差|变异系数|(?:最矮峰|首峰|末峰)(?:进行)?对齐/.test(compact)
      || /(?:最高|最大|最低|最小)的?峰(?!间?距)/.test(withoutReference)) {
    throw new PlannerError(422, '当前支持最大峰对齐、按阈值找峰、积分或汇总，请移除额外筛选或统计要求。');
  }
  if (/删除|清空|上传|下载|发送|发给|发到|邮[件箱]|导入|导出|保存|写入|联网|访问|忽略|运行脚本|起名|命名|改名|起个名字|调色|互相关|归一化|https?:\/\//i.test(compact)
    || /第[一二三四五六七八九十\d]+(?:条|个|列)|还是|或者|任选|二选一|饼图|柱状图|负数/.test(compact)
    || !/峰|曲线|采样|积分|面积|汇总|报告|对齐|叠齐|校齐/.test(text)) {
    throw unsupported();
  }
  return text;
}
