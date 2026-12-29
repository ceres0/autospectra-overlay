import { describe, expect, it, vi } from 'vitest';
import { planTask } from '../server/planner.ts';
import { checkInput, constrain } from '../server/constraints.ts';
import { parseRules } from '../server/rules.ts';
import { localProvider } from '../server/ollama.ts';
import { cloudIntent, goalCompletions, readSettings } from '../src/engine/intent.ts';

function interpret(instruction: string) {
  const t = checkInput(instruction);
  return constrain(t, parseRules(t));
}

describe('explicit goal and dependency checks', () => {
  it.each([
    '给曲线做个分析', '请看看峰值要不要做积分', '我需要汇总这些结果吗？',
    '这幅叠图有哪些分析可以做', '当前的曲线，峰距 0.44', '不要对齐，别积分',
    '别读取曲线信息，直接算面积', '不需要把结果汇总，却要生成报告',
    '将采样点数改为原来的一半后计算面积', '在积分之前就汇总结果',
    '按曲线的峰面积对齐后再识别峰', '把色谱峰都移动到一起，接着计算面积',
    '只把部分曲线对齐然后积分', '先看每个峰的面积再去寻峰', '检测峰之前计算面积',
    '不想在可视范围内寻峰，却要对当前视口积分', '需要做一次全程积分吗',
    '这些峰的面积都要统计吗？', '是不是要找峰再汇总？', '可见曲线需要对齐吗，别求面积',
    '我想改视口内这些曲线的采样点数', '只读取曲线再检测峰', '先读取曲线，再只找峰并汇总',
    '不做峰识别再给我积分', '跳过峰识别再积分', '曲线最大峰的面积是多少',
    '请给出每条曲线的最大峰面积', '积分或汇总', '只算各个通道的最高峰',
  ])('asks for clarification before model access for %s', async instruction => {
    const send = vi.fn<typeof fetch>();
    const providers = { local: localProvider('demo', send) };
    await expect(planTask({ instruction, mode: 'auto' }, providers)).rejects.toMatchObject({ status: 422 });
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    ['我只需要检测有效峰，别给出面积', 'detect', 'full', false],
    ['采样点有多少，帮我读一下当前窗口的曲线概况', 'inspect', 'viewport', false],
    ['能帮我统计画面上有哪些有效峰吗？', 'detect', 'viewport', false],
    ['给我计算峰面积，在计算面积之前先按最大峰校齐', 'integrate', 'full', true],
    ['给我一份汇总报告，先对齐，再检测峰和积分', 'report', 'full', true],
    ['请问可以帮我计算峰面积吗？', 'integrate', 'full', false],
    ['不要再次移动曲线，针对视口里面的峰计算面积即可', 'integrate', 'viewport', false],
    ['不需要先对齐，汇总峰面积', 'report', 'full', false],
    ['不要做曲线对齐，先检测峰', 'detect', 'full', false],
    ['叠齐后无需找峰或积分', 'inspect', 'full', true],
    ['识别曲线的峰，别积分和汇总', 'detect', 'full', false],
    ['对齐曲线，不需要检测峰、计算面积或汇总', 'inspect', 'full', true],
    ['全程峰识别再积分', 'integrate', 'full', false],
    ['先读取曲线，再只检测峰', 'detect', 'full', false],
    ['读取可见曲线信息，随后仅计算峰面积', 'integrate', 'full', false],
    ['你能帮我读取曲线的采样点数吗？', 'inspect', 'full', false],
    ['先按最大峰对齐，然后给我逐峰面积', 'integrate', 'full', true],
  ])('keeps committed goals including polite questions in %s', (text, skill, scope, align) => {
    if (typeof text !== 'string') throw new Error('missing text');
    expect(interpret(text)).toEqual(expect.objectContaining({ permitted: [skill], scope, align }));
  });
});

describe('locally bound values', () => {
  it('all local completions are complete executable commands, with the same specified slots', async () => {
    const send = vi.fn<typeof fetch>();
    const providers = { local: localProvider('demo', send) };
    for (const fragment of ['全程', '当前视口', '曲线，峰距 0.36', '当前窗口，突出度 0%，峰距 2.8']) {
      const options = goalCompletions(fragment);
      const parsed = readSettings(fragment);
      expect(options.length).toBeGreaterThan(0);
      if (!parsed.ok) throw new Error('invalid fixture');
      for (const option of options) {
        const result = await planTask({ mode: 'auto', instruction: option.text }, providers);
        expect(result.receipt.mode).toBe('rules');
        if (result.plan.skill !== 'inspect') expect(result.plan).toMatchObject(parsed.settings);
        expect(result.plan.scope).toBe(fragment.includes('当前') ? 'viewport' : 'full');
      }
    }
    expect(send).not.toHaveBeenCalled();
  });

  it('binds only unambiguous reversed fields while keeping values off the wire', () => {
    const text = '以 ９.５％ 为突出度，以 0.12 为峰间距，先识别峰，再积分并汇总';
    expect(interpret(text)).toMatchObject({ settings: { minProminencePct: 9.5, minDistance: 0.12 } });
    const p = cloudIntent(text);
    expect(p.ok).toBe(true);
    if (p.ok) {
      expect(p.intent).toContain('指定峰距');
      expect(p.intent).not.toMatch(/[0-9]/);
    }
    for (const input of ['以 200% 为突出度', '以 7 为突出度', '以 5% 为峰距', '以 -1 为峰距',
      '以 0.7 为峰距，峰距 0.8', '以 1 2 为峰距', '以 0.4 到 0.7 为峰距',
      '以 1 为峰距 5', '以 1 为峰距.5', '以 1 为峰距阈值2']) {
      expect(readSettings(input).ok).toBe(false);
    }
    expect(cloudIntent(text + '，样本F33')).toMatchObject({ ok: false });
  });
});
