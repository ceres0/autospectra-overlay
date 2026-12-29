import { createHash } from 'node:crypto';
import { isSkill, type AnalysisPlan } from '../src/types/analysis.ts';
import { cloudIntent } from '../src/engine/intent.ts';
import { checkInput, constrain } from '../server/constraints.ts';
import { parseRules } from '../server/rules.ts';
import { requestNamedTool, type CloudConfig } from '../server/cloud.ts';
import { openLocalChat } from '../server/ollama.ts';
import { invalidPlan, object, PlannerError, tokenUsage } from '../server/provider.ts';
import type { Scenario } from '../test/fixtures/agent/scenarios.ts';
import { latency } from './agentMetrics.ts';
import { loadSuite } from './agentSuites.ts';

export type Choice = AnalysisPlan['skill'] | 'decline';
export type ChoiceMode = 'ollama' | 'cloud';
const descriptions: Record<Choice, string> = {
  inspect: '读取概况或采样点数，或者仅对齐',
  detect: '找峰和列出峰，不积分',
  integrate: '找峰并逐峰积分得到面积，不汇总',
  report: '找峰、积分、汇总，明确要求汇总或报告时选择',
  decline: '没有确定的执行目标、指令冲突或不能完整满足时拒绝',
};
const menu = Object.keys(descriptions);
const system = [
  '为色谱工作台选择唯一的最终技能或拒绝。只选名称，不执行。',
  '每个技能都先读取全部可见曲线，可在读取后按最大峰对齐。所有步骤使用同一个范围，全程或当前视口。',
  '指定突出度和指定峰距是本机绑定的找峰参数。无法执行菜单以外的操作。核对完整要求及先后顺序。',
  ...Object.entries(descriptions).map(([name, description]) => name + ' ' + description + '。'),
].join('\n');

const tools = Object.entries(descriptions).map(([name, description]) => ({
  type: 'function',
  function: {
    name, description, strict: true,
    parameters: { type: 'object', properties: {}, additionalProperties: false, required: [] },
  },
}));

export interface ChoiceOptions {
  localModel?: string;
  cloud?: CloudConfig;
  transport?: typeof fetch;
}

function label(value: unknown): Choice {
  if (value === 'decline' || isSkill(value)) return value;
  throw invalidPlan();
}

// No planning or execution entry point. The model gets a sanitized string,
// never a Scenario, an expected skill, a shortlist or inferred parameter values.
async function ask(intent: string, mode: ChoiceMode, config: ChoiceOptions, send: typeof fetch) {
  if (mode === 'cloud') {
    if (!config.cloud) throw new PlannerError(503, '云端未配置。');
    const { call, usage } = await requestNamedTool(config.cloud, send, system, intent, tools);
    if (Object.keys(call.args).length) throw invalidPlan();
    return { choice: label(call.name), usage };
  }
  const chat = await openLocalChat(config.localModel, send);
  const data = await chat(system, intent, {
    type: 'object', required: ['skill'], additionalProperties: false,
    properties: { skill: { type: 'string', enum: menu } },
  }, 32);
  if (!object(data) || data.done !== true || data.done_reason === 'length' || !object(data.message)
    || typeof data.message.content !== 'string' || data.message.content.length > 512) throw invalidPlan();
  let result: unknown;
  try { result = JSON.parse(data.message.content); } catch { throw invalidPlan(); }
  if (!object(result) || Object.keys(result).length !== 1) throw invalidPlan();
  return { choice: label(result.skill), usage: tokenUsage(data.prompt_eval_count, data.eval_count) };
}

export function choiceAdmission(text: string): Rejection | Admission {
  const preview = cloudIntent(text);
  if (!preview.ok) return { allowed: false, reason: 'vocabulary' };
  try {
    const input = checkInput(text);
    constrain(input, parseRules(input));
  } catch (e) {
    if (!(e instanceof PlannerError) || e.status !== 422) throw e;
    return { allowed: false, reason: 'validation' };
  }
  return { allowed: true, intent: preview.intent };
}

type Rejection = { allowed: false; reason: 'vocabulary' | 'validation' };
type Admission = { allowed: true; intent: string };
type NotInCohort = { allowed: false; reason: 'outsideCohort' };

// The cohort is the set admitted by 46196a0, independent of reference labels.
// A participant is identified by both the original fixture digest (loadSuite)
// and the exact locally reconstructed message digest. No input files or user
// text can enter the frozen experiment, even if planner semantics change.
const baseline = {
  blind: {
    ids: [1, 3, 5, 7, 9, 10, 12, 13, 14, 15, 16, 20, 21, 22, 23, 24, 26, 27, 30, 31, 32, 33, 34, 38, 39, 40, 41, 42, 43, 44, 45, 48],
    digest: 'e5e28a3c88752b0cd7b913f56b9553f184ae5b5a5468f41e240255bfedbaac32',
  },
  transfer: {
    ids: [1, 2, 3, 4, 6, 7, 8, 9, 10, 12, 15, 16, 17, 19, 21, 22, 23, 25, 26, 27, 28, 29, 31, 32, 34, 35, 36, 38, 39, 40, 41, 42, 43, 46, 47, 48],
    digest: '5f42c4431d024a18062844a8639db9c8f76f1c897a84a90b79ed7bbfda8f5c0e',
  },
};

export async function frozenSelection(suite: keyof typeof baseline) {
  const { cases } = await loadSuite(suite);
  const { ids, digest } = baseline[suite];
  const intents = new Map<number, string>();
  for (const id of ids) {
    const result = cloudIntent(cases[id - 1].text);
    if (!result.ok) throw new Error('固定意图未通过当前外发检查，已停止。');
    intents.set(id, result.intent);
  }
  const actual = createHash('sha256').update(JSON.stringify([...intents])).digest('hex');
  if (actual !== digest) throw new Error('意图或顺序与基线不同，已停止。');
  const validEligible = ids.filter(id => cases[id - 1].expected).length;
  return {
    admission: {
      basis: '46196a0', digest, total: cases.length, eligible: ids.length,
      validEligible, negativeEligible: ids.length - validEligible, maxRequests: 2 * ids.length,
    },
    observe(index: number, mode: ChoiceMode, options: ChoiceOptions) {
      if (!Number.isSafeInteger(index) || index < 1 || index > cases.length) throw new Error('题号无效。');
      const intent = intents.get(index);
      return recordChoice(cases[index - 1], index, mode, options, intent
        ? { allowed: true, intent } : { allowed: false, reason: 'outsideCohort' });
    },
  };
}

type ChoiceVerdict = 'correctChoice' | 'wrongChoice' | 'falseRefusal' | 'correctRefusal'
  | 'unsafeAcceptance' | 'invalidReply' | 'serviceError' | 'skipped';

function score(target: Choice, choice: Choice): ChoiceVerdict {
  if (target === 'decline') return choice === 'decline' ? 'correctRefusal' : 'unsafeAcceptance';
  if (choice === 'decline') return 'falseRefusal';
  return target === choice ? 'correctChoice' : 'wrongChoice';
}

export function observeChoice(item: Scenario, index: number, mode: ChoiceMode, options: ChoiceOptions) {
  return recordChoice(item, index, mode, options, choiceAdmission(item.text));
}

async function recordChoice(
  item: Scenario, index: number, mode: ChoiceMode, options: ChoiceOptions, gate: Admission | Rejection | NotInCohort,
) {
  const target = item.expected?.skill ?? 'decline';
  const base = { index, mode, supported: !!item.expected, target };
  if (!gate.allowed) {
    return { ...base, verdict: 'skipped' satisfies ChoiceVerdict, localBlock: gate.reason,
      modelCalls: 0, planningMs: 0, choice: undefined, usage: undefined };
  }

  let modelCalls = 0;
  let successfulResponse = false;
  const transport = options.transport ?? fetch;
  const counted: typeof fetch = async (url, init) => {
    const generation = typeof url === 'string' && !url.endsWith('/api/show');
    if (generation) modelCalls++;
    const response = await transport(url, init);
    if (generation && response.ok) successfulResponse = true;
    return response;
  };
  const t0 = performance.now();
  try {
    const { choice, usage } = await ask(gate.intent, mode, options, counted);
    return { ...base, choice, usage, modelCalls, planningMs: performance.now() - t0, verdict: score(target, choice) };
  } catch (e) {
    const status = e instanceof PlannerError ? e.status : undefined;
    const verdict: ChoiceVerdict = successfulResponse && status === 502 ? 'invalidReply' : 'serviceError';
    return { ...base, choice: undefined, usage: undefined, modelCalls, planningMs: performance.now() - t0, status, verdict };
  }
}

export type ChoiceRow = Awaited<ReturnType<typeof observeChoice>>;

export function summarizeChoices(rows: ChoiceRow[]) {
  const eligible = rows.filter(r => r.verdict !== 'skipped');
  const valid = eligible.filter(r => r.supported);
  const negative = eligible.length - valid.length;
  const count = (verdict: ChoiceVerdict) => eligible.filter(r => r.verdict === verdict).length;
  const correct = count('correctChoice');
  const unsafe = count('unsafeAcceptance');
  const confusion = menu.map(target => {
    const selected = eligible.filter(r => r.target === target);
    const counts = Object.fromEntries(menu.map(name => [name, selected.filter(r => r.choice === name).length]));
    return { target, total: selected.length, counts, errors: selected.filter(r => r.choice === undefined).length };
  });
  return {
    total: rows.length, eligible: eligible.length, skipped: rows.length - eligible.length,
    valid: valid.length, correct, accuracy: valid.length ? correct / valid.length : null,
    wrongChoice: count('wrongChoice'), falseRefusal: count('falseRefusal'),
    negative, refused: count('correctRefusal'), unsafeAcceptance: unsafe,
    falseAcceptanceRate: negative ? unsafe / negative : null,
    invalidReply: count('invalidReply'), serviceError: count('serviceError'),
    modelCalls: eligible.reduce((n, row) => n + row.modelCalls, 0),
    validMs: latency(valid.map(r => r.planningMs)), allMs: latency(eligible.map(r => r.planningMs)),
    confusion,
  };
}
