import { useEffect, useRef, useState } from 'react';
import { ClipboardCheck, Download, FileInput } from 'lucide-react';
import { useCurveStore } from '@/store';
import { analysisInput, useAnalysisStore } from '@/store/analysisStore';
import { openFiles, saveFile } from '@/lib/platform';
import ReferenceWorker from '@/workers/reference.worker?worker';
import type { ReferenceInput, ReferenceJob, ReferenceReply, ReferenceResult } from '@/engine/referenceCheck';

const button = 'flex items-center justify-center gap-1 rounded-md border border-line-strong px-2 py-1.5 text-ink hover:bg-surface disabled:opacity-50';
const filters = [{ name: 'JSON', extensions: ['json'] }];
const percent = (value: number | null) => value == null ? '未测' : Number((100 * value).toFixed(2)) + '%';

function Summary({ report }: { report: ReferenceResult }) {
  const { automatic, current } = report;
  const s = automatic.summary;
  const [exceptions, showExceptions] = useState(true);
  const rows = automatic.rows.filter(row => !exceptions || row.annotated !== row.matched ||
    row.predicted !== row.matched || row.withinTolerance < row.compared);
  return <section aria-label="人工标注核对结果" className="space-y-1.5 rounded-md border border-line p-2 tabular-nums">
    <h4 className="text-ink font-medium">{report.source === 'dataset' ? '文件内信号与固定方法' : '工作区全程测量'}</h4>
    <p>{s.curves} 条曲线 · 突出度 {s.settings.minProminencePct}% · 峰距 {s.settings.minDistance}</p>
    <p>峰顶容差 ±{s.settings.rtTolerance} · 面积容限 {s.settings.areaTolerancePct}%</p>
    <p className="text-ink">标注 {s.annotated} · 检出 {s.predicted} · 命中 {s.matched}</p>
    <p>误检 {s.falsePositives} · 漏检 {s.falseNegatives}</p>
    <p>精确率 {percent(s.precision)} · 召回率 {percent(s.recall)} · F1 {percent(s.f1)}</p>
    {s.meanAbsoluteRtError != null && <p>峰顶时间平均绝对偏差 {Number(s.meanAbsoluteRtError.toPrecision(6))}</p>}
    <p className="border-t border-line pt-1 font-medium text-ink">自动面积一致率 {percent(s.area.agreement)}（{s.area.withinTolerance}/{s.area.compared}）</p>
    {current && <p>手动改过 {report.edits} 个峰 · 调整后 {percent(current.summary.area.agreement)}
      （{current.summary.area.withinTolerance}/{current.summary.area.compared}）</p>}
    <p>面积只比较已匹配且有参考面积的峰。未填写参考面积时不纳入分母。</p>
    <label className="flex gap-1.5 items-center text-ink">
      <input type="checkbox" checked={exceptions} onChange={e => showExceptions(e.target.checked)} /> 只看自动结果有偏差的曲线
    </label>
    <div className="max-h-48 overflow-auto">
      {rows.map(r => <div key={r.curve} className="py-1 border-t border-line">
        <p className="text-ink">曲线 {r.curve} · 误检 {r.predicted - r.matched} · 漏检 {r.annotated - r.matched}</p>
        <p>命中 {r.matched}/{r.annotated} · 面积符合 {r.withinTolerance}/{r.compared}</p>
        {current && <p>调整后面积符合 {current.rows[r.curve - 1].withinTolerance}/{r.compared}</p>}
      </div>)}
      {!rows.length && <p>在可比较的项目中未发现偏差。</p>}
    </div>
  </section>;
}

export default function ReferenceEvaluation() {
  const { result, plan, workspaceRevision, pending } = useAnalysisStore();
  const { curves, stagingOrder, visibleCurves } = useCurveStore();
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<ReferenceResult>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const worker = useRef<Worker>();
  const round = useRef(0);
  const hasData = stagingOrder.some(k => curves[k] && visibleCurves[k]);

  function stop() {
    ++round.current;
    worker.current?.terminate();
    worker.current = undefined;
  }

  useEffect(() => {
    setReport(undefined);
    setBusy(false);
    setError('');
    setNotice('');
    return stop;
  }, [result, plan, curves, stagingOrder, visibleCurves, workspaceRevision]);

  function snapshot(): ReferenceInput {
    const input = analysisInput(plan);
    const data: ReferenceInput = { plan, signals: input.curves.map(c => c.data) };
    if (result && result.rows.length === input.curves.length &&
      result.rows.every((r, i) => r.id === input.curves[i].id && !r.error && r.pointCount === input.curves[i].data.length)) {
      data.measurements = result.rows.map(row => row.peaks.map(p => ({
        apex: p.apex, area: 'area' in p ? p.area : NaN, automaticArea: 'automatic' in p ? p.automatic?.area : undefined,
      })));
    }
    return data;
  }

  async function save(text: string, name: string, done: string, ticket: number) {
    try {
      const written = await saveFile(text, name, { defaultPath: name, filters });
      if (written && ticket === round.current) setNotice(done);
    } catch { if (ticket === round.current) setError('未能保存本地文件，请重试。'); }
  }

  async function launch(task: 'blank' | 'compare') {
    if (busy) return;
    stop();
    const ticket = round.current;
    setError('');
    setNotice('');
    try {
      let job: ReferenceJob;
      if (task === 'compare') {
        const files = await openFiles({ filters });
        if (ticket !== round.current || !files.length) return;
        if (typeof files[0].content !== 'string') { setError('请使用 JSON 文本文件。'); return; }
        setReport(undefined);
        job = { task, text: files[0].content, input: snapshot() };
      } else {
        job = { task, signals: analysisInput(plan).curves.map(c => c.data) };
      }
      const instance = new ReferenceWorker();
      worker.current = instance;
      setBusy(true);
      const finish = () => { instance.terminate(); worker.current = undefined; setBusy(false); };
      instance.onmessage = ({ data }: MessageEvent<ReferenceReply>) => {
        if (ticket !== round.current) return;
        finish();
        if (data.type === 'problem') setError(data.message);
        if (data.type === 'evaluated') setReport(data.report);
        if (data.type === 'template') void save(data.text, 'autospectra-labels.json', '已生成空白模板，尚未包含人工标注。', ticket);
      };
      instance.onerror = instance.onmessageerror = () => {
        if (ticket !== round.current) return;
        finish();
        setError('本机核对中断，请检查输入规模。');
      };
      instance.postMessage(job);
    } catch {
      if (ticket === round.current) {
        stop();
        setBusy(false);
        setError('无法启动本机评测或读取文件。');
      }
    }
  }

  return <details className="rounded-md border border-line bg-surface-raised px-2.5 text-xs leading-relaxed">
    <summary className="flex items-center gap-1.5 cursor-pointer py-2 text-ink font-medium">
      <ClipboardCheck size={15} className="text-accent-ink"/> 人工标注评测
    </summary>
    <div className="pb-2 space-y-2">
      <p>在本机核对原始峰顶时间和面积。支持自带采样的标注 JSON，也可用下方模板核对当前工作区的全程积分。</p>
      <button type="button" disabled={!hasData || busy || pending} className={button + ' w-full'} onClick={() => void launch('blank')}>
        <Download size={13}/> 导出空白标注模板
      </button>
      <p>模板仅含曲线序号、点数和采样摘要。请独立填写容差和每条曲线的标签。只有人工确认无峰才填 []。</p>
      <button type="button" disabled={busy || pending} className={button + ' w-full'} onClick={() => void launch('compare')}>
        <FileInput size={13}/> 导入标注并核对
      </button>
      {busy && <button type="button" className={button} onClick={() => { stop(); setBusy(false); setNotice('已取消核对。'); }}>取消核对</button>}
      {error && <p role="alert" className="text-danger-ink">{error}</p>}
      {report && <>
        <Summary report={report}/>
        <button type="button" className={button} onClick={() => void save(JSON.stringify(report, null, 2),
          'autospectra-evaluation.json', '已保存统计结果，未包含原始数据与标签。', round.current)}>
          <Download size={13}/> 下载评测统计
        </button>
      </>}
      {notice && <p>{notice}</p>}
      <p>核对在本机完成，不上传或持久化标注。请使用未参与调参的独立标注。更改样本或结果后需重新核对。</p>
    </div>
  </details>;
}
