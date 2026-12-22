// Finished runs from a table: say which columns were set and which were measured.
import { useState } from 'react';
import { newId, responseSchema, type Change, type Project } from '../../core/model.ts';
import { fromTable } from '../../core/plan.ts';
import type { Column } from '../../app/importers.ts';
import { errText, L, t } from './i18n.ts';
import { Modal, Segmented } from './ui.tsx';

type Role = 'factor' | 'response' | 'skip';

/** Run numbers are neither; columns with few settings are probably factors; the rest was measured. */
function guess(c: Column, i: number, all: Column[]): Role {
  const v = c.values.filter((x) => x !== null);
  const u = new Set(v.map(String)).size;
  if (/^(run|std|order|no\.?|#|id|block|序号|编号|次序|试验号|标准序|运行序)/i.test(c.name.trim())) return 'skip';
  if (i === 0 && u === v.length && v.every((x, k) => typeof x === 'number' && (x === k + 1 || Number.isInteger(x)))) return 'skip';
  if (v.length < c.values.length) return 'response';
  const later = all.slice(0, i).some((d, k) => guess(d, k, []) === 'response');
  return !later && (u <= 5 || typeof v[0] === 'string') && u >= 2 ? 'factor' : 'response';
}

export function ImportDialog({ source, columns, p, onClose, onDone }: { source: string; columns: Column[]; p: Project; onClose: () => void; onDone: (c: Change) => void }) {
  const [roles, setRoles] = useState<Role[]>(() => columns.map((c, i) => guess(c, i, columns)));
  const [err, setErr] = useState('');
  const has = p.responses.some((r) => Object.values(r.values).some((v) => v !== null));
  const done = () => {
    try {
      const pickd = (r: Role) => columns.filter((_, i) => roles[i] === r).map((c) => c.name);
      if (!pickd('response').length) return setErr(L('Mark at least one column as measured.', '请至少把一列标为“测量结果”。'));
      const x = fromTable(columns, pickd('factor'), pickd('response'));
      const rs = x.responses.map((r) => {
        const m = r.name.match(/^(.*?)\s*[([（]([^)\]）]+)[)\]）]\s*$/);
        return responseSchema.parse({ id: newId(), name: (m?.[1] || r.name).slice(0, 100), unit: (m?.[2] ?? '').slice(0, 40), values: r.values });
      });
      onDone({ plan: { factors: x.factors, design: { kind: 'custom', seed: 1 }, runs: x.runs }, responses: rs, removeResponses: p.responses.map((r) => r.id) });
    } catch (e) {
      setErr(errText(e));
    }
  };
  return (
    <Modal
      title={L('Import runs', '导入试验')}
      onClose={onClose}
      width={560}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('cancel')}
          </button>
          <button type="button" className="btn primary" onClick={done}>
            {L('Import', '导入')}
          </button>
        </>
      }
    >
      <p>{L(`${source}: ${columns[0]?.values.length ?? 0} rows. Which columns did you set, and which did you measure?`, `${source}：${columns[0]?.values.length ?? 0} 行。哪些列是你设定的因素，哪些是测量结果？`)}</p>
      <div className="col-pick">
        {columns.map((c, i) => (
          <div key={i} style={{ display: 'contents' }}>
            <span title={[...new Set(c.values.filter((v) => v !== null).map(String))].slice(0, 8).join(', ')}>
              <b>{c.name}</b> <span className="muted small">{[...new Set(c.values.filter((v) => v !== null).map(String))].slice(0, 4).join(', ')}…</span>
            </span>
            <Segmented<Role>
              value={roles[i]}
              options={[
                { value: 'factor', label: L('Factor', '因素') },
                { value: 'response', label: L('Measured', '测量结果') },
                { value: 'skip', label: L('Ignore', '忽略') },
              ]}
              onChange={(r) => (setErr(''), setRoles(roles.map((x, j) => (j === i ? r : x))))}
            />
          </div>
        ))}
      </div>
      {has && <p className="muted small">{L('The runs and results now in this project will be replaced. You can undo this.', '项目里现有的试验和结果将被替换。可以撤销。')}</p>}
      {err && <p className="error">{err}</p>}
    </Modal>
  );
}
