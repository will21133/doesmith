// Step 2: the run sheet, filled in like a spreadsheet.
import { useMemo, useRef, useState } from 'react';
import { FileUp, Plus, Printer, ArrowRight } from 'lucide-react';
import { newResponse, type Project, type Response, type Run } from '../../core/model.ts';
import { designName, setting } from '../../core/report.ts';
import { confounding } from '../../core/regress.ts';
import { LETTERS } from '../../core/terms.ts';
import { ccdAlpha } from '../../core/design.ts';
import { addRuns, foldHelps } from '../../core/plan.ts';
import { errText, getLang, L } from './i18n.ts';
import { Confirm, Menu, Modal, Select, TextInput, toast } from './ui.tsx';
import type { Ctx } from './Workspace.tsx';

/** Reads 3.5, 3,5 and −3.5; blank is null; anything else undefined. */
export function readNumber(s: string): number | null | undefined {
  const v = s.trim().replace('−', '-').replace(/^(-?\d+),(\d+)$/, '$1.$2');
  if (v === '' || v === '-' || /^(na|n\/a)$/i.test(v)) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

export function RunsPage({ ctx }: { ctx: Ctx }) {
  const { p, apply, dialog, go } = ctx;
  const [sort, setSort] = useState<'order' | 'std'>('order');
  const ref = useRef<HTMLTableElement>(null);
  const fold = useMemo(() => foldHelps(p), [p]);
  if (!p.runs.length)
    return (
      <div className="empty-view">
        <h2>{L('No runs yet', '还没有试验')}</h2>
        <p className="muted">{L('Choose a design first, or import a table with finished runs.', '请先选择设计，或导入已完成试验的表格。')}</p>
        <button type="button" className="btn primary" onClick={() => go('design')}>
          {L('Choose a design', '选择设计')}
        </button>
      </div>
    );
  const runs = [...p.runs].sort((a, b) => a[sort] - b[sort]);
  const blocks = new Set(p.runs.map((r) => r.block)).size > 1;
  const editResp = (r: Response, patch: Partial<Response>) => apply({ responses: [{ ...r, ...patch }] }, L('Response', '响应'));
  const focus = (row: number, col: number) => (ref.current?.querySelector(`[data-cell="${row},${col}"]`) as HTMLInputElement | null)?.focus();

  const paste = (e: React.ClipboardEvent, row: number, col: number) => {
    const text = e.clipboardData.getData('text');
    const grid = text.replace(/\r/g, '').replace(/\n$/, '').split('\n').map((l) => l.split('\t'));
    if (grid.length < 2 && grid[0].length < 2) return;
    e.preventDefault();
    const cells: { response: string; run: string; value: number | null }[] = [];
    let bad = 0;
    grid.forEach((line, i) =>
      line.forEach((s, j) => {
        const run = runs[row + i];
        const resp = p.responses[col + j];
        if (!run || !resp) return;
        const v = readNumber(s);
        if (v === undefined) bad++;
        else cells.push({ response: resp.id, run: run.id, value: v });
      }),
    );
    if (cells.length) apply({ cells }, L('Paste results', '粘贴结果'));
    toast(bad ? L(`${cells.length} values pasted, ${bad} were not numbers`, `已粘贴 ${cells.length} 个值，${bad} 个不是数字`) : L(`${cells.length} values pasted`, `已粘贴 ${cells.length} 个值`), bad ? 'error' : 'info');
  };
  const more = (what: 'center' | 'axial' | 'foldover', factor?: string, alpha?: number) => {
    try {
      const extra = addRuns(p, what, { factor, alpha });
      apply({ plan: { factors: p.factors, design: p.design, runs: [...p.runs, ...extra] } }, L('Add runs', '追加试验'));
      toast(L(`${extra.length} runs added as a new block`, `已追加 ${extra.length} 次试验，作为新的区组`));
    } catch (e) {
      toast(errText(e), 'error');
    }
  };
  /** As many decimals as the most exact value of the column: 56 beside 55.8 is shown as 56.0 */
  const decimals = p.responses.map((r) => Math.min(6, Math.max(0, ...Object.values(r.values).map((v) => (typeof v === 'number' ? (String(v).split('.')[1]?.length ?? 0) : 0)))));
  const missing = p.responses.map((r) => p.runs.filter((q) => !q.excluded && typeof r.values[q.id] !== 'number').length);

  return (
    <div className="page wide">
      <div className="page-head">
        <h2>{designName(p, getLang())}</h2>
        <span className="muted">{L(`${p.runs.length} runs`, `${p.runs.length} 次试验`)}</span>
        <span className="spacer" />
        <button type="button" className="btn small" onClick={() => ctx.exportFile('runsheet-docx')}>
          <Printer size={13} /> {L('Run sheet (Word)', '试验记录表（Word）')}
        </button>
        <button type="button" className="btn small" title={L('Reads the results from the Excel or CSV run sheet you filled in', '从填好的 Excel 或 CSV 记录表读取结果')} onClick={ctx.importFile}>
          <FileUp size={13} /> {L('Open a filled run sheet', '打开填好的记录表')}
        </button>
        <Menu
          align="right"
          trigger={(open) => (
            <button type="button" className="btn small" onClick={open}>
              <Plus size={13} /> {L('Add runs', '追加试验')}
            </button>
          )}
          items={[
            { label: L('3 centre points: measure error, reveal curvature', '3 个中心点：估计误差、检查弯曲'), run: () => more('center') },
            { label: L('Axial runs within the range (face-centred)', '轴点，不超出范围（面心）'), run: () => more('axial') },
            ...(p.factors.length > 1 && p.factors.every((f) => f.type === 'numeric') ? [{ label: L(`Axial runs beyond the range (rotatable, ±${ccdAlpha(p.factors.length, 'rotatable').toFixed(2)})`, `轴点，超出范围（可旋转，±${ccdAlpha(p.factors.length, 'rotatable').toFixed(2)}）`), run: () => more('axial', undefined, Math.min(3, ccdAlpha(p.factors.length, 'rotatable'))) }] : []),
            ...(fold === 'all' ? [{ label: L('Fold-over: separate main effects from interactions', '折叠：把主效应与交互作用分开'), run: () => more('foldover') }] : []),
            ...(fold ? [{ label: L('Fold-over on one factor: separate its interactions from the others…', '对一个因素折叠：把它的交互与其他交互分开……'), run: () => dialog(<FoldDialog p={p} onClose={() => dialog(null)} onDone={(f) => (dialog(null), more('foldover', f))} />) }] : []),
          ]}
        />
        <button type="button" className="btn small" onClick={() => apply({ responses: [newResponse(p.responses.length, getLang() === 'zh')] }, L('Add response', '添加响应'))}>
          <Plus size={13} /> {L('Add a response', '添加响应')}
        </button>
      </div>
      <p className="muted small">
        {L('Do the runs in this order: the random order keeps slow changes (warming up, new batches, practice) from looking like an effect. Type or paste the results; a column copied from Excel fills downwards.', '请按这个次序做试验：随机次序可以避免缓慢变化（设备升温、换批次、熟练程度）被误认为效应。结果可以输入或粘贴；从 Excel 复制的一列会自动向下填充。')}
      </p>
      <div className="runs-wrap">
        <table className="runs" ref={ref}>
          <thead>
            <tr>
              <th>
                <button type="button" className="link-plain" title={L('Switch between run order and standard order', '切换试验次序和标准序')} onClick={() => setSort(sort === 'order' ? 'std' : 'order')}>
                  {sort === 'order' ? L('Run', '次序') : L('Std', '标准序')} ⇅
                </button>
              </th>
              {blocks && <th>{L('Block', '区组')}</th>}
              {p.factors.map((f) => (
                <th key={f.id}>
                  {f.name}
                  <span className="unit">{f.unit || '\u00a0'}</span>
                </th>
              ))}
              {p.responses.map((r) => (
                <th key={r.id} className="resp">
                  <TextInput value={r.name} onChange={(v) => v.trim() && (p.responses.some((x) => x.id !== r.id && x.name === v.trim()) ? toast(L('Another response has this name.', '已有同名响应。'), 'error') : editResp(r, { name: v.trim().slice(0, 100) }))} />
                  <span className="unit" style={{ display: 'flex', gap: 4, justifyContent: 'flex-end', alignItems: 'center' }}>
                    <TextInput className="unit-in" value={r.unit} placeholder={L('unit', '单位')} onChange={(v) => editResp(r, { unit: v.trim().slice(0, 40) })} />
                    <Menu
                      align="right"
                      trigger={(open) => (
                        <button type="button" className="icon-btn" aria-label={L('More', '更多')} onClick={open}>
                          ⋯
                        </button>
                      )}
                      items={[
                        { label: L('Clear all values', '清空数值'), run: () => apply({ cells: p.runs.map((q) => ({ response: r.id, run: q.id, value: null })) }, L('Clear values', '清空数值')) },
                        { label: L('Delete response', '删除响应'), danger: true, run: () => (p.responses.length < 2 ? toast(L('A project needs at least one response.', '项目至少需要一个响应。'), 'error') : dialog(<Confirm title={L(`Delete “${r.name}”?`, `删除“${r.name}”？`)} danger onClose={() => dialog(null)} onConfirm={() => apply({ removeResponses: [r.id] }, L('Delete response', '删除响应'))} />)) },
                      ]}
                    />
                  </span>
                </th>
              ))}
              <th style={{ textAlign: 'left' }}>{L('Note', '备注')}</th>
              <th>{L('Leave out', '剔除')}</th>
            </tr>
          </thead>
          <tbody>
            {runs.map((r, i) => (
              <tr key={r.id} className={`${r.excluded ? 'excluded ' : ''}${r.type === 'center' ? 'center' : ''}`}>
                <td className="run-n">{r[sort]}</td>
                {blocks && <td>{r.block + 1}</td>}
                {p.factors.map((f) => (
                  <td key={f.id} className="x">
                    {setting(r.x[f.id])}
                  </td>
                ))}
                {p.responses.map((q, j) => (
                  <td key={q.id} className="cell">
                    <Cell
                      value={q.values[r.id] ?? null}
                      digits={decimals[j]}
                      at={`${i},${j}`}
                      label={`${q.name}, ${L('run', '第')} ${r.order}`}
                      onPaste={(e) => paste(e, i, j)}
                      onChange={(v) => apply({ cells: [{ response: q.id, run: r.id, value: v }] }, L('Result', '结果'))}
                      onMove={(dr, dc) => focus(i + dr, j + dc)}
                    />
                  </td>
                ))}
                <td style={{ textAlign: 'left' }}>
                  <Note run={r} onChange={(note) => apply({ runs: [{ id: r.id, note }] }, L('Note', '备注'))} />
                </td>
                <td>
                  <input type="checkbox" checked={!!r.excluded} title={L('Leave this run out of the analysis, for example after an accident. Write the reason in the note.', '分析时不使用这次试验，例如操作失误。请在备注里写明原因。')} aria-label={L(`Leave out run ${r.order}`, `剔除第 ${r.order} 次`)} onChange={(e) => apply({ runs: [{ id: r.id, excluded: e.target.checked }] }, L('Leave out', '剔除'))} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="under">
        <span className="muted small">{missing.some(Boolean) ? p.responses.map((r, i) => (missing[i] ? L(`${r.name}: ${missing[i]} missing`, `${r.name}：还缺 ${missing[i]} 个`) : '')).filter(Boolean).join(' · ') : L('All results are in.', '结果已全部填写。')}</span>
        <span className="spacer" />
        <button type="button" className="btn primary" disabled={missing.every((k) => k >= p.runs.length - 1)} onClick={() => go('analyse')}>
          {L('Analyse', '分析')} <ArrowRight size={14} />
        </button>
      </div>
    </div>
  );
}

/** Which factor to fold over: the one whose interactions are in doubt. */
function FoldDialog({ p, onClose, onDone }: { p: Project; onClose: () => void; onDone: (factor: string) => void }) {
  const [id, setId] = useState(p.factors[0].id);
  const l = LETTERS[p.factors.findIndex((f) => f.id === id)];
  const chains = [...confounding(p)].filter(([k, w]) => k.length === 2 && k.includes(l) && w.length).map(([k, w]) => `${k} (= ${w.join(' = ')})`);
  return (
    <Modal
      title={L('Fold-over on one factor', '对一个因素折叠')}
      onClose={onClose}
      width={480}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {L('Cancel', '取消')}
          </button>
          <button type="button" className="btn primary" onClick={() => onDone(id)}>
            {L('Add the runs', '追加试验')}
          </button>
        </>
      }
    >
      <p>{L('The first runs are repeated with this factor reversed. Its interactions can then be told apart from all others. Choose a factor of the interaction you want to be sure about.', '把最初的试验重做一遍，只把这个因素反过来，它的交互作用就能与其他交互分开。请选择你想弄清楚的那个交互中的因素。')}</p>
      <Select value={id} options={p.factors.map((f, i) => ({ value: f.id, label: `${LETTERS[i]} ${f.name}` }))} onChange={setId} />
      {chains.length > 0 && <p className="muted small">{L('Becomes clear: ', '将能分开：')}{chains.join('; ')}</p>}
    </Modal>
  );
}

function Cell({ value, digits, at, label, onChange, onPaste, onMove }: { value: number | null; digits: number; at: string; label: string; onChange: (v: number | null) => void; onPaste: (e: React.ClipboardEvent) => void; onMove: (dr: number, dc: number) => void }) {
  const [v, setV] = useState<string | null>(null);
  const shown = v ?? (value === null ? '' : /e/.test(String(value)) ? String(value) : value.toFixed(digits));
  const bad = v !== null && readNumber(v) === undefined;
  const commit = () => {
    if (v === null) return;
    const n = readNumber(v);
    if (n === undefined) {
      toast(L(`“${v}” is not a number.`, `“${v}”不是数字。`), 'error');
      return setV(null);
    }
    setV(null);
    if (n !== value) onChange(n);
  };
  return (
    <input
      data-cell={at}
      className={bad ? 'bad' : ''}
      inputMode="decimal"
      aria-label={label}
      value={shown}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onPaste={onPaste}
      onKeyDown={(e) => {
        const k = e.key;
        if (k === 'Enter' || k === 'ArrowDown' || k === 'ArrowUp') {
          e.preventDefault();
          commit();
          onMove(k === 'ArrowUp' || (k === 'Enter' && e.shiftKey) ? -1 : 1, 0);
        } else if (k === 'Escape') setV(null);
        else if ((k === 'ArrowLeft' || k === 'ArrowRight') && v === null) (e.preventDefault(), onMove(0, k === 'ArrowLeft' ? -1 : 1));
      }}
    />
  );
}

function Note({ run, onChange }: { run: Run; onChange: (s: string) => void }) {
  const [v, setV] = useState<string | null>(null);
  return <input className="note-in" value={v ?? run.note ?? ''} placeholder={run.type === 'center' ? L('centre point', '中心点') : run.type === 'confirm' ? L('confirmation run', '验证试验') : run.type === 'axial' ? L('axial run', '轴点') : ''} aria-label={L(`Note for run ${run.order}`, `第 ${run.order} 次的备注`)} onChange={(e) => setV(e.target.value)} onBlur={() => (v !== null && v !== (run.note ?? '') && onChange(v.slice(0, 1000)), setV(null))} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />;
}
