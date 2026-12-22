// The next experiment: keep the factors that matter, write down where the others are held.
import { useMemo, useState } from 'react';
import { activeFactors, fitResponse } from '../../core/regress.ts';
import { profile } from '../../core/analysis.ts';
import { sig } from '../../core/report.ts';
import { average } from './figures.tsx';
import { asNumbers, followUp } from '../../core/plan.ts';
import { LETTERS } from '../../core/terms.ts';
import { api } from './api.ts';
import { errText, getLang, L } from './i18n.ts';
import { Check, Modal, NumberInput, Select } from './ui.tsx';
import type { Ctx } from './Workspace.tsx';

export function FollowUpDialog({ ctx, onClose }: { ctx: Ctx; onClose: () => void }) {
  const { p } = ctx;
  const active = useMemo(() => activeFactors(p), [p]);
  // How much each factor moves each response over its range, by the present models
  const moves = useMemo(() => p.factors.map((_, i) => p.responses.flatMap((r) => { try { const y = profile(fitResponse(p, r), p.factors, i, average(p.factors), 21).map((q) => q.y); const d = Math.max(...y) - Math.min(...y); return d > 1e-9 ? [`${r.name} ${sig(d, 2)}${r.unit ? ` ${r.unit}` : ''}`] : []; } catch { return []; } }).join(', ')), [p]);
  const [keep, setKeep] = useState<string[]>(active);
  const [held, setHeld] = useState<Record<string, number | string>>(() => Object.fromEntries(p.factors.map((f) => [f.id, asNumbers(f).type === 'numeric' ? Number(((f.low + f.high) / 2).toPrecision(6)) : f.levels[0]])));
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const make = async () => {
    try {
      const x = followUp(p, keep, held);
      setBusy(true);
      const { id, rev } = await api.create({ name: L(`${p.name}, next step`, `${p.name} 后续试验`), lang: getLang() });
      const fresh = await api.get(id);
      await api.change(id, { set: { constants: x.constants, power: x.power }, plan: { factors: x.factors, design: null, runs: [] }, responses: x.responses, removeResponses: fresh.project.responses.map((r) => r.id) }, rev);
      onClose();
      location.hash = `#/p/${id}`;
    } catch (e) {
      setBusy(false);
      setErr(errText(e));
    }
  };
  return (
    <Modal
      title={L('Next experiment', '后续试验')}
      onClose={onClose}
      width={680}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {L('Cancel', '取消')}
          </button>
          <button type="button" className="btn primary" disabled={busy || !keep.length} onClick={() => void make()}>
            {L('Create the experiment', '新建试验')}
          </button>
        </>
      }
    >
      <p>{active.length ? L('Ticked factors made a difference in at least one response. The others are held at one setting, which the report will mention.', '已勾选的因素至少对一个响应有显著影响。其余因素固定在一个水平，报告里会写明。') : L('No factor stands out yet. Tick those to go on with.', '目前没有明显突出的因素。请勾选要继续研究的因素。')}</p>
      <table className="factor-table">
        <tbody>
          {p.factors.map((f, i) => (
            <tr key={f.id}>
              <td>
                <Check checked={keep.includes(f.id)} onChange={(on) => setKeep(on ? [...keep, f.id] : keep.filter((x) => x !== f.id))} label={`${LETTERS[i]} ${f.name}`} />
              </td>
              <td className="muted small" title={L('Change of the predicted response over the range of this factor', '该因素在其范围内变化时，预测响应的变化幅度')}>{moves[i] ? L(`moves ${moves[i]}`, `影响 ${moves[i]}`) : L('no effect in the models', '模型中没有影响')}</td>
              <td className="muted small">{keep.includes(f.id) ? '' : L('hold at', '固定在')}</td>
              <td style={{ width: 150 }}>
                {!keep.includes(f.id) &&
                  (asNumbers(f).type === 'numeric' ? (
                    <NumberInput value={Number(held[f.id])} onChange={(v) => v !== null && setHeld({ ...held, [f.id]: v })} />
                  ) : (
                    <Select value={String(held[f.id])} options={f.levels.map((l) => ({ value: String(l), label: String(l) }))} onChange={(v) => setHeld({ ...held, [f.id]: v })} />
                  ))}
              </td>
              <td className="muted small">{keep.includes(f.id) ? '' : f.unit}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {keep.length > 4 && <p className="muted small">{L('Two to four factors are best for finding an optimum.', '寻找最佳条件时，两到四个因素最合适。')}</p>}
      {err && <p className="error">{err}</p>}
    </Modal>
  );
}
