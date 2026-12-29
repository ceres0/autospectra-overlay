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
    // Reading is mandatory for every task. "先读取，再只检测" restricts the
    // final operation; "只读取，再检测" still contradicts an earlier limit.
    const afterRead = last >= 0 && actions[last].step === 'read';
    if (index <= last || exclusive || (modifier?.[2] && last >= 0 && !afterRead)) throw unsupported();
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

/** Extra fast path for auto mode only. Keep every unrecognized clause in the
 * string so parseRules must still consume it. Never infer intent from a partial
 * keyword match. The caller verifies all five fields against the original. */
export function parseConversationalCommand(text: string): AnalysisPlan | undefined {
  const normalized = text
    .replace(/^(?:麻烦|请)?(?:你)?(?:能否|能不能|能)?(?:帮我|帮忙|给我)?\s*/, '')
    .replace(/(?:即可|就好|就行|就可以了|可以吗|吗)?[。.!?]?$/, '')
    .replace(/(?:随后|接下来|最后)/g, '然后')
    .replace(/(?:针对|在|对)?(?:当前)?(?:屏幕|视口|可视范围|可见范围|显示区域)(?:中|内|里)?/g, '视口')
    .replace(/(?:针对|在|对)?(?:完整范围|全程|全部范围)/g, '全程')
    // A scoped object before 积分 still describes the full peak set in that scope.
    .replace(/(视口|全程)的?(?:所有|各个|每个)?峰(?=(?:自动)?积分)/g, '$1')
    .replace(/(?:保留|保持)(?:现有|原来的)横移/g, '不对齐')
    .replace(/(?:读取|查看|查阅)(?:所有|可见|全部)?曲线的?(?:概况|基本信息|信息|数据)/g, '读取曲线')
    .replace(/(?:按)?最大峰对齐/g, '对齐')
    .replace(/(?:对|将|把)(?:所有|全部|各条|每条)?曲线(?:进行)?对齐/g, '对齐')
    .replace(/(?:计算|求|算出|算一下|算一算)(?:各个|所有|每个)?峰?的?(?:积分)?面积/g, '积分')
    .replace(/(?:对|给)?(?:全部|所有|每条|各条)曲线(?=做|进行|找峰|寻峰|识别|检测|积分|汇总)/g, '')
    .replace(/(?:做|进行)(?:一下|一次)?(?=对齐|找峰|寻峰|识别|检测|峰识别|峰检测|自动积分|积分|汇总)/g, '')
    .replace(/(?:识别|检测)(?:曲线上的|所有的?)?(?:有效)?峰/g, '寻峰')
    .replace(/(?:汇总报告|汇总结果|积分汇总)/g, '汇总')
    .replace(/(?:对齐|积分|找峰|寻峰)(?:一下|以后|之后|后)/g, part =>
      part.replace(/(?:一下|以后|之后|后)$/, ''))
    .replace(/(?:不用|不要|无需|不需要|别)做/g, '不');
  if (!normalized || normalized === text) return;
  try {
    return parseRules(normalized);
  } catch (error) {
    // A rewrite that fails the complete grammar is inconclusive. Original
    // safety checks have already run and still guard the model result.
    if (error instanceof PlannerError && error.status === 422) return;
    throw error;
  }
}
