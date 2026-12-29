import { defaultPlan, planSteps, isAnalysisPlan, type AnalysisPlan, type ToolId } from '../src/types/analysis.ts';
import { PlannerError, unsupported } from './provider.ts';

const actions: { step: ToolId; pattern: RegExp; skill?: AnalysisPlan['skill'] }[] = [
  { step: 'read', pattern: /^(?:读取(?:可见)?曲线(?:概况|数据|信息)?|(?:查看)?曲线概况)/ },
  { step: 'align', pattern: /^(?:按?最大峰)?对齐(?:曲线)?/ },
  { step: 'detect', pattern: /^(?:(?:识别|检测)(?:有效)?峰(?:值)?|峰识别|峰检测|寻峰|找峰)/, skill: 'detect' },
  { step: 'integrate', pattern: /^(?:(?:自动|峰面积)?积分|计算(?:峰)?面积)/, skill: 'integrate' },
  { step: 'summarize', pattern: /^(?:汇总(?:结果)?|生成报告)/, skill: 'report' },
];

// Consume every clause. Unknown text can be interpreted only in explicit model mode.
export function parseRules(text: string): AnalysisPlan | undefined {
  const plan: AnalysisPlan = { ...defaultPlan, skill: 'inspect' };
  const parameters = new Set<keyof AnalysisPlan>();
  const forbidden = new Set<ToolId>();
  let last = -1;
  let exclusive = false;
  let rest = text.replace(/^(?:请(?:你)?(?:帮我)?|帮我)\s*/, '').replace(/[。.!！]$/, '').trim();
  while (rest) {
    rest = rest.replace(/^(?:[,、;]\s*)?(?:(?:先|然后|再|并且?|接着)\s*)?/, '');
    const scope = /^(?:在|对)?(全程|全范围|全部范围|(?:当前)?(?:视口|可视范围|可见范围))(?:内|中)?/.exec(rest);
    if (scope) {
      if (parameters.has('scope')) throw unsupported();
      parameters.add('scope');
      plan.scope = scope[1].startsWith('全') ? 'full' : 'viewport';
      rest = rest.slice(scope[0].length).trimStart();
      continue;
    }
    const parameter = /^(?:最小|最低)?(突出度|峰距|峰间距)(?:阈值)?\s*(?:设为|为|:|=)?\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*(%)?/.exec(rest);
    if (parameter) {
      const key = parameter[1] === '突出度' ? 'minProminencePct' : 'minDistance';
      if (parameters.has(key)) throw unsupported();
      if ((key === 'minProminencePct') !== Boolean(parameter[3])) {
        throw new PlannerError(422, '突出度请使用百分比，峰距请使用原始横轴单位的数值。');
      }
      parameters.add(key);
      plan[key] = Number(parameter[2]);
      rest = rest.slice(parameter[0].length).trimStart();
      continue;
    }
    const modifier = /^(?:(不要|不用|无需|不需要|不做|跳过|别|不)|(仅需|只需|只|仅))\s*/.exec(rest);
    if (modifier) rest = rest.slice(modifier[0].length);
    const index = actions.findIndex(action => action.pattern.test(rest));
    if (index < 0) return undefined;
    const { step, pattern, skill } = actions[index];
    rest = rest.replace(pattern, '').trimStart();
    if (modifier?.[1]) {
      forbidden.add(step);
      continue;
    }
    if (index <= last || exclusive || (modifier?.[2] && last >= 0)) throw unsupported();
    last = index;
    exclusive = Boolean(modifier?.[2]);
    if (skill) plan.skill = skill;
    if (step === 'align') plan.align = true;
  }
  if (!isAnalysisPlan(plan)) throw new PlannerError(422, '突出度应在 0% 到 100% 之间，峰距应为非负有限数。');
  if (last < 0 || planSteps(plan).some(step => forbidden.has(step))) throw unsupported();
  if (plan.skill === 'inspect' && (parameters.has('minDistance') || parameters.has('minProminencePct'))) {
    throw new PlannerError(422, '设置寻峰参数时，请同时指定识别峰、积分或汇总。');
  }
  return plan;
}
