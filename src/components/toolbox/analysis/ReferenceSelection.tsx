import { useState } from 'react';
import type { ControlAssignment } from '@/engine/targetNoise';

const picker = 'w-full min-w-0 rounded-md border border-line-strong bg-surface-raised px-2 py-1.5 text-ink';
type Props = {
  names: string[];
  assignments: ControlAssignment[];
  update: (next: ControlAssignment[]) => void;
};

export default function ReferenceSelection({ names, assignments, update }: Props) {
  const [forCurve, target] = useState(0);
  const [reference, setReference] = useState(0);
  const [role, setRole] = useState<ControlAssignment['role']>();
  const used = assignments.map((a) => a.curve);
  const queries = assignments.map((a) => a.target);
  const available = names.map((name, i) => ({ name, i: i + 1 })).filter((c) => !used.includes(c.i));
  const valid =
    !!role &&
    available.some((c) => c.i === forCurve) &&
    available.some((c) => c.i === reference) &&
    reference !== forCurve &&
    !queries.includes(reference);
  return (
    <details className="min-w-0 rounded-md border border-line p-2">
      <summary className="cursor-pointer font-medium text-ink">历史对照（{assignments.length}）</summary>
      <div className="mt-2 space-y-2">
        <p>只选相同方法、同一通道、不同进样的已复核曲线。请确认时间单位和响应尺度相同。对照不计入本次测量。</p>
        {assignments.map((a, i) => (
          <div key={a.curve} className="flex items-center justify-between gap-1">
            <span>
              {a.curve} 号作为 {a.target} 号的{a.role === 'removed' ? '置空' : '保留'}对照
            </span>
            <button
              type="button"
              className="text-accent-ink hover:underline"
              aria-label={'移除 ' + a.curve + ' 号对照'}
              onClick={() => update(assignments.filter((_, k) => i !== k))}
            >
              移除
            </button>
          </div>
        ))}
        {available.length >= 2 && (
          <>
            <label className="block">
              待测曲线
              <select
                className={picker}
                value={forCurve}
                onChange={(e) => {
                  target(Number(e.target.value));
                  setReference(0);
                }}
              >
                <option value={0}>请选择待测曲线</option>
                {available.map(({ name, i }) => (
                  <option value={i} key={i}>
                    {i} · {name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              历史参考曲线
              <select
                className={picker}
                disabled={!forCurve}
                value={reference}
                onChange={(e) => setReference(Number(e.target.value))}
              >
                <option value={0}>选择独立进样</option>
                {available
                  .filter((c) => c.i !== forCurve && !queries.includes(c.i))
                  .map(({ name, i }) => (
                    <option value={i} key={i}>
                      {i} · {name}
                    </option>
                  ))}
              </select>
            </label>
            <label className="block">
              该参考的人工结论
              <select
                className={picker}
                value={role ?? ''}
                onChange={(e) =>
                  setRole(
                    e.target.value === 'retained'
                      ? 'retained'
                      : e.target.value === 'removed'
                        ? 'removed'
                        : undefined,
                  )
                }
              >
                <option value="">请选择</option>
                <option value="retained">手工保留</option>
                <option value="removed">手工置空</option>
              </select>
            </label>
            <button
              type="button"
              disabled={!valid}
              className="w-full rounded-md border border-line-strong py-1.5 text-ink disabled:opacity-50"
              onClick={() => {
                if (!valid || !role) return;
                update([...assignments, { curve: reference, target: forCurve, role }]);
                setReference(0);
                setRole(undefined);
              }}
            >
              确认添加对照
            </button>
          </>
        )}
        <p>需至少各一条保留和置空参考，或两条独立置空参考。置空代表审核时未保留峰，不等同于已知空白。</p>
      </div>
    </details>
  );
}
