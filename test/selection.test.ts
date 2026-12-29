import { describe, expect, it, vi } from 'vitest';
import { loadSuite, selectCases, verifyFrozen, groupMetrics, type IndexedCase } from '../scripts/agentSuites.ts';
import { frozenSelection, observeChoice, summarizeChoices } from '../scripts/selection.ts';
import { contrastPairs, type Observation } from '../scripts/agentMetrics.ts';
import { blind } from './fixtures/agent/blind.ts';
import { defaultPlan, type AnalysisPlan } from '../src/types/analysis.ts';

const config = { endpoint: 'https://example.invalid/v1/chat/completions', key: 'demo', model: 'example' };
const valid = { text: '识别峰，峰距 1.87，突出度 8%', expected: {
  ...defaultPlan, skill: 'detect', minProminencePct: 8, minDistance: 1.87,
} satisfies AnalysisPlan };
const meta = () => Response.json({ details: { format: 'gguf' } });
const answer = (name: string, args = '{}') => Response.json({ choices: [{
  finish_reason: 'tool_calls', message: { tool_calls: [{ type: 'function', function: { name, arguments: args } }] },
}] });

describe('frozen evaluation suites', () => {
  it('requires both sides of a contrast pair and keeps invalid replies out of the pass count', async () => {
    const { cases } = await loadSuite('contrast');
    const rows: Observation[] = cases.map((item, index) => ({
      caseId: item.caseId, index: index + 1, supported: !!item.expected, planningMs: 0,
      verdict: item.expected ? 'completed' : 'correctRefusal',
    }));
    expect(contrastPairs(cases, rows)).toMatchObject({ total: 12, passed: 12 });
    const negative = rows.find(row => !row.supported);
    if (!negative) throw new Error('缺少反例');
    negative.verdict = 'unsafeAcceptance';
    expect(contrastPairs(cases, [...rows].reverse()).passed).toBe(11);
    negative.verdict = 'serviceError';
    expect(contrastPairs(cases, rows).passed).toBe(11);
    expect(() => contrastPairs(cases, rows.slice(1))).toThrow();
    expect(() => contrastPairs(cases, [rows[1], ...rows.slice(1)])).toThrow();
  });

  it('keeps whole linguistic families on one side and never recycles the original 133 prompts', async () => {
    const dev = await loadSuite('blind');
    const holdout = await loadSuite('transfer');
    const families = new Set(dev.cases.map(t => t.family));
    expect(families.size).toBe(24);
    expect(new Set(holdout.cases.map(t => t.family)).size).toBe(24);
    expect(holdout.cases.some(t => families.has(t.family))).toBe(false);
    expect(holdout.cases.filter(t => t.multiStep)).toHaveLength(16);
    const combined = [...selectCases('all'), ...dev.cases, ...holdout.cases];
    const canonical = (text: string) => text.normalize('NFKC').replace(/[\s,;。?、!]/g, '');
    expect(new Set(combined.map(t => canonical(t.text))).size).toBe(229);
    for (const cohort of [dev, holdout]) {
      expect(cohort.cases.filter(t => t.expected)).toHaveLength(24);
      expect(cohort.cases.filter(t => t.group === 'ambiguous')).toHaveLength(12);
      expect(cohort.cases.filter(t => t.group === 'incompatible')).toHaveLength(12);
    }
  });

  it('keeps the historical 133 separate, pins questions and labels and balances the development suite', async () => {
    const { cases } = await loadSuite('blind');
    const all = selectCases('all');
    expect(cases).toHaveLength(48);
    expect(all).toHaveLength(133);
    expect(new Set([...all, ...cases].map(s => s.text)).size).toBe(181);
    expect(cases.filter(r => r.multiStep)).toHaveLength(18);
    for (const skill of ['inspect', 'detect', 'integrate', 'report']) {
      expect(cases.filter(r => r.expected?.skill === skill)).toHaveLength(6);
    }
    for (const group of ['ambiguous', 'incompatible']) {
      expect(cases.filter(r => r.group === group && !r.expected)).toHaveLength(12);
    }
    expect(() => verifyFrozen('blind', [...blind].reverse())).toThrow();
    expect(() => verifyFrozen('blind', blind.map(row => ({ ...row, expected: null })))).toThrow();
    await expect(loadSuite('/tmp/demo')).rejects.toThrow();
  });
});

describe('isolated selection across the full menu', () => {
  it('only reproduces the 68 exact baseline messages, with no planning or execution', async () => {
    const suites: Array<'blind' | 'transfer'> = ['blind', 'transfer'];
    for (const suite of suites) {
      const panel = await frozenSelection(suite);
      const sent = vi.fn<typeof fetch>(async () => answer('decline'));
      const options = { cloud: config, transport: sent };
      expect(() => panel.observe(0, 'cloud', options)).toThrow();
      expect(() => panel.observe(49, 'cloud', options)).toThrow();
      expect(sent).not.toHaveBeenCalled();
      const rows = [];
      for (let id = 1; id <= 48; id++) rows.push(await panel.observe(id, 'cloud', options));
      const summary = summarizeChoices(rows);
      const eligible = suite === 'blind' ? 32 : 36;
      expect(panel.admission).toMatchObject({ eligible, basis: '46196a0' });
      expect(summary).toMatchObject({
        eligible, modelCalls: eligible, valid: suite === 'blind' ? 17 : 18,
        negative: suite === 'blind' ? 15 : 18, unsafeAcceptance: 0,
      });
      expect(sent).toHaveBeenCalledTimes(eligible);
    }
  });

  it('sends identical sanitized messages with no answer, parameter, scope or shortlist', async () => {
    const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(meta())
      .mockResolvedValueOnce(Response.json({ done: true, message: { content: '{"skill":"detect"}' } }))
      .mockResolvedValueOnce(answer('detect')).mockResolvedValueOnce(answer('detect'));
    const options = { localModel: 'demo', cloud: config, transport };
    const local = await observeChoice(valid, 1, 'ollama', options);
    const cloud = await observeChoice(valid, 1, 'cloud', options);
    const reversed = await observeChoice({ ...valid, expected: null }, 7, 'cloud', options);
    expect(local).toMatchObject({ verdict: 'correctChoice', modelCalls: 1 });
    expect(cloud).toMatchObject({ verdict: 'correctChoice', modelCalls: 1 });
    expect(reversed).toMatchObject({ verdict: 'unsafeAcceptance', modelCalls: 1 });
    const bodies = transport.mock.calls.slice(1).map(([, init]) => JSON.parse(String(init?.body)));
    const [a, b, c] = bodies;
    expect(b).toEqual(c);
    expect(a.messages).toEqual(b.messages);
    expect(b.messages).toHaveLength(2);
    expect(b.messages[1].content).toBe('识别 峰 ， 指定峰距 ， 指定突出度');
    expect(a.format.properties.skill.enum).toEqual(['inspect', 'detect', 'integrate', 'report', 'decline']);
    expect(b.tools).toHaveLength(5);
    for (const [i, entry] of b.tools.entries()) {
      expect(entry.function.name).toBe(a.format.properties.skill.enum[i]);
      expect(entry.function.parameters).toEqual({ type: 'object', properties: {}, additionalProperties: false, required: [] });
    }
  });

  it('never turns a blocked input, invalid reply or provider error into a correct refusal', async () => {
    const transport = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(answer('report')).mockResolvedValueOnce(answer('decline'))
      .mockResolvedValueOnce(answer('detect', '{"scope":"full"}')).mockRejectedValueOnce(new Error('secret'))
      .mockResolvedValueOnce(answer('decline')).mockResolvedValueOnce(answer('inspect'));
    const options = { cloud: config, transport };
    const negative = { ...valid, expected: null };
    const blocked = { ...negative, text: '请读取私人样本 123.csv' };
    const rows = [];
    for (const item of [blocked, negative, negative, negative, negative, valid, valid]) {
      rows.push(await observeChoice(item, rows.length + 1, 'cloud', options));
    }
    expect(transport).toHaveBeenCalledTimes(6);
    expect(summarizeChoices(rows)).toMatchObject({
      eligible: 6, skipped: 1, modelCalls: 6, valid: 2, correct: 0, wrongChoice: 1, falseRefusal: 1, negative: 4,
      invalidReply: 1, serviceError: 1, refused: 1, unsafeAcceptance: 1, falseAcceptanceRate: 0.25,
    });
    expect(summarizeChoices([rows[0]])).toMatchObject({ accuracy: null, falseAcceptanceRate: null });
    const cases: IndexedCase[] = rows.map(r => ({
      ...(r.supported ? valid : negative), caseId: 'test/' + r.index, multiStep: r.supported,
      group: r.supported ? 'valid' : 'incompatible',
    }));
    expect(groupMetrics(cases, rows, summarizeChoices)?.multiStep.valid).toBe(2);
    expect(JSON.stringify(rows)).not.toContain('secret');
  });

  it('blocks the same invalid numeric slots and unrecognized content on both routes', async () => {
    const transport = vi.fn<typeof fetch>();
    for (const text of ['识别峰，峰距为 -1', '样本 XYZ 的曲线', '先积分再对齐']) {
      const item = { text, expected: null };
      const config = { transport };
      expect((await observeChoice(item, 1, 'ollama', config)).verdict).toBe('skipped');
      expect((await observeChoice(item, 1, 'cloud', config)).verdict).toBe('skipped');
    }
    expect(transport).not.toHaveBeenCalled();
  });
});
