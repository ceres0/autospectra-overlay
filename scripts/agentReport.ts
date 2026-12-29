import { plannerLabels, type PlannerRoute } from '../src/types/planning.ts';
import type { Scenario } from '../test/fixtures/agent/scenarios.ts';
import { compareCompleted, gate, type contrastPairs, type Observation, type summarizeObservations } from './agentMetrics.ts';

export interface EvaluationRun {
  mode: PlannerRoute;
  model?: string | null;
  modelCalls: number;
  summary: ReturnType<typeof summarizeObservations>;
  groups?: { multiStep: EvaluationRun['summary']; ambiguous: EvaluationRun['summary']; incompatible: EvaluationRun['summary'] };
  pairs?: ReturnType<typeof contrastPairs>;
  observations: Observation[];
}

const names = {
  completed: '完成', correctRefusal: '正确拒绝', falseRefusal: '误拒绝', unsafeAcceptance: '误接收',
  wrongPlan: '参数不符', wrongExecution: '执行不符', serviceError: '服务异常',
};
function escape(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
const ms = (n?: number | null) => n == null ? '—' : n < 1 ? '<small>&lt;1</small>' : String(Math.round(n));
const percent = (rate: number | null) => rate == null ? '未测' : (rate * 100).toFixed(1) + '%';
const pair = (value: { p50: number | null; p95: number | null }) =>
  value.p50 == null ? '—' : ms(value.p50) + ' / ' + ms(value.p95);
function ratio(n: number, d: number) {
  if (!d) return '—';
  const percent = (n * 100 / d).toFixed(1);
  return '<div class="ratio"><b>' + percent + '%</b> <small>' + n + ' / ' + d +
    '</small></div><div class="bar"><i style="width:' + percent + '%"></i></div>';
}

function summaryRow(run: EvaluationRun) {
  const { mode, model, modelCalls, summary: s } = run;
  return `<tr>
    <th scope="row">${plannerLabels[mode]}${model ? '<small>' + escape(model) + '</small>' : ''}</th>
    <td>${ratio(s.completed, s.valid)}</td><td>${s.refused} / ${s.negative}</td>
    <td class="${s.unsafeAcceptance ? 'warn' : ''}">${percent(s.falseAcceptanceRate)} <small>${s.unsafeAcceptance} / ${s.negative}</small></td>
    <td>${s.serviceError}</td><td>${modelCalls}</td>
    <td>${ms(s.planningMs.p50)}</td><td>${ms(s.planningMs.p95)}</td>
    <td><span class="tag ${s.passes ? 'pass' : 'fail'}">${s.passes ? '通过' : '未通过'}</span></td>
  </tr>`;
}

function breakdown(results: EvaluationRun[]) {
  const paired = results.some(r => r.pairs);
  const rows = results.flatMap(({ mode, groups, pairs }) => {
    if (!groups) return [];
    const { multiStep, ambiguous, incompatible } = groups;
    return [`<tr><th>${plannerLabels[mode]}</th><td>${multiStep.completed} / ${multiStep.valid}</td>
      <td>${ambiguous.unsafeAcceptance} / ${ambiguous.negative}</td>
      <td>${incompatible.unsafeAcceptance} / ${incompatible.negative}</td>
      <td>${ambiguous.modelNegativeCount} / ${incompatible.modelNegativeCount}</td>
      ${paired ? '<td>' + (pairs ? pairs.passed + ' / ' + pairs.total : '—') + '</td>' : ''}</tr>`];
  });
  if (!rows.length) return '';
  return `<h2>多步骤与反例</h2>
    <p>多步骤只统计明确要求两个或以上步骤的指令。后两类应当拒绝或请求澄清。模型覆盖栏按模糊、不兼容的顺序列出实际到达模型的条数。</p>
    <section class="scroll"><table><thead><tr><th>模式</th><th>多步完成</th><th>模糊误接收</th>
    <th>不兼容误接收</th><th>模型覆盖</th>${paired ? '<th>成对通过</th>' : ''}</tr></thead><tbody>${rows.join('')}</tbody></table></section>
    ${paired ? '<p>只有有效任务完成且相应反例被明确拒绝，才算成对通过。</p>' : ''}`;
}

function timingTable(results: EvaluationRun[]) {
  const paired = compareCompleted(results);
  return `<h2>响应时间与模型覆盖</h2>
  <p>耗时列为 P50 / P95，单位 ms。仅模型请求列统计实际调用过模型的有效任务，包含校验、等待和必要的重试。未调用的样例不占该列分母。</p>
  <section class="scroll"><table><thead><tr>
    <th>模式</th><th>有效任务中调用模型</th><th>仅模型请求</th><th>成功任务规划</th>
    <th>成功任务规划 + 计算</th><th>无效请求到达模型</th><th>模型误接收率</th>
  </tr></thead><tbody>${results.map(({ mode, summary: s }) => `<tr>
    <th>${plannerLabels[mode]}</th><td>${s.validRoutedToModel} / ${s.valid}</td><td>${pair(s.modelPlanningMs)}</td>
    <td>${pair(s.successfulPlanningMs)}</td><td>${pair(s.completedMs)}</td>
    <td>${s.modelNegativeCount} / ${s.negative}</td><td>${percent(s.modelFalseAcceptanceRate)}</td>
  </tr>`).join('')}</tbody></table></section>
  ${paired.length ? `<details><summary>只对比两边都完成的相同任务</summary>
    <div class="scroll"><table><thead><tr><th>模式 A</th><th>模式 B</th><th>共同完成</th>
    <th>A 规划 P50 / P95</th><th>B 规划 P50 / P95</th></tr></thead>
    <tbody>${paired.map(r => `<tr><td>${plannerLabels[r.left]}</td><td>${plannerLabels[r.right]}</td>
      <td>${r.shared}</td><td>${pair(r.leftMs)}</td><td>${pair(r.rightMs)}</td></tr>`).join('')}
    </tbody></table></div></details>` : ''}`;
}

function detail(run: EvaluationRun, cases: Scenario[]) {
  const { mode, observations, summary: s } = run;
  const rows = observations.map(o => {
    const ok = o.verdict === 'completed' || o.verdict === 'correctRefusal';
    const routed = o.routedTo ? plannerLabels[o.routedTo] : o.modelCalls
      ? plannerLabels[mode === 'auto' ? 'ollama' : mode] : o.localBlock === 'vocabulary' ? '外发词表' : '本机校验';
    const extra = o.mismatches?.join(', ') || (o.verdict === 'serviceError' && o.status ? 'HTTP ' + o.status : '');
    return `<tr class="${ok ? 'ok' : 'miss'}"><td>${o.index}${o.caseId ? '<small>' + escape(o.caseId) + '</small>' : ''}
      ${o.measurementNote ? '<small>' + escape(o.measurementNote) + '</small>' : ''}</td>
      <td class="prompt">${escape(cases[o.index - 1].text)}</td><td>${routed}
      ${o.selectedSkill ? '<small>' + escape(o.selectedSkill) + '</small>' : ''}</td>
      <td class="${ok ? '' : 'warn'}">${names[o.verdict]}${extra ? '<small>' + escape(extra) + '</small>' : ''}</td>
      <td>${o.modelCalls ?? '—'}</td><td>${ms(o.planningMs)}</td><td>${ms(o.executionMs)}</td></tr>`;
  }).join('');
  const m = s.metering;
  const failed = s.total - s.completed - s.refused;
  const usage = m.covered
    ? '有用量记录的 ' + m.covered + ' 次响应合计输入 ' + m.inputTokens + '、输出 ' + m.outputTokens + ' tokens。' : '';
  const cost = m.costUsd === null ? '' : '按 ' + m.costCovered + ' 次有价格信息的响应估算 $' + m.costUsd.toPrecision(4) + '。';
  return `<details>
    <summary>${plannerLabels[mode]} <span class="${failed ? 'warn' : ''}">${failed ? failed + ' 条需复核' : '全部符合预期'}</span></summary>
    <p>一次完成 ${s.firstPass} 条，重试后完成 ${s.completedAfterRetry} 条。误拒绝 ${s.falseRefusal} 条，其中本机拦截 ${s.blockedValid} 条。参数不符 ${s.wrongPlan} 条，执行不符 ${s.wrongExecution} 条。${usage}${cost}</p>
    <input type="checkbox" id="filter-${mode}"${failed ? ' checked' : ''}><label for="filter-${mode}">只看未通过的样例</label>
    <div class="scroll"><table><thead><tr><th>序号</th><th>合成指令</th><th>处理路径</th><th>判定</th><th>调用数</th><th>规划 ms</th><th>执行 ms</th></tr></thead>
    <tbody>${rows}</tbody></table></div>
${!failed ? '    <p class="empty">没有未通过的样例。</p>' : ''}
  </details>`;
}

export function agentReport(suite: string, cases: Scenario[], results: EvaluationRun[], note?: string) {
  const valid = cases.filter(s => s.expected).length;
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>AutoSpectra · 任务评测 · ${escape(suite)}</title>
<style>
*{box-sizing:border-box} body{margin:0;background:#f4f6fa;color:#182843;font:14px/1.65 system-ui,"PingFang SC","Microsoft YaHei",sans-serif;font-variant-numeric:tabular-nums}
main{margin:auto;max-width:1180px;padding:44px 30px 60px} header{display:flex;align-items:center;justify-content:space-between;color:#36568b;font-weight:650;letter-spacing:.04em}
header code{background:#e5ebfa;padding:3px 12px;border-radius:20px}h1{font-size:30px;line-height:1.2;margin:22px 0 8px}h2{font-size:19px;margin:28px 0 12px}
p{color:#516481;margin:8px 0 18px}section,details{border:1px solid #dde4ee;background:white;border-radius:12px;margin:10px 0}section{overflow:hidden}
.scroll{overflow-x:auto}table{width:100%;border-collapse:collapse;text-align:left;white-space:nowrap}td,th{padding:14px 13px;border-bottom:1px solid #e5ebf2}tr:last-child td,tbody tr:last-child th{border:0}
thead{background:#eef2fa;font-size:12px;color:#405477}tbody th{font-weight:650}td:first-child,th:first-child{padding-left:20px}
small{color:#546883;font-size:12px}th small,.warn small,td:first-child small{display:block;font-weight:400}td.prompt{min-width:220px;max-width:380px;white-space:normal}
.note{padding:12px 16px;border-left:3px solid #3269cc;background:#e9effc;color:#244065;border-radius:4px}header code{overflow-wrap:anywhere}
.ratio{display:flex;gap:10px;align-items:center;justify-content:space-between}.bar{height:5px;margin-top:6px;background:#e9edf5;border-radius:5px;min-width:118px;overflow:hidden}.bar i{display:block;height:100%;background:#3269cc}
.tag{padding:4px 10px;border-radius:5px;font-size:12px;font-weight:600}.pass{background:#def6ed;color:#00674d}.fail{background:#fff0dc;color:#90500f}.warn{color:#ae401c}
details{padding:0 18px}summary{cursor:pointer;font-weight:650;padding:14px 0}summary span{float:right;font-weight:400}input{accent-color:#3269cc;vertical-align:middle;margin:0 8px 0 0}label{cursor:pointer}
details .scroll{margin:12px -18px 0}details td{padding:10px 13px}.miss{background:#fffbf4}input:checked~.scroll .ok,.empty{display:none}input:checked~.empty{display:block;margin:16px 0}
footer{border-top:1px solid #dbe2ed;padding-top:12px;margin-top:28px;color:#546883;font-size:13px}
@media(max-width:650px){main{padding:20px 14px}h1{font-size:24px}body{font-size:13px}}
</style></head>
<body><main><header><span>AutoSpectra Overlay</span><code>${escape(suite)}</code></header>
<h1>分析任务完成情况</h1>
<p>共 ${cases.length} 条合成指令，含 ${valid} 条有效任务和 ${cases.length - valid} 条应拒绝请求。完成率同时检查计划、工具顺序和数值结果。</p>
${note ? '<p class="note">' + escape(note) + '</p>' : ''}
<section><div class="scroll"><table><thead><tr><th>模式</th><th>有效任务完成率</th><th>正确拒绝</th><th>误接收率</th><th>服务异常</th><th>模型调用</th><th>P50 ms</th><th>P95 ms</th><th>验收</th></tr></thead>
<tbody>${results.map(summaryRow).join('')}</tbody></table></div></section>
<p>本轮门槛为完成率至少 ${gate.minimumCompletion * 100}%，正确拒绝率 ${gate.minimumRejection * 100}%，服务异常为零。P50 和 P95 只统计有效任务的规划耗时，包括快速拒绝。</p>
${breakdown(results)}
${timingTable(results)}
<h2>按模式复核</h2>
${results.map(r => detail(r, cases)).join('')}
<footer>结果对应本次运行。模型调用数统计实际发起的生成请求，含重试。未列出的模式没有参测。合成任务用于检查软件行为，真实样本上的识别与积分质量需用独立人工标注评估。</footer>
</main></body></html>`;
}
