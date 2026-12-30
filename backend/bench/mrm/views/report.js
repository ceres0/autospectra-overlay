'use strict';
const $ = (s) => document.getElementById(s);
const data = JSON.parse($('payload').textContent);
const lab = data.studies.independent;
const methods = [
  ['全部留出方法', 'all'],
  ['HILIC 合计', 'HILIC'],
  ['HILIC1b', 'HILIC1b'],
  ['HILIC2', 'HILIC2'],
  ['RP · 未见方法', 'RP'],
];
const sources = [
  ['主目标 · 人工积分', 'manual'],
  ['人工积分 · 无指定通道', 'direct'],
  ['人工积分 · 排除空白', 'nonblank'],
  ['主目标 · 非 MI 标记', 'other'],
  ['内标 · 人工积分', 'standard'],
  ['内标 · 非 MI 标记', 'stdother'],
];
const names = ['原版 + 固定选峰', '固定形态规则', '学习定量 · 初版', '学习定量 · 优化版', '按质量建议报告'];
const n = (v) => Number(v).toLocaleString('zh-CN');
const pct = (a, b) => (b ? ((100 * a) / b).toFixed(2) + '%' : '—');
const val = (x) =>
  x == null ? '—' : Number(x.toPrecision(6)).toLocaleString('zh-CN', { maximumSignificantDigits: 6 });
const total = (xs, fn) => xs.reduce((a, x) => a + Number(Boolean(fn(x))), 0);
function options(node, list) {
  const frag = document.createDocumentFragment();
  for (const [label, value] of list) frag.appendChild(new Option(label, String(value)));
  node.replaceChildren(frag);
}
let mode = 'manual',
  tol = 5,
  rows = [],
  filtered = [],
  version = 4;
function selectRows() {
  const group = $('method').value;
  rows = data.examples.filter((r) => {
    if (mode === 'hub') {
      if (!r.h) return false;
      const internal = group === 'standard' || group === 'stdother';
      if ((r.m === 'standard') !== internal) return false;
      if (group === 'direct' && r.mapped) return false;
      if (group === 'nonblank' && /blank/i.test(r.type)) return false;
      return group === 'other' || group === 'stdother' ? !r.a[7] : r.a[7];
    }
    if (r.h || (mode === 'manual' && r.p[0][6] == null)) return false;
    return group === 'all' || group === r.m || (group === 'HILIC' && r.m.startsWith('HILIC'));
  });
}
const positive = (r) => (mode === 'manual' ? r.a[4] === 2 : r.a[3] > 0);
const good = (r, k) => (mode === 'manual' ? r.p[k][6] : ['hit', 'rejected'].includes(r.p[k][4]));
const comparable = (r) => (mode === 'manual' ? r.a[8] && r.a[3] > 0 : positive(r));
const hit = (r, k) => comparable(r) && good(r, k) && r.p[k][4] === 'hit';
const ok = (r, k) => hit(r, k) && r.p[k][5] <= tol + 1e-10;
function score(k) {
  const N = rows.length,
    pos = total(rows, positive);
  const decision = total(rows, (r) => good(r, k));
  const tp = total(rows, (r) => positive(r) && good(r, k));
  const reported = total(rows, (r) => r.p[k][0] != null);
  const fp = total(rows, (r) => !positive(r) && !good(r, k));
  const base = total(rows, comparable);
  const aligned = total(rows, (r) => hit(r, k));
  const within = total(rows, (r) => ok(r, k));
  const e = rows
    .filter((r) => hit(r, k))
    .map((r) => r.p[k][5])
    .sort((a, b) => a - b);
  const median = e.length
    ? ((e[Math.floor((e.length - 1) / 2)] + e[Math.floor(e.length / 2)]) / 2).toFixed(2) + '%'
    : '—';
  return { k, N, pos, decision, tp, fp, reported, base, aligned, within, median };
}
function card(title, x, d, a, b) {
  const delta = b && d ? (100 * x) / d - (100 * a) / b : 0;
  return (
    '<div class="metric"><div class="headtext">' +
    title +
    '</div><div class="value"><strong>' +
    pct(x, d) +
    '</strong><span class="delta ' +
    (delta < 0 ? 'down' : '') +
    '">' +
    (delta > 0 ? '+' : '') +
    delta.toFixed(2) +
    ' 个百分点</span></div><small><b>' +
    n(x) +
    ' / ' +
    n(d) +
    '</b> &nbsp; 基线 ' +
    pct(a, b) +
    '</small></div>'
  );
}
function table(head, body) {
  return (
    '<table><thead><tr>' +
    head.map((k) => '<th scope="col">' + k + '</th>').join('') +
    '</tr></thead><tbody>' +
    body
      .map(
        ([pick, cells]) =>
          '<tr class="' +
          (pick ? 'pick' : '') +
          '">' +
          cells.map((k) => '<td>' + k + '</td>').join('') +
          '</tr>',
      )
      .join('') +
    '</tbody></table>'
  );
}
function bar(k, d) {
  return '<span class="rail"><i style="width:' + (d ? (100 * k) / d : 0) + '%"></i></span>' + pct(k, d);
}
function render() {
  selectRows();
  const manual = mode === 'manual',
    hub = mode === 'hub';
  const cards = names.map((_, i) => score(i)),
    k = manual ? 4 : 3;
  const a = cards[0],
    b = cards[k];
  $('metrics').innerHTML =
    card(
      manual ? '是否应报告 · 准确率' : hub ? '参考峰定位率' : '目标判定准确率',
      b.decision,
      b.N,
      a.decision,
      a.N,
    ) +
    card('命中后面积一致 · ±' + tol + '%', b.within, b.aligned, a.within, a.aligned) +
    card('全部参考正例 · 正确量化', b.within, b.base, a.within, a.base);
  const label = manual ? '人工审核' : hub ? 'MassHunter 参考' : '正面积参考';
  const share = rows.filter((r) => hit(r, k) && hit(r, 0));
  const paired =
    '两版共同命中 ' +
    n(share.length) +
    ' 个可比较峰，面积一致率从 ' +
    pct(
      total(share, (r) => ok(r, 0)),
      share.length,
    ) +
    ' 变为 ' +
    pct(
      total(share, (r) => ok(r, k)),
      share.length,
    ) +
    '。';
  $('takeaway').textContent =
    '对照 · ' +
    names[k] +
    '。' +
    paired +
    (hub
      ? '此处仅含有面积和峰顶的正例，没有完整人工边界，按峰顶时间差不超过 0.1 分钟定位。'
      : '在 ' +
        n(b.pos) +
        ' 项' +
        label +
        '阳性中，召回率从 ' +
        pct(a.tp, a.pos) +
        ' 变为 ' +
        pct(b.tp, b.pos) +
        '。');
  const head = hub
    ? ['方案', '正确定位', '定位率', '面积达标 / 命中', '面积一致率', '正确量化率', '误差中位数']
    : ['方案', '判定准确率', '精确率', '召回率', '阴性误报', '面积达标 / 可比', '面积一致率', '正确量化率'];
  $('table').innerHTML = table(
    head,
    cards.map((r) => {
      const common = [n(r.within) + ' / ' + n(r.aligned), bar(r.within, r.aligned), pct(r.within, r.base)];
      return [
        r.k === k,
        hub
          ? [names[r.k], n(r.tp) + ' / ' + n(r.pos), pct(r.tp, r.pos), ...common, r.median]
          : [
              names[r.k],
              pct(r.decision, r.N),
              pct(r.tp, r.reported),
              pct(r.tp, r.pos),
              n(r.fp) + ' / ' + n(r.N - r.pos),
              ...common,
            ],
      ];
    }),
  );
  $('footnote').textContent =
    (manual
      ? '仅使用明确的人工判断。定量还要求两表认可且预测峰顶同时通过审核区间与定量匹配，全部参考正例限定为两表认可的正面积项。'
      : hub
        ? 'MI 表示作者的 MassHunter 记录有人工积分标记，非 MI 项只作软件对照。这里的准确定位无法判断无峰时的误报。'
        : '正面积需要峰顶落在参考积分区间内且时间差不超过 0.1 分钟。阴性拒绝正确计入判定，选错峰同时计入误检与漏检。') +
    ' 面积达标均按相对误差计算。漏检和错峰在正确量化率中计失败。';
  const f = $('filter');
  f.querySelector('option[value="fp"]').disabled = hub;
  if (hub && f.value === 'fp') f.value = 'all';
  listRows();
}
function changeMode(next) {
  mode = next;
  for (const btn of document.querySelectorAll('[data-mode]'))
    btn.setAttribute('aria-pressed', String(btn.dataset.mode === mode));
  options($('method'), mode === 'hub' ? sources : methods);
  version = mode === 'manual' ? 4 : 3;
  $('version').value = String(version);
  $('filter').value = 'all';
  render();
}
function listRows() {
  const key = $('filter').value;
  filtered = rows.filter((r) => {
    switch (key) {
      case 'gain':
        return ok(r, version) && !ok(r, 0);
      case 'loss':
        return ok(r, 0) && !ok(r, version);
      case 'error':
        return hit(r, version) && !ok(r, version);
      case 'miss':
        return positive(r) && !good(r, version);
      case 'fp':
        return !positive(r) && !good(r, version);
      case 'queue':
        return r.q;
      case 'warn':
        return r.f?.flagged;
      default:
        return true;
    }
  });
  if (key === 'warn') filtered.sort((a, b) => b.f.score - a.f.score);
  const prior = $('example').selectedOptions[0]?.text;
  options(
    $('example'),
    filtered.map((r, i) => [r.i, i]),
  );
  const saved = filtered.findIndex((r) => r.i === prior);
  $('example').selectedIndex = filtered.length ? (saved >= 0 && key !== 'warn' ? saved : 0) : -1;
  inspect();
}
function plot(r) {
  const [start, end, values] = r.s;
  const mobile = window.innerWidth < 600;
  const W = mobile ? 466 : 920,
    H = mobile ? 256 : 252;
  const x = (v) => 38 + ((W - 55) * (v - start)) / (end - start);
  const y = (v) => H - 42 - v * (H - 77);
  let content = '';
  const line = (x1, y1, x2, y2, color, dash = '', width = 1) =>
    '<line x1="' +
    x1 +
    '" y1="' +
    y1 +
    '" x2="' +
    x2 +
    '" y2="' +
    y2 +
    '" stroke="' +
    color +
    '" stroke-width="' +
    width +
    '" stroke-dasharray="' +
    dash +
    '"/>';
  const label = (x, y, t, color = '#5b7379', anchor = 'middle') =>
    '<text font-size="' +
    (mobile ? 14 : 12) +
    '" x="' +
    x +
    '" y="' +
    y +
    '" fill="' +
    color +
    '" text-anchor="' +
    anchor +
    '">' +
    t +
    '</text>';
  for (let j = 0; j <= 4; j++) {
    const h = y(j / 4);
    content += line(38, h, W - 17, h, '#d4e1e0');
    if (j % 2 === 0) content += label(30, h + 4, j * 25, '#607880', 'end');
  }
  const segments = mobile ? 4 : 8;
  for (let i = 0; i <= segments; i++) {
    const t = start + ((end - start) * i) / segments;
    content += label(
      x(t),
      H - 16,
      t.toFixed(2),
      '#5b7379',
      i === 0 ? 'start' : i === segments ? 'end' : 'middle',
    );
  }
  content += label(5, 16, '%', '#5b7379', 'start') + label(W - 12, 16, 'min', '#5b7379', 'end');
  const marks = [r.a, r.p[0], r.p[version]],
    colors = ['#9456be', '#cf7229', '#007e70'];
  const bounds = marks.map((m, j) => [j === 0 && !m[3] ? null : m[0], m[1], m[2]]);
  for (const [j, m] of bounds.entries()) {
    if (m[0] == null || m[1] == null) continue;
    const l = Math.max(38, x(m[1])),
      w = Math.min(W - 17, x(m[2])) - l;
    if (w > 0)
      content +=
        '<rect x="' +
        l +
        '" y="29" width="' +
        w +
        '" height="' +
        (H - 71) +
        '" fill="' +
        colors[j] +
        '" opacity=".075"/>';
  }
  content += line(x(r.c), 29, x(r.c), H - 42, '#536f76', '3 4', 1.5);
  let points = '';
  for (let i = 0; i < values.length; i += 2)
    points += (38 + (values[i] / 10000) * (W - 55)).toFixed(2) + ',' + y(values[i + 1] / 1000).toFixed(2) + ' ';
  content +=
    '<polyline points="' +
    points +
    '" stroke="#173741" stroke-width="1.9" stroke-linejoin="round" fill="none"/>';
  for (const [j, m] of bounds.entries()) {
    if (m[0] == null) continue;
    if (m[1] != null) content += line(x(m[1]), 8 + 7 * j, x(m[2]), 8 + 7 * j, colors[j], '', 3);
    if (m[0] >= start && m[0] <= end)
      content += line(
        x(m[0]),
        30,
        x(m[0]),
        H - 42,
        colors[j],
        j === 0 ? '5 4' : j === 1 ? '3 5' : '',
        j === 2 ? 2 : 1.5,
      );
  }
  $('chart').setAttribute('viewBox', '0 0 ' + W + ' ' + H);
  $('chart').innerHTML = content;
}
function inspect() {
  const index = $('example').selectedIndex;
  const r = filtered[index];
  $('position').textContent = n(index + 1) + ' / ' + n(filtered.length);
  $('inspect').hidden = !r;
  $('empty').hidden = !!r;
  $('prev').disabled = index <= 0;
  $('next').disabled = index >= filtered.length - 1;
  if (!r) return;
  $('after-legend').textContent = names[version];
  plot(r);
  const outcome = { hit: '命中', rejected: '拒绝正确', spurious: '误报', wrong: '选错峰', miss: '未检出' };
  const range = (p) => (p[1] == null ? '—' : val(p[1]) + ' – ' + val(p[2]));
  const details = [
    [
      false,
      [
        r.h ? 'MassHunter' : '定量参考',
        r.a[3] ? val(r.a[0]) : '—',
        r.a[3] ? range(r.a) : '—',
        val(r.a[3]),
        '—',
        r.h ? (r.a[7] ? 'MI 人工' : '未标人工') : r.a[3] ? '正面积' : '零面积',
      ],
    ],
  ];
  for (const k of [0, version]) {
    const p = r.p[k];
    const text =
      mode === 'manual'
        ? positive(r)
          ? good(r, k)
            ? '应报且命中'
            : p[0] == null
              ? '漏报'
              : '报错位置'
          : good(r, k)
            ? '正确拒绝'
            : '误报'
        : outcome[p[4]];
    details.push([
      k === version,
      [
        names[k],
        val(p[0]),
        range(p),
        val(p[3]),
        hit(r, k) ? p[5].toFixed(2) + '%' : '—',
        text + (hit(r, k) ? (ok(r, k) ? ' · 达标' : ' · 超差') : ''),
      ],
    ]);
  }
  $('detail').innerHTML = table(['来源', '峰顶 (min)', '区间 (min)', '面积', '相对误差', '结果'], details);
  const manual = r.h
    ? r.a[7]
      ? '独立研究明确标记人工积分。'
      : '此项没有人工积分标记。'
    : r.a[4] === 2
      ? '审核建议报告，审核区间 ' + val(r.a[5]) + ' – ' + val(r.a[6]) + ' min。'
      : r.a[4] === 0
        ? '审核建议不报告。'
        : r.a[4] === 1
          ? '人工未定。'
          : '缺少质量判断。';
  const warn = {
    uncertain: '选峰证据弱',
    competing: '有竞争候选',
    sensitive: '积分对区间或基线敏感',
    boundary: '触及采集边界',
    marginal: '临界未检出',
  };
  const flags = (r.w || []).map((k) => warn[k]);
  if (r.q) flags.push('规则与模型分歧');
  if (r.f?.flagged) flags.push('优先核查');
  $('review-text').textContent =
    '方法预期峰顶 ' +
    val(r.c) +
    ' min。' +
    manual +
    (r.mapped ? (r.h ? '作者指定通道索引。' : '按表头排除定性通道后重新匹配。') : '') +
    ' 优化版提示 · ' +
    (flags.join('、') || '无额外警告，仍需独立复核') +
    '。';
}
const detail = data.audits.independent.priority.all;
$('audit').textContent =
  '同题回测覆盖 ' +
  n(detail.measured) +
  ' 个已定量结果。按折外误差排序优先检查 ' +
  n(detail.priority.flagged) +
  ' 项，覆盖 ' +
  detail.priority.caught +
  ' / ' +
  detail.priority.errors +
  ' 个错峰、误报或面积超差。未检出另按规则分歧提示，不能当作已恢复。';
$('verified').textContent =
  '断网 Chromium ' +
  data.browser.chromium +
  ' 复算 ' +
  n(data.browser.records) +
  ' 条。含验证 ' +
  n(data.browser.checks.validation.verified) +
  '、独立 ' +
  n(data.browser.checks.independent.verified) +
  '、补充 ' +
  n(data.browser.checks.supplement.verified) +
  '、第二来源 ' +
  n(data.browser.checks.mrmhub.verified) +
  '。最大面积相对差 ' +
  Math.max(...Object.values(data.browser.checks).map((v) => v.maxRelativeDifference)) +
  '。';
const span = (s) =>
  (s.agreement5.omitOneMin * 100).toFixed(2) + '–' + (s.agreement5.omitOneMax * 100).toFixed(2);
const counts = Object.values(lab.eligibility).flatMap((split) => Object.entries(split));
$('extra').innerHTML =
  table(
    ['独立组', '参考目标', '可配对', '排除', '覆盖率'],
    counts.map(([name, c]) => [
      false,
      [name, n(c.allTargets), n(c.eligible), n(c.allTargets - c.eligible), pct(c.eligible, c.allTargets)],
    ]),
  ) +
  '<p>缺少唯一主通道、方法时间、完整参考，或多个目标共用一条信号时排除。独立组中有 390 项审核未定、2 项缺失，仍参加全量定量对照。</p>' +
  '<p>原工作台全峰模式共报 ' +
  n(lab.raw.reported) +
  ' 个候选。只按原有时间容差最近匹配，命中 ' +
  n(lab.raw.tp) +
  ' / ' +
  n(lab.raw.positive) +
  '。其他峰没有穷尽标注，不能据此推断通用全峰精确率。</p>' +
  '<p>在未见方法 RP 中，建议报告与人工判断相符的比例为 ' +
  pct(
    lab.methods.RP.advised.manual.tp + lab.methods.RP.advised.manual.tn,
    lab.methods.RP.advised.manual.total,
  ) +
  '，固定规则为 ' +
  pct(lab.methods.RP.screen.manual.tp + lab.methods.RP.screen.manual.tn, lab.methods.RP.screen.manual.total) +
  '。该方法需要额外验证。不同容差和群组的逐条结果见本地证据包。</p>' +
  '<p>在 5% 容差下，逐一剔除一个方法与目标的组合，主测试中优化定量与基线的命中后面积一致率之差为 ' +
  span(lab.targetSensitivity) +
  ' 个百分点。第二来源 56 项人工积分仅涉及 9 个主目标，逐目标剔除后的差距为 ' +
  span(data.studies.mrmhub.targetSensitivity) +
  ' 个百分点。这些是敏感性范围，并非置信区间。</p>';
options(
  $('version'),
  names.slice(1).map((v, i) => [v, i + 1]),
);
for (const button of document.querySelectorAll('[data-mode]'))
  button.onclick = () => changeMode(button.dataset.mode);
for (const button of document.querySelectorAll('[data-tol]'))
  button.onclick = () => {
    tol = Number(button.dataset.tol);
    for (const b of document.querySelectorAll('[data-tol]'))
      b.setAttribute('aria-pressed', String(b === button));
    render();
  };
$('method').onchange = render;
$('version').onchange = () => {
  version = Number($('version').value);
  listRows();
};
$('filter').onchange = listRows;
$('example').onchange = inspect;
$('prev').onclick = () => {
  $('example').selectedIndex--;
  inspect();
};
$('next').onclick = () => {
  $('example').selectedIndex++;
  inspect();
};
$('print').onclick = () => window.print();
window.addEventListener('resize', inspect);
changeMode('manual');
