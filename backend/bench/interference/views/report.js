'use strict';
const $ = (id) => document.getElementById(id);
const payload = JSON.parse($('payload').textContent);
const records = payload.examples;
const groups = payload.reports;
const labels = {
  hub: 'MRMhub · 旧难例',
  primary: 'Duke · 首轮',
  quality: 'TargetedMSQC · 质控',
  transfer: 'Duke · 迁移',
  korea: 'Korea U',
  isas: 'ISAS',
  fleury: 'Fleury',
  lipid: 'LipidCreator',
  food: '食品 PRM',
  assay: '多面板 MRM',
  pooled: '末轮合计',
  thirdPooled: '第三轮合计',
};
const method = {
  unchanged: '保留标准测量',
  'no-signal': '无可靠候选',
  split: '按肩峰或谷底切分',
  recover: '近窗找回',
  replace: '避开远处强峰',
  adjacent: '改选近邻峰',
  tail: '收窄过长峰尾',
  compact: '稀疏短峰',
  broad: '宽尺度找回',
  interval: '重选积分区间',
  expanded: '扩大时间搜索',
};
const status = { miss: '漏检', hit: '命中', wrong: '选错峰', spurious: '误报', rejected: '正确拒绝' };
const phaseName = { first: 'A', second: 'B', third: 'C', combined: 'D' };
const n = (v) => Number(v).toLocaleString('zh-CN');
const number = (v) =>
  v == null ? '—' : Number(v.toPrecision(6)).toLocaleString('zh-CN', { maximumSignificantDigits: 6 });
const pct = (v) => (v == null ? '—' : (v * 100).toFixed(2) + '%');
const percent = (a, b) => (b ? pct(a / b) : '—');
const pp = (v) => (v > 0 ? '+' : '') + (v * 100).toFixed(2);
const swing = (a, b) => (a == null || b == null ? '—' : pp(b - a));
function options(node, pairs) {
  const frag = document.createDocumentFragment();
  for (const [val, name] of pairs) frag.appendChild(new Option(name, String(val)));
  node.replaceChildren(frag);
}
function table(head, body) {
  return (
    '<table><thead><tr>' +
    head.map((x) => `<th scope="col">${x}</th>`).join('') +
    '</tr></thead><tbody>' +
    body
      .map(
        ([main, cells]) =>
          `<tr class="${main ? 'pick' : ''}">${cells.map((c, i) => (i ? `<td>${c}</td>` : `<th scope="row">${c}</th>`)).join('')}</tr>`,
      )
      .join('') +
    '</tbody></table>'
  );
}
function card(title, old, updated, fraction) {
  return `<div class="metric"><div class="headtext">${title}</div><div class="value"><strong>${pct(updated)}</strong><span class="delta ${updated < old ? 'down' : ''}">${swing(old, updated)} 个百分点</span></div><small><b>${fraction}</b> &nbsp; 标准 ${pct(old)}</small></div>`;
}
const compactRow = (main, title, s) => [
  main,
  [
    title,
    n(s.n),
    pct(s.accuracy),
    pct(s.precision),
    pct(s.recall),
    n(s.within5) + ' / ' + n(s.tp),
    pct(s.agreement5),
    pct(s.joint5),
  ],
];
const headers = ['方案', '记录数', '准确率', '精确率', '召回率', '达标 / 命中', '面积一致率', '正确量化率'];
function pair(title, s) {
  const a = s.original.standard,
    b = s.original[s.testedArm];
  return [
    false,
    [
      title,
      n(s.n),
      pct(a.accuracy),
      pct(b.accuracy),
      pct(a.recall),
      pct(b.recall),
      pct(a.agreement5),
      pct(b.agreement5),
    ],
  ];
}
const pairHead = ['分组', '记录', '原准确率', '新准确率', '原召回', '新召回', '原面积一致', '新面积一致'];
let screen = 'last',
  visible = [];
function render() {
  const diagnosis = screen === 'root',
    epochs = screen === 'epochs';
  for (const b of document.querySelectorAll('[data-screen]'))
    b.setAttribute('aria-pressed', String(screen === b.dataset.screen));
  $('dataset-choice').hidden = screen !== 'last';
  const key = diagnosis ? 'hub' : epochs ? 'primary' : $('study').value;
  const s = groups[key],
    a = s.original.standard,
    b = s.original[s.testedArm];
  $('status-line').textContent = diagnosis
    ? '开发回测 · 已知参考用于误差分析，以下自动结果未读取人工边界'
    : epochs
      ? '首轮 A · 未经新资料调优时的结果 · 表中保留四轮各自的首次成绩'
      : `末轮 D · ${labels[key]} · ${n(s.n)} 个样本目标 · ${n(s.samples)} 次进样有可评分记录`;
  $('metrics').innerHTML = [
    b.accuracy == null
      ? card('报告精确率', a.precision, b.precision, n(b.tp) + ' / ' + n(b.reported))
      : card('峰判定准确率', a.accuracy, b.accuracy, n(b.tp + b.tn) + ' / ' + n(b.n)),
    card('参考阳性召回率', a.recall, b.recall, n(b.tp) + ' / ' + n(b.positive)),
    card('命中后面积一致 · ±5%', a.agreement5, b.agreement5, n(b.within5) + ' / ' + n(b.tp)),
  ].join('');
  const p = s.paired;
  $('takeaway').textContent = diagnosis
    ? '旧方案有 6 个漏检、5 个错峰。45 个命中峰里 29 个面积超差，其中 27 个偏大，26 个右边界向外多延伸超过 3 秒。下表把边界与基线的影响分开检查。'
    : epochs
      ? 'A 在新主组没有触发。B 在第二轮只多量化正确 1 项。此后继续改进，先前的组仅作为同题回测。无可靠阴性时不计算分类准确率。'
      : `全部阳性中正确量化率 ${pct(a.joint5)} → ${pct(b.joint5)}。新增达标 ${p.quantifiedGained} 项，原达标后退步 ${p.quantifiedLost} 项。` +
        (b.negative
          ? `在 ${n(b.negative)} 个手工置空项中，误报 ${a.spurious} → ${b.spurious}，仍需核查。`
          : '这组只有人工阳性，不能估计分类准确率和误报率。');
  $('subtitle').textContent = diagnosis
    ? '01 / MRMHUB · 事后诊断'
    : epochs
      ? '01 / 首次揭盲 · 按时间顺序'
      : '01 / 独立样本 · 直接对照';
  $('table-title').textContent = diagnosis
    ? '原本找对的 45 个峰，改变哪一步有效？'
    : epochs
      ? '保留每一轮的初始表现'
      : '标准与干扰处理';
  $('record-label').textContent = diagnosis
    ? '16 → 39 个共同命中峰达标'
    : epochs
      ? 'A → B → C → D'
      : `共同命中 ${n(p.common)} 项`;
  $('ranges').replaceChildren();
  if (diagnosis) {
    const q = payload.diagnosis.all.matched;
    $('results').innerHTML = table(
      ['试算条件', '达标数', '一致率', '绝对相对误差中位数', '偏高', '偏低'],
      [
        ['automatic', '原区间和原基线'],
        ['boundsOnly', '只替换图中边界'],
        ['backgroundOnly', '只替换图中基线'],
        ['diagramRawChord', '图中边界 + 端点连线'],
        ['diagram', '同时使用图中边界和基线'],
      ].map(([k, title]) => {
        const e = q[k];
        return [
          k === 'boundsOnly',
          [
            title,
            e.within5 + ' / ' + e.n,
            percent(e.within5, e.n),
            e.medianAPE.toFixed(2) + '%',
            e.over,
            e.under,
          ],
        ];
      }),
    );
    $('result-note').textContent =
      '这是用作者积分图作的事后试算，不能计入自动成绩。替换边界时将原基线两端向外水平延伸。图中读数按刻度换算并吸附到原始时间网格。全 56 项中，55 项能按图中区间和基线还原至 5% 内。';
  } else if (epochs) {
    const order = ['primary', 'transfer', 'korea', 'isas', 'fleury', 'lipid', 'food', 'assay'];
    $('results').innerHTML = table(
      pairHead,
      order.map((k) => pair(phaseName[groups[k].testedArm] + ' · ' + labels[k], groups[k])),
    );
    $('result-note').textContent =
      '第一轮有 2 个明确阴性，末轮只有 LipidCreator 有明确阴性。表中面积一致率的分母是各自命中的峰。没有把质控标签、非靶向分类和不同轮次汇成一个平均数。';
  } else {
    $('results').innerHTML = table(headers, [compactRow(false, '标准版', a), compactRow(true, '干扰处理', b)]);
    $('result-note').textContent =
      `两版共同命中的 ${n(p.common)} 项中，面积达标从 ${n(p.before5)} 变为 ${n(p.after5)}。误差中位数 ${a.medianAPE.toFixed(2)}% → ${b.medianAPE.toFixed(2)}%。` +
      (key === 'pooled' ? ' 合计中有 3,582 项来自 LipidCreator，不能将各条记录看成相互独立的样本。' : '');
    if (key === 'pooled')
      $('ranges').innerHTML = table(
        pairHead,
        ['lipid', 'food', 'assay'].map((k) => pair(labels[k], groups[k])),
      );
    const limits = s.range.agreement5;
    $('ranges').innerHTML +=
      `<p class="fine">按文档内整次进样配对重抽样 2,000 次，面积一致率变化的中间 95% 范围为 ${pp(limits.low)} 至 ${pp(limits.high)} 个百分点。只反映本组样本波动。</p>`;
  }
  $('cohort').value = key === 'pooled' ? 'lipid' : key;
  $('phase').value = diagnosis ? 'release' : 'test';
  $('category').value = 'all';
  list();
}

function projection(r) {
  return $('phase').value === 'release' ? r.release : r.test;
}
function action(r) {
  return $('phase').value === 'release' ? r.changeNow : r.change;
}
function passed(q) {
  return q[6] === 'hit' && Math.abs(q[7]) <= 5 + 1e-10;
}
function list(focus = null) {
  const cat = $('category').value,
    cohort = $('cohort').value;
  const old = $('row').selectedOptions[0]?.text;
  if (cohort === 'hub') $('phase').value = 'release';
  $('phase').disabled = cohort === 'hub';
  visible = records.filter((r) => {
    if (r.group !== cohort) return false;
    const q = projection(r);
    switch (cat) {
      case 'won':
        return !passed(r.standard) && passed(q);
      case 'lost':
        return passed(r.standard) && !passed(q);
      case 'shift':
        return q[0] != null && r.standard[0] !== q[0];
      case 'area':
        return q[6] === 'hit' && !passed(q);
      case 'wrong':
        return ['miss', 'wrong'].includes(q[6]);
      case 'false':
        return q[6] === 'spurious';
      case 'high':
        return q[7] > 5 + 1e-10;
      case 'low':
        return q[7] < -5 - 1e-10;
      case 'changed':
        return !['unchanged', 'no-signal'].includes(action(r));
      default:
        return true;
    }
  });
  options(
    $('row'),
    visible.map((r, i) => [i, r.id]),
  );
  const index = visible.findIndex((r) => r.id === (focus || old));
  $('row').selectedIndex = visible.length ? Math.max(index, 0) : -1;
  inspect();
}
const fmtRt = (v) => (v == null ? '—' : String(+v.toFixed(5)));
function decode(r) {
  const [l, h, min, span, str] = r.signal;
  const raw = atob(str),
    arr = [];
  const unit = (i) => (raw.charCodeAt(i) + 256 * raw.charCodeAt(i + 1)) / 65535;
  for (let i = 0; i < raw.length; i += 4) arr.push([l + (h - l) * unit(i), min + span * unit(i + 2)]);
  return arr;
}
function plot(r, ref, rows) {
  const compact = window.innerWidth < 680,
    width = compact ? 480 : 960,
    height = compact ? 310 : 285;
  const series = decode(r),
    t0 = r.signal[0],
    t1 = r.signal[1];
  const left = 42,
    right = width - 21,
    top = 53,
    bottom = height - 37;
  let lo = t0,
    hi = t1;
  if ($('local').checked) {
    const values = rows.flatMap((q) => q.slice(0, 3)).filter((t) => t != null);
    if (values.length) {
      const pad = Math.max(0.04, (Math.max(...values) - Math.min(...values)) * 0.12);
      lo = Math.max(t0, Math.min(...values) - pad);
      hi = Math.min(t1, Math.max(...values) + pad);
    }
  }
  const inside = series.filter(([t]) => t >= lo && t <= hi);
  const yValues = inside.map((p) => p[1]);
  const min = Math.min(...yValues, ...rows.flatMap((q) => q.slice(4, 6)).filter((q) => q != null), r.signal[2]);
  const span = Math.max(1e-12, Math.max(...yValues) - min);
  const fx = (t) => left + ((right - left) * (t - lo)) / (hi - lo);
  const fy = (y) => bottom - (bottom - top) * Math.max(0, Math.min(1, (y - min) / span));
  const seg = (x1, y1, x2, y2, stroke, dash = '', sw = 1) =>
    `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="${sw}" stroke-dasharray="${dash}"/>`;
  const tag = (x, y, v, anchor = 'middle') =>
    `<text x="${x}" y="${y}" font-size="${compact ? 14 : 12}" fill="#405f66" text-anchor="${anchor}">${v}</text>`;
  let svg = tag(9, 22, '%', 'start') + tag(width - 6, 22, 'min', 'end');
  for (let i = 0; i <= 4; i++) {
    const y = bottom - (i * (bottom - top)) / 4;
    svg += seg(left, y, right, y, '#d6e1df') + tag(left - 7, y + 4, i * 25, 'end');
  }
  const ticks = compact ? 4 : 8;
  for (let i = 0; i <= ticks; i++) {
    const t = lo + ((hi - lo) * i) / ticks;
    svg += tag(
      fx(t),
      height - 13,
      t.toFixed(hi - lo < 1 ? 3 : 2),
      i === 0 ? 'start' : i === ticks ? 'end' : 'middle',
    );
  }
  const colors = ['#9251b9', '#c36d1c', '#007b70'];
  const dash = ['4 3', '6 4', ''];
  svg +=
    '<defs><clipPath id="signalWindow"><rect x="' +
    left +
    '" y="1" width="' +
    (right - left) +
    '" height="' +
    bottom +
    '"/></clipPath></defs><g clip-path="url(#signalWindow)">';
  for (const [i, q] of rows.entries()) {
    if (q[1] == null) continue;
    const a = fx(q[1]),
      b = fx(q[2]),
      y = 11 + 12 * i;
    svg +=
      `<rect x="${a}" y="${top - 6}" width="${b - a}" height="${bottom - top + 6}" opacity=".07" fill="${colors[i]}"/>` +
      seg(a, y, b, y, colors[i], '', 4);
  }
  svg += seg(fx(r.center), top - 6, fx(r.center), bottom, '#47626c', '3 4');
  const path = series.map(([t, y]) => fx(t).toFixed(2) + ',' + fy(y).toFixed(2)).join(' ');
  svg += `<polyline points="${path}" stroke="#14303b" stroke-width="1.75" stroke-linejoin="round" fill="none"/>`;
  for (const [i, q] of rows.entries()) {
    if (q[0] == null) continue;
    const x = fx(q[0]);
    svg += seg(x, 11 + 12 * i, x, bottom, colors[i], dash[i], 1.45);
    if (q[4] != null) svg += seg(fx(q[1]), fy(q[4]), fx(q[2]), fy(q[5]), colors[i], dash[i], 2.4);
    for (const t of q.slice(1, 3))
      if (t != null) svg += seg(fx(t), bottom - 10, fx(t), bottom + 2, colors[i], '', 2);
  }
  $('graph').setAttribute('viewBox', `0 0 ${width} ${height}`);
  $('graph').innerHTML = svg + '</g>';
}
function inspect() {
  const i = $('row').selectedIndex,
    r = visible[i];
  $('position').textContent = n(i + 1) + ' / ' + n(visible.length);
  $('prev').disabled = i <= 0;
  $('next').disabled = i >= visible.length - 1;
  $('empty').hidden = !!r;
  $('detail').hidden = !r;
  if (!r) return;
  const t = r.label,
    diagram = r.plot?.graph;
  const ref = [
    t.rt,
    diagram?.start ?? t.lo,
    diagram?.end ?? t.hi,
    t.area,
    diagram?.leftY ?? null,
    diagram?.rightY ?? null,
  ];
  const a = r.standard,
    b = projection(r);
  plot(r, ref, [ref, a, b]);
  const name = $('phase').value === 'release' ? 'D · 回测' : phaseName[groups[r.group].testedArm] + ' · 首测';
  const boundary = (q, k) => (q[k] == null ? '—' : fmtRt(q[k]));
  const detail = (q, title, flag) => [
    flag,
    [
      title,
      fmtRt(q[0]),
      boundary(q, 1),
      boundary(q, 2),
      number(q[3]),
      q[7] == null ? '—' : (q[7] > 0 ? '+' : '') + q[7].toFixed(2) + '%',
      status[q[6]] + (q[7] == null ? '' : passed(q) ? ' · 达标' : ' · 超差'),
    ],
  ];
  const type =
    t.origin === 'masshunter' ? 'MI 参考与读图' : t.origin === 'quality' ? '质控与软件参考' : '手工改选参考';
  $('table-case').innerHTML = table(
    ['来源', '峰顶', '左界', '右界', '面积', '有向误差', '判定'],
    [
      [
        false,
        [
          type,
          fmtRt(ref[0]),
          boundary(ref, 1),
          boundary(ref, 2),
          number(t.area),
          '—',
          t.positive ? '阳性' : t.origin === 'quality' ? '应暂缓' : '手工置空',
        ],
      ],
      detail(a, '标准版', false),
      detail(b, name, true),
    ],
  );
  $('case-note').textContent =
    `${labels[r.group]} · ${method[action(r)]}。名义时间 ${fmtRt(r.center)} 分钟。` +
    (diagram
      ? `原报告第 ${diagram.page} 页第 ${diagram.cell} 图，左右界与背景由坐标刻度估读。按图复算误差 ${r.plot.tests.diagram.toFixed(2)}%。`
      : '') +
    (r.group === 'quality' ? '本组不提供手工面积，不能用于声明人工积分达标。' : '');
}

options(
  $('cohort'),
  Object.keys(labels)
    .filter((s) => !['pooled', 'thirdPooled'].includes(s))
    .map((k) => [k, labels[k]]),
);
$('study').onchange = render;
for (const b of document.querySelectorAll('[data-screen]'))
  b.onclick = () => {
    screen = b.dataset.screen;
    render();
  };
for (const id of ['cohort', 'phase', 'category']) $(id).onchange = () => list();
$('row').onchange = inspect;
$('prev').onclick = () => {
  $('row').selectedIndex--;
  inspect();
};
$('next').onclick = () => {
  $('row').selectedIndex++;
  inspect();
};
$('local').onchange = inspect;
window.addEventListener('resize', inspect);
for (const b of document.querySelectorAll('[data-case]'))
  b.onclick = () => {
    const [sample, target] = b.dataset.case.split(',');
    $('cohort').value = 'hub';
    $('phase').value = 'release';
    $('category').value = 'all';
    list('hub-' + sample.padStart(3, '0') + '-' + target.padStart(3, '0') + '-01');
  };
if (payload.classification) {
  const c = payload.classification;
  const labels2 = [
    ['原 Excel 规则', c.originalConvention],
    ['推断 CSV 规则', c.inferred],
    ['另排除 8 个编号', c.inferredVerifiedIdsOnly],
    ['自动清洗后', c.inferredProcessed],
  ];
  $('coding').innerHTML =
    `<p>原始 Excel 约定为空白有峰、1 无峰、0 未定。直接照此解释发布的 CSV 与信号及自动清洗记录存在矛盾。59,738 条全零信号中有 59,724 条记为 0，清洗后有 7,972 条从 1 改为 0。另列 1 有峰、0 无峰、空白未定的推断口径，仅用于核查。两行使用同一批固定预测，不能据此断定原作者编码，更不能作为人工面积。</p>` +
    `<div class="scroller">${table(
      ['标注口径', '可评分', '原准确率', '新准确率', '原召回率', '新召回率'],
      labels2.map(([title, o]) => [
        false,
        [
          title,
          n(o.scores.standard.n),
          pct(o.scores.standard.accuracy),
          pct(o.scores.combined.accuracy),
          pct(o.scores.standard.recall),
          pct(o.scores.combined.recall),
        ],
      ]),
    )}</div>`;
} else $('coding').textContent = '本次未附加非靶向分类资料。';
const armName = {
  standard: '标准版',
  first: 'A · 肩峰和局部改选',
  second: 'B · 漂移和区间',
  third: 'C · 近邻和拖尾',
  combined: 'D · 加入宽峰',
};
$('sensitive').innerHTML = table(
  ['方案', '命中数', '正确拒绝', '5% 一致', '10% 一致', '20% 一致', '正例正确量化'],
  Object.entries(armName).map(([k, title]) => {
    const q = groups.pooled.releaseReplay[k];
    return [
      k === 'combined',
      [title, n(q.tp), n(q.tn), pct(q.agreement5), pct(q.agreement10), pct(q.agreement20), pct(q.joint5)],
    ];
  }),
);
$('parity').textContent = payload.browser
  ? `离线生产版 Worker 已逐条复算 ${n(payload.browser.cases)} 条测量，含开发和回归数据。建议积分与命令行最大相对差 ${number(payload.browser.maxDifference)}。`
  : '';
render();
