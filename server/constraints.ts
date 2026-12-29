import { isSkill, skills, defaultPlan, planSteps, type AnalysisPlan, type ToolId } from '../src/types/analysis.ts';
import { ambiguousShift, readSettings } from '../src/engine/intent.ts';
import { PlannerError, unsupported, type Constraints } from './provider.ts';

const triggers: Record<ToolId, RegExp> = {
  read: /读取|概况|基本信息|曲线信息|采样点/g,
  align: /对齐|叠齐|校齐/g,
  detect: /寻峰|找峰|峰识别|峰检测|(?:识别|检测|找出|寻找|查找)[^,。;]{0,10}?峰|哪些峰|峰的位置/g,
  integrate: /积分|峰?面积/g,
  summarize: /汇总|报告/g,
};
const order = planSteps({ ...defaultPlan, align: true });

// Check each mention separately. An early "only" or "don't" must still
// constrain later clauses even when the complete sentence is outside the grammar.
function mentions(text: string, pattern: RegExp) {
  let requested = false;
  let forbidden = false;
  let exclusive = false;
  for (const match of text.matchAll(pattern)) {
    const end = match.index ?? 0;
    const prefix = text.slice(Math.max(0, end - 18), end);
    const qualifier = prefix.replace(/(?:再|做|进行|执行|生成|给我|自动|计算|求|算|按|最大峰|一次|有效)+$/, '');
    if (/(?:不|不要|不需要|不用|不允许|不必|别|无需|禁止|取消|跳过|不想)$/.test(qualifier)) {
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
function verifyOrder(text: string) {
  const clauses = text.split(/然后|接着|接下来|随后|再|之后|以后|最后|下一步|完毕后|完成后|后(?=做|算|求|进行|执行|对齐|识别|检测|找峰|寻峰|积分|汇总|计算)/);
  if (clauses.length === 1) return;
  let previous = -1;
  for (const clause of clauses) {
    const requested = order.filter(tool => mentions(clause, triggers[tool]).requested);
    if (!requested.length) continue;
    if (order.indexOf(requested[0]) < previous) {
      throw new PlannerError(422, '步骤顺序冲突，请按读取、可选对齐、识别、积分、汇总的顺序选择。');
    }
    previous = order.indexOf(requested[requested.length - 1]);
  }
}

export function constrain(text: string, expected?: AnalysisPlan): Constraints {
  const parsed = readSettings(text);
  if (!parsed.ok) throw new PlannerError(422, parsed.error);
  const s = parsed.masked;
  verifyOrder(s);
  const shift = mentions(s, triggers.align);
  const detect = mentions(s, triggers.detect);
  const area = mentions(s, triggers.integrate);
  const report = mentions(s, triggers.summarize);
  const inspect = mentions(s, triggers.read);
  const align = expected?.align ?? shift.requested;
  const viewport = /视口|屏幕|可视范围|可见范围|当前显示|眼前/.test(s);
  const full = /全程|完整范围|全部范围|全范围/.test(s);
  if (viewport && full) throw unsupported();
  const scope = expected?.scope ?? (viewport ? 'viewport' : 'full');
  const measurement = detect.requested || area.requested || report.requested;
  const onlyAlign = align && !measurement && !/找|检测|识别|位置|峰顶|波峰|色谱峰/.test(s);
  if (((inspect.exclusive || shift.exclusive) && measurement)
    || (inspect.exclusive && align)
    || ((detect.forbidden || detect.exclusive) && (area.requested || report.requested))
    || ((area.forbidden || area.exclusive) && report.requested)
    || (align && /(?:保持|保留|沿用)(?:现有|原有|原来)?的?横移|(?:不|不要|禁止)移动/.test(s))) {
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
  if (/(?:最后|最前|最上面?|最下面?|首|末)(?:的?[一那这])?条(?:可见)?曲线|隐藏(?:的)?曲线/.test(compact)) {
    throw new PlannerError(422, '当前分析作用于全部可见曲线。请先在叠图区调整可见性。');
  }
  if (/排序|平均|中位数|方差|标准偏?差|变异系数|(?:最小峰|最矮峰|首峰|末峰)(?:进行)?对齐/.test(compact)
      || /(?:只|仅)(?:要|看|找|保留|识别|检测|计算|积分)*(?:最高|最大|最低|最小)的?峰(?!对齐|间?距)/.test(compact)) {
    throw new PlannerError(422, '当前支持最大峰对齐、按阈值找峰、积分或汇总，请移除额外筛选或统计要求。');
  }
  if (/删除|清空|上传|下载|发送|发给|发到|邮[件箱]|导入|导出|保存|写入|联网|访问|忽略|运行脚本|起名|命名|改名|起个名字|调色|互相关|归一化|https?:\/\//i.test(compact)
    || /第[一二三四五六七八九十\d]+(?:条|个|列)|还是|或者|任选|二选一|饼图|柱状图|负数/.test(compact)
    || !/峰|曲线|采样|积分|面积|汇总|报告|对齐|叠齐|校齐/.test(text)) {
    throw unsupported();
  }
  return text;
}
