import { isAnalysisPlan, isSkill, skills, type AnalysisPlan } from '../src/types/analysis.ts';
import type { PlannedTask, PlanRequest } from '../src/types/planning.ts';
import { cloudIntent, readSettings } from '../src/engine/intent.ts';
import { localProvider } from './ollama.ts';
import { parseRules } from './rules.ts';
import { PlannerError, unsupported, invalidPlan, type Constraints, type ModelProvider } from './provider.ts';

export { PlannerError } from './provider.ts';

export interface Providers {
  local: ModelProvider;
  cloud?: { host: string; provider: ModelProvider };
}

// Independently enforce explicit limits. Neither a valid JSON shape nor a model's
// "supported" flag is sufficient to authorize a different action.
function constrain(text: string, expected?: AnalysisPlan): Constraints {
  const parsed = readSettings(text);
  if (!parsed.ok) throw new PlannerError(422, parsed.error);
  const s = parsed.masked;
  const noShift = /(?:不|不要|不用|不需要|无需|跳过|别|禁止)(?:再|做|进行|执行|自动|按|最大峰)*(?:对齐|叠齐|校齐|移动)/.test(s);
  const align = expected?.align ?? (!noShift && /对齐|叠齐|校齐/.test(s));
  const viewport = /视口|屏幕|可视范围|可见范围|当前显示|眼前/.test(s);
  const full = /全程|完整范围|全部范围|全范围/.test(s);
  if (viewport && full) throw unsupported();
  const scope = expected?.scope ?? (viewport ? 'viewport' : 'full');

  const negative = '(?:不需要|不要|不用|无需|禁止|跳过|别|不)(?:再|做|进行|计算|求|生成|给我|算)*';
  const noIntegral = new RegExp(negative + '(?:积分|峰?面积)').test(s);
  const noReport = new RegExp(negative + '(?:汇总|报告)').test(s);
  const noDetect = new RegExp(negative + '(?:找峰|寻峰|识别峰|检测峰|峰识别|峰检测)').test(s);
  const requiresReport = !noReport && /汇总|生成报告/.test(s);
  const requiresArea = !noIntegral && /积分|面积/.test(s);
  const overview = /概况|基本信息|采样点/.test(s) && !/找峰|检测峰|识别峰|寻峰/.test(s);
  if ((noIntegral && requiresReport) || (noDetect && (requiresArea || requiresReport))) throw unsupported();
  const permitted = Object.keys(skills).filter(isSkill).filter(skill => {
    if (expected && expected.skill !== skill) return false;
    if (requiresReport) return skill === 'report';
    if (skill === 'report' && noReport) return false;
    if (requiresArea) return skill === 'integrate' || skill === 'report';
    if (noDetect || overview) return skill === 'inspect';
    if (noIntegral && (skill === 'integrate' || skill === 'report')) return false;
    if (skill === 'inspect' && /〈[高距]〉/.test(s)) return false;
    return true;
  });
  if (!permitted.length) throw unsupported();
  return { align, scope, permitted, settings: parsed.settings };
}

function checkInput(instruction: string) {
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

export async function planTask(
  request: PlanRequest, providers: Providers, cancellation?: AbortSignal,
): Promise<PlannedTask> {
  const start = performance.now();
  const { instruction } = request;
  const text = checkInput(instruction);
  const expected = parseRules(text);
  const constraints = constrain(text, expected);
  const mode = request.mode === 'auto' ? (expected ? 'rules' : 'ollama') : request.mode;
  const duration = () => Math.round(performance.now() - start);
  if (mode === 'rules') {
    if (!expected) throw unsupported();
    return { plan: expected, receipt: { mode, durationMs: duration(), attempts: 0 } };
  }

  let provider: ModelProvider;
  let message: string;
  if (request.mode === 'cloud') {
    if (!providers.cloud) throw new PlannerError(503, '云端未配置。请使用本机模型或规则模式。');
    const preview = cloudIntent(instruction);
    if (!preview.ok) throw new PlannerError(422, preview.error);
    if (request.approval?.host !== providers.cloud.host || request.approval.intent !== preview.intent) {
      throw new PlannerError(403, '请重新核对并确认本次云端请求。');
    }
    provider = providers.cloud.provider;
    message = preview.intent;
  } else if (mode === 'ollama') {
    provider = providers.local;
    // The auto route owns numeric settings, scope and alignment locally.
    constraints.selectionOnly = request.mode === 'auto';
    message = instruction;
  } else throw new PlannerError(400, '解析模式无效。');

  if (provider.mode !== mode) throw new PlannerError(503, '规划服务与所选模式不符。');
  const { plan, usage, attempts, costUsd } = await provider.propose(message, constraints, cancellation);
  if (!isAnalysisPlan(plan) || !constraints.permitted.includes(plan.skill)
      || constraints.scope !== plan.scope || constraints.align !== plan.align
      || plan.minProminencePct !== constraints.settings.minProminencePct
      || plan.minDistance !== constraints.settings.minDistance) throw invalidPlan();
  return { plan, receipt: { mode, durationMs: duration(), attempts, usage, costUsd } };
}

// Preserve the original local-only command and test entry point.
export async function planInstruction(
  instruction: string, mode: 'rules' | 'ollama', model: string | undefined, cancellation?: AbortSignal,
): Promise<AnalysisPlan> {
  const { plan } = await planTask({ mode, instruction }, { local: localProvider(model) }, cancellation);
  return plan;
}
