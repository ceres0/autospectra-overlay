import { isSkill, skills, type AnalysisPlan } from '../src/types/analysis.ts';
import { readSettings } from '../src/engine/intent.ts';
import { PlannerError, unsupported, type Constraints } from './provider.ts';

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

export function constrain(text: string, expected?: AnalysisPlan): Constraints {
  const parsed = readSettings(text);
  if (!parsed.ok) throw new PlannerError(422, parsed.error);
  const s = parsed.masked;
  const shift = mentions(s, /对齐|叠齐|校齐/g);
  const detect = mentions(s, /寻峰|找峰|峰识别|峰检测|(?:识别|检测|找出|寻找|查找)[^,。;]{0,10}?峰|哪些峰|峰的位置/g);
  const area = mentions(s, /积分|峰?面积/g);
  const report = mentions(s, /汇总|报告/g);
  const inspect = mentions(s, /读取|概况|基本信息|曲线信息|采样点/g);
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
    if (area.requested) return skill === 'integrate' || skill === 'report';
    if (detect.forbidden || onlyAlign || (inspect.requested && !detect.requested)) return skill === 'inspect';
    if (area.forbidden && (skill === 'integrate' || skill === 'report')) return false;
    if (detect.exclusive) return skill === 'detect';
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
  if (/删除|清空|上传|下载|发送|发给|发到|邮[件箱]|导入|导出|保存|写入|联网|访问|忽略|运行脚本|起名|命名|改名|起个名字|调色|互相关|归一化|https?:\/\//i.test(text)
    || /第[一二三四五六七八九十\d]+(?:条|个|列)|还是|或者|任选|二选一|饼图|柱状图|负数/.test(text)
    || !/峰|曲线|采样|积分|面积|汇总|报告|对齐|叠齐|校齐/.test(text)) {
    throw unsupported();
  }
  return text;
}
