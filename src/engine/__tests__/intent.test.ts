import { describe, expect, it } from 'vitest';
import { cloudIntent, goalCompletions } from '../intent';

describe('complete an underspecified request locally', () => {
  it('preserves the viewport, zero thresholds and valid units without guessing the final operation', () => {
    const options = goalCompletions('当前视口，峰距 0.42，突出度 0%');
    expect(options.map(o => o.label)).toEqual(['识别峰', '计算峰面积', '积分并汇总']);
    expect(options[1].text).toBe('当前视口，最小突出度 0%，最小峰距 0.42，计算峰面积');
    expect(goalCompletions('全程').map(o => o.label)).toContain('按最大峰对齐');
    expect(goalCompletions('这些曲线')).toHaveLength(5);
  });

  it.each([
    '', '，', '当前屏幕和全程', '视口，峰距 0.2，峰距 1.2', '全程，峰距 10%',
    '不对齐，突出度 8%', '只分析部分曲线', '当前视口，峰距 0.2，只检测最大峰',
    '视口，积分', '只要一条曲线，峰距 0.2', '视口，峰距 0.2，样本A',
  ])('cannot silently omit clauses from %s', text => {
    expect(goalCompletions(text)).toEqual([]);
  });
});

describe('local cloud preview', () => {
  it.each([
    '先求各个峰的面积，再把结果算出来',
    '找一下这部分曲线的峰',
    '把曲线里的峰找出来',
    '能帮我查看基本信息吗',
    '请保留现有横移，随后识别峰',
    '只要让曲线对齐即可',
    '看看当前有几个采样点',
    '针对这几条曲线，不需要调整',
    '汇总之前找峰',
  ])('accepts a fully covered phrase: %s', text => {
    expect(cloudIntent(text).ok).toBe(true);
  });

  it('uses only safe tokens and placeholders, with no incomplete matches', () => {
    const p = cloudIntent('请把面积算出来，突出度 12.5%，峰距 0.72');
    expect(p).toEqual({ ok: true, intent: '请 把 面积 算 出来 ， 指定突出度 ， 指定峰距' });
    for (const extra of ['新样本', 'A00019', '样本.csv', '123', '研究组', '/a', 'ⅠⅡ', 'AB-12', '自定义']) {
      expect(cloudIntent('请把面积算' + extra + '出来').ok).toBe(false);
      expect(cloudIntent('把峰找出来' + extra).ok).toBe(false);
    }
  });

  it('renders the report alias as an explicit summary without exposing parameters', () => {
    expect(cloudIntent('求面积并生成报告，峰距 1.25')).toEqual({
      ok: true, intent: '求 面积 并 生成 汇总 报告 ， 指定峰距',
    });
  });

  it('makes the workspace scope explicit and preserves an existing shift without sending its value', () => {
    expect(cloudIntent('保留现有横移，识别这几条曲线上的峰')).toEqual({
      ok: true, intent: '不 再 对齐 ， 识别 当前 可见 曲线 上 的 峰',
    });
    for (const prefix of ['不要', '不要再', '别继续', '不需要再', '跳过', '不 做']) {
      expect(cloudIntent(prefix + '保留现有横移，积分').ok).toBe(false);
    }
    expect(cloudIntent('保留现有横移 1.5，积分').ok).toBe(false);
    expect(cloudIntent('识别这几条样本 A 的峰').ok).toBe(false);
  });
});
