import { isAnalysisPlan, type AnalysisPlan } from '../types/analysis.ts';
import { readSettings } from './intent.ts';

/** A follow-up is an explicit local edit. Keep unmentioned fields, never replay prompts. */
export function refinePlan(base: AnalysisPlan, text: string): AnalysisPlan {
  if (!isAnalysisPlan(base)) throw new Error('请先修正当前参数。');
  const parsed = readSettings(text, base);
  if (!parsed.ok) throw new Error(parsed.error);
  const next = { ...base, ...parsed.settings };
  const seen = new Set<string>();
  const change = (field: string) => {
    if (seen.has(field)) throw new Error('请为每项设置只指定一个值。');
    seen.add(field);
  };
  for (const part of parsed.masked.split(/[,、;。]/).filter(Boolean)) {
    const clause = part.replace(/^(?:请)?(?:把)?(?:范围|任务)?(?:改为|改成|切换到|换成|设为)?/, '');
    if (/^〈[高距]〉$/.test(clause)) {
      change('settings' + clause);
    } else if (/^(?:全程|当前视口|视口|可见范围)$/.test(clause)) {
      change('scope');
      next.scope = clause === '全程' ? 'full' : 'viewport';
    } else if (/^(?:不|不要|取消|先|开启|按最大峰)?对齐$/.test(clause)) {
      change('align');
      next.align = !/^(?:不|取消)/.test(clause);
    } else if (/^(?:只|仅)?(?:识别峰|寻峰|积分|积分并汇总|汇总|读取概况)$/.test(clause)) {
      change('skill');
      next.skill = clause.includes('汇总') ? 'report' : clause.includes('积分') ? 'integrate'
        : clause.includes('读取') ? 'inspect' : 'detect';
    } else {
      throw new Error('请用逗号分隔修改项，例如“改为当前视口，取消对齐，峰距 0.3”。');
    }
  }
  if (!seen.size || (next.skill === 'inspect' && parsed.masked.includes('〈'))) {
    throw new Error('请填写适用于当前任务的修改项。');
  }
  return next;
}
