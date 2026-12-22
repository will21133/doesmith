// Step 1: what is varied, the aim, and the design that fits.
import { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2, FileUp, ArrowRight } from 'lucide-react';
import { newFactor, type Design, type Factor } from '../../core/model.ts';
import { LETTERS } from '../../core/terms.ts';
import { asNumbers, checkFactors, designInfo, makeRuns, normalise, options } from '../../core/plan.ts';
import { defaultModel } from '../../core/regress.ts';
import { power, repeatsNeeded } from '../../core/power.ts';
import { designName, sig } from '../../core/report.ts';
import { errText, getLang, L } from './i18n.ts';
import { Confirm, NumberInput, Segmented, Select, TextInput, toast } from './ui.tsx';
import type { Ctx } from './Workspace.tsx';

type Aim = 'optimise' | 'screen' | 'compare';
const shape = (f: Factor) => [f.id, f.type, f.low, f.high, f.levels];

/** What was being planned in each project, so that a look at another step loses nothing. */
const kept = new Map<string, { factors: Factor[]; draft: Factor[]; aim: Aim; pick: string | null; tune: Partial<Design> }>();
const key = (d: Design) => `${d.kind}|${d.kind === 'optimal' ? '' : (d.runs ?? '')}|${d.alpha ?? ''}|${d.array ?? ''}`;
/** The choices behind a design in use */
const tuned = (d: Design | null): Partial<Design> => (d ? Object.fromEntries(Object.entries({ centerPoints: d.centerPoints, replicates: d.replicates, blocks: d.blocks, ...(d.kind === 'optimal' ? { runs: d.runs, model: d.model } : {}) }).filter(([, v]) => v !== undefined)) : {});

export function DesignPage({ ctx }: { ctx: Ctx }) {
  const { p, apply, dialog, go } = ctx;
  const old = kept.get(ctx.s.id);
  const mem = old && old.factors === p.factors ? old : null;
  const zh = getLang() === 'zh';
  const [draft, setDraft] = useState<Factor[]>(() => mem?.draft ?? p.factors.map(asNumbers));
  const [seen, setSeen] = useState(p.factors);
  // Undo, or an assistant, may change the factors behind the draft
  if (seen !== p.factors) {
    setSeen(p.factors);
    setDraft(p.factors.map(asNumbers));
  }
  const [aim, setAim] = useState<Aim>(mem ? mem.aim : p.design && p.design.kind !== 'custom' ? (['bbd', 'ccd', 'optimal'].includes(p.design.kind) ? 'optimise' : p.design.kind === 'array' ? 'compare' : 'screen') : 'optimise');
  const [pick, setPick] = useState<string | null>(mem ? mem.pick : p.design ? key(p.design) : null);
  const [tune, setTune] = useState<Partial<Design>>(mem ? mem.tune : tuned(p.design));
  useEffect(() => void kept.set(ctx.s.id, { factors: p.factors, draft, aim, pick, tune }));
  const now = p.factors.map(asNumbers);
  const sameShape = JSON.stringify(draft.map(shape)) === JSON.stringify(now.map(shape));

  const commit = (next: Factor[]) => {
    setDraft(next);
    // Names and units can change at any time; other changes need a new design
    if (!p.runs.length) apply({ plan: { factors: next, design: null, runs: [] } }, L('Factors', '因素'));
    else if (JSON.stringify(next.map(shape)) === JSON.stringify(now.map(shape))) apply({ plan: { factors: p.factors.map((f, i) => ({ ...f, name: next[i].name, unit: next[i].unit })), design: p.design, runs: p.runs } }, L('Factors', '因素'));
  };
  const upd = (i: number, patch: Partial<Factor>) => commit(draft.map((f, j) => (j === i ? { ...f, ...patch } : f)));

  const problem = useMemo(() => {
    try {
      checkFactors(draft);
      return '';
    } catch (e) {
      return errText(e);
    }
  }, [draft]);
  const list = useMemo(() => (problem ? [] : options(draft, aim)), [draft, aim, problem]);
  const current = list.find((o) => key(o.design) === pick) ?? list.find((o) => o.recommended) ?? list[0];
  const design: Design | null = current ? { ...current.design, ...tune } : null;
  const preview = useMemo(() => {
    if (!design || problem) return null;
    try {
      const r = makeRuns(draft, { ...design, seed: 1 });
      const q = { factors: r.factors, design, runs: r.runs };
      return { n: r.runs.length, plan: r, info: designInfo(q, defaultModel({ ...p, ...q })), err: '', negative: r.runs.some((x) => r.factors.some((f) => f.type === 'numeric' && f.low >= 0 && Number(x.x[f.id]) < 0)), outside: r.runs.some((x) => r.factors.some((f) => f.type === 'numeric' && (Number(x.x[f.id]) < f.low - 1e-9 || Number(x.x[f.id]) > f.high + 1e-9))) };
    } catch (e) {
      return { n: 0, plan: null, info: null, err: errText(e), negative: false, outside: false };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(draft.map(shape)), JSON.stringify(design), problem]);

  const results = p.responses.reduce((s, r) => s + Object.values(r.values).filter((v) => v !== null).length, 0);
  const create = () => {
    if (!design) return;
    const run = () => {
      try {
        const d = { ...design, seed: Math.floor(Math.random() * 1e6) + 1 };
        const r = makeRuns(draft, d);
        apply({ plan: { factors: r.factors, design: r.design, runs: r.runs } }, L('New design', '新设计'));
        go('runs');
      } catch (e) {
        toast(errText(e), 'error');
      }
    };
    if (results) dialog(<Confirm title={L('Replace the design?', '更换设计？')} body={L(`The ${results} results entered so far belong to the old runs and will be removed. You can undo this.`, `已填的 ${results} 个结果属于旧的试验，将被移除。可以撤销。`)} onClose={() => dialog(null)} onConfirm={run} />);
    else run();
  };
  const levelsText = (f: Factor) => f.levels.join(', ');
  const numericLevels = aim !== 'optimise';

  return (
    <div className="page">
      <div className="page-head">
        <h2>{L('What do you vary?', '改变哪些因素？')}</h2>
        <span className="spacer" />
        <button type="button" className="btn small" onClick={ctx.importFile}>
          <FileUp size={13} /> {L('I already have results: import a table', '已有试验结果：导入表格')}
        </button>
      </div>
      <table className="factor-table">
        <thead>
          <tr>
            <th />
            <th>{L('Factor', '因素')}</th>
            <th>{L('Unit', '单位')}</th>
            <th>{L('Type', '类型')}</th>
            <th>{L('Low', '低')}</th>
            <th>{L('High', '高')}</th>
            <th>{L('Settings or categories, separated by commas', '水平或类别，用逗号分隔')}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {draft.map((f, i) => (
            <tr key={f.id}>
              <td className="letter">{LETTERS[i]}</td>
              <td>
                <TextInput value={f.name} onChange={(v) => v.trim() && upd(i, { name: v.trim().slice(0, 100) })} />
              </td>
              <td style={{ width: 90 }}>
                <TextInput value={f.unit} onChange={(v) => upd(i, { unit: v.trim().slice(0, 40) })} />
              </td>
              <td>
                <Select
                  value={f.type}
                  options={[
                    { value: 'numeric', label: L('Number', '数值') },
                    { value: 'categorical', label: L('Category', '分类') },
                  ]}
                  onChange={(type) => upd(i, type === 'categorical' ? { type, levels: f.levels.length ? f.levels.map(String) : zh ? ['甲', '乙'] : ['Type 1', 'Type 2'] } : { type, levels: [], low: 10, high: 20 })}
                />
              </td>
              <td>{f.type === 'numeric' && <NumberInput value={f.low} onChange={(v) => v !== null && upd(i, { low: v, levels: [] })} />}</td>
              <td>{f.type === 'numeric' && <NumberInput value={f.high} onChange={(v) => v !== null && upd(i, { high: v, levels: [] })} />}</td>
              <td className="levels">
                {f.type === 'categorical' || numericLevels ? (
                  <TextInput
                    value={levelsText(f)}
                    placeholder={f.type === 'numeric' ? L(`only for 3 or more settings, e.g. ${f.low}, ${(f.low + f.high) / 2}, ${f.high}`, `三个以上水平时填写，例如 ${f.low}, ${(f.low + f.high) / 2}, ${f.high}`) : ''}
                    onChange={(v) => {
                      const l = v.split(/[,，;；、]/).map((x) => x.trim()).filter(Boolean);
                      if (f.type === 'categorical') upd(i, { levels: l.slice(0, 12) });
                      else {
                        const n = l.map(Number);
                        if (n.some((x) => !Number.isFinite(x))) return toast(L('Settings must be numbers.', '水平必须是数字。'), 'error');
                        upd(i, normalise({ ...f, levels: n.length > 1 ? [...new Set(n)].sort((a, b) => a - b).slice(0, 12) : [] }));
                      }
                    }}
                  />
                ) : (
                  <span className="muted small">{L('low, middle and high are used', '使用低、中、高水平')}</span>
                )}
              </td>
              <td>
                <button type="button" className="icon-btn" aria-label={L('Remove', '删除')} disabled={draft.length < 2} onClick={() => commit(draft.filter((_, j) => j !== i))}>
                  <Trash2 size={14} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="under">
        <button type="button" className="btn small" disabled={draft.length >= 24} onClick={() => commit([...draft, newFactor(draft.length, zh)])}>
          <Plus size={13} /> {L('Add a factor', '添加因素')}
        </button>
        <span className="muted small">{L('Low and high should be as far apart as is safe and sensible: small differences drown in noise.', '低和高在安全合理的前提下应尽量拉开：差别太小会被误差淹没。')}</span>
      </div>
      <label className="inline-field wide-field" title={L('For your records and the report, for example: humidity 45%, same batch of material.', '供记录和报告使用，例如：湿度 45%，同一批材料。')}>
        {L('Held constant', '保持不变的条件')}
        <TextInput value={p.constants} placeholder={L('optional, e.g. humidity 45%, one batch of material', '可不填，例如：湿度 45%，同一批材料')} onChange={(v) => apply({ set: { constants: v.trim().slice(0, 2000) } }, L('Held constant', '保持不变的条件'))} />
      </label>
      {problem && <p className="error">{problem}</p>}
      {p.design && p.runs.length > 0 && !sameShape && (
        <p className="notice">
          {L(`These changes are only a plan so far: the current run sheet (${designName(p, 'en')}) keeps its settings until you create a new one.`, `这些改动目前只是计划：当前的试验表（${designName(p, 'zh')}）保持原来的设置，直到你重新生成。`)}{' '}
          <button type="button" className="link" onClick={() => setDraft(p.factors.map(asNumbers))}>
            {L('Discard the changes', '放弃改动')}
          </button>
        </p>
      )}

      <h3>{L('What do you want to know?', '你想知道什么？')}</h3>
      <div className="aim">
        <Segmented<Aim>
          value={aim}
          options={[
            { value: 'optimise', label: L('The best settings', '最佳条件（响应面）') },
            { value: 'screen', label: L('Which factors matter', '哪些因素重要（筛选）') },
            { value: 'compare', label: L('Which level is best', '各水平比较（正交试验）') },
          ]}
          onChange={(v) => (setAim(v), setPick(null), setTune({}))}
        />
      </div>
      {aim === 'optimise' && draft.length > 5 && <p className="muted small">{L('With more than five factors, first find out which ones matter; optimising all of them takes many runs.', '因素超过五个时，建议先筛选出重要的因素；全部优化需要很多次试验。')}</p>}

      <h3>{L('Designs that fit', '适合的设计')}</h3>
      {!list.length && !problem && aim === 'optimise' && (
        <p className="muted">
          {L('Too many factors to optimise at once. First find the few that matter, then optimise those.', '因素太多，无法一次优化。请先找出少数重要的因素，再优化它们。')}{' '}
          <button type="button" className="btn small" onClick={() => (setAim('screen'), setPick(null), setTune({}))}>
            {L('Find out which factors matter', '先筛选重要因素')}
          </button>
        </p>
      )}
      {!list.length && !problem && aim !== 'optimise' && <p className="muted">{L('No standard design fits these factors. For orthogonal arrays all factors need the same number of settings (2, 3, 4 or 5).', '没有适合这些因素的标准设计。正交试验要求所有因素水平数相同（2、3、4 或 5）。')}</p>}
      <div className="design-cards">
        {list.map((o) => (
          <button key={key(o.design)} type="button" className={`design-card${current === o ? ' on' : ''}`} aria-pressed={current === o} onClick={() => (setPick(key(o.design)), setTune({}))}>
            <span className="top">
              <span>{L(o.title.en, o.title.zh)}</span>
              <span className="runs">{((n) => L(`${n} runs`, `${n} 次`))(current === o && preview?.n ? preview.n : o.runs)}</span>
            </span>
            {o.recommended && <span className="tag">{L('Recommended', '推荐')}</span>}
            <p>{L(o.why.en, o.why.zh)}</p>
          </button>
        ))}
      </div>
      {current && design && (
        <>
          <div className="design-opts">
            {design.kind === 'optimal' && (
              <>
                <label className="inline-field">
                  {L('Runs', '试验次数')}
                  <NumberInput value={design.runs ?? current.runs} min={2} max={300} step={1} onChange={(v) => v && setTune({ ...tune, runs: Math.round(v) })} />
                </label>
                <label className="inline-field">
                  {L('Model', '模型')}
                  <Select value={design.model ?? 'quadratic'} options={[{ value: 'linear', label: L('Linear', '线性') }, { value: '2fi', label: L('With interactions', '含交互') }, { value: 'quadratic', label: L('Quadratic', '二次') }]} onChange={(model) => setTune({ ...tune, model, runs: undefined })} />
                </label>
              </>
            )}
            {['full', 'fractional', 'pb', 'array'].includes(design.kind) && (
              <label className="inline-field">
                {L('Repeat every run', '每个试验重复')}
                <NumberInput value={design.replicates ?? 1} min={1} max={10} step={1} onChange={(v) => v && setTune({ ...tune, replicates: Math.round(v), ...(design.blocks ? { blocks: Math.round(v) } : {}) })} />
                {L('times', '次')}
              </label>
            )}
            {['full', 'fractional', 'pb', 'ccd', 'bbd'].includes(design.kind) && draft.some((f) => f.type === 'numeric') && (
              <label className="inline-field" title={L('Repeats at the middle of all factors (with categories: for each combination of them). They measure the random error and show whether the response is curved.', '所有因素取中间值的重复试验（有分类因素时，每种组合各做这么多次），用来估计随机误差，并检查响应是否弯曲。')}>
                {draft.some((f) => f.type === 'categorical') ? L('Centre points for each category', '每个类别的中心点') : L('Centre points', '中心点')}
                <NumberInput value={design.centerPoints ?? 0} min={0} max={20} step={1} onChange={(v) => v !== null && setTune({ ...tune, centerPoints: Math.round(v) })} />
              </label>
            )}
            {((design.kind === 'full' || design.kind === 'fractional' || design.kind === 'pb') && (design.replicates ?? 1) > 1) || design.kind === 'ccd' ? (
              <label className="check small" title={L('Use blocks when the runs are split over days, batches or people.', '试验分几天、几批或由几个人做时，请划分区组。')}>
                <input type="checkbox" checked={(design.blocks ?? 1) > 1} onChange={(e) => setTune({ ...tune, blocks: e.target.checked ? (design.kind === 'ccd' ? 2 : design.replicates) : undefined })} />
                {design.kind === 'ccd' ? L('Two blocks', '分两个区组') : L('One block per repeat', '每次重复作为一个区组')}
              </label>
            ) : null}
            <span className="spacer" />
            <button type="button" className="btn primary" disabled={!preview || !!preview.err} onClick={create}>
              {p.runs.length && sameShape ? L('Create a new run sheet', '重新生成试验表') : L('Create the run sheet', '生成试验表')} {preview && !preview.err ? L(`(${preview.n} runs)`, `（${preview.n} 次）`) : ''} <ArrowRight size={14} />
            </button>
          </div>
          {preview?.err && <p className="error">{preview.err}</p>}
          {preview?.info && (
            <p className="muted small">
              {preview.info.coefficients > preview.info.runs - preview.info.dfPure ? L(`Main effects with all two-factor interactions would need ${preview.info.coefficients} coefficients, more than these runs can give. That is normal for screening: some interactions share one estimate, and the few large effects stand out. `, `主效应加全部二因素交互需要 ${preview.info.coefficients} 个系数，超过这些试验能提供的信息。筛选设计本来如此：部分交互共用一个估计值，少数大的效应会显现出来。`) : L(`The usual model has ${preview.info.coefficients} coefficients, which leaves ${preview.info.dfLof} degree${preview.info.dfLof === 1 ? '' : 's'} of freedom to check the model and ${preview.info.dfPure} to measure error.`, `常用模型有 ${preview.info.coefficients} 个系数，剩余 ${preview.info.dfLof} 个自由度检验模型是否合适，${preview.info.dfPure} 个自由度估计误差。`)}{' '}
              {preview.info.dfLof + preview.info.dfPure === 0 && L('Add repeats or centre points if you want p values.', '如果需要 p 值，请增加重复或中心点。')}
            </p>
          )}
          {preview?.negative ? <p className="error">{L('Some runs would need negative settings. Choose the face-centred design or raise the low settings.', '有的试验会出现负的取值。请选面心设计，或提高低水平。')}</p> : preview?.outside && <p className="muted small">{L('The axial runs lie outside your low and high settings: make sure they are possible and safe.', '轴点试验会超出你设定的低和高：请确认可以实施且安全。')}</p>}
          {preview?.plan && <PowerBox ctx={ctx} design={design} factors={draft} plan={preview.plan} />}
          {preview?.info?.aliases && preview.info.aliases.length > 0 && (
            <details className="alias">
              <summary>{L('Effects this design cannot tell apart', '这个设计分不开的效应（混杂）')}</summary>
              {preview.info.generators!.join(', ')}
              <br />
              {preview.info.aliases.slice(0, 40).map((a) => `${a.effect} = ${a.with.join(' = ')}`).join(' · ')}
            </details>
          )}
        </>
      )}
    </div>
  );
}

/** Is the design large enough to notice what matters? */
function PowerBox({ ctx, design, factors, plan }: { ctx: Ctx; design: Design; factors: Factor[]; plan: ReturnType<typeof makeRuns> }) {
  const { p, apply } = ctx;
  const [signal, setSignal] = useState<number | null>(p.power?.signal ?? null);
  const [noise, setNoise] = useState<number | null>(p.power?.noise ?? null);
  const ratio = signal && noise && signal > 0 && noise > 0 ? signal / noise : null;
  const usual = defaultModel({ ...p, factors: plan.factors, runs: plan.runs, design: plan.design });
  const pw = useMemo(() => {
    try {
      return power(plan.factors, plan.runs, usual, ratio ?? 2, { alpha: p.alphaLevel });
    } catch {
      return null;
    }
  }, [plan, usual, ratio, p.alphaLevel]);
  const main = pw?.worst.find((w) => w.kind === 'main');
  const more = useMemo(() => {
    if (!ratio || !main || main.power >= 0.8) return null;
    try {
      return repeatsNeeded(factors, design, usual, ratio);
    } catch {
      return null;
    }
  }, [ratio, main, factors, design, usual]);
  const which = p.responses.some((r) => r.id === p.power?.response) ? p.power!.response! : (p.responses[0]?.id ?? '');
  const unit = p.responses.find((r) => r.id === which)?.unit ?? '';
  const save = (s: number | null, n: number | null, response = which) => {
    if (s && n && s > 0 && n > 0) apply({ set: { power: { signal: s, noise: n, response } } }, L('Power', '功效'));
    else if (p.power) apply({ set: { power: null } }, L('Power', '功效'));
  };
  const name = { main: L('main effects', '主效应'), interaction: L('interactions', '交互作用'), square: L('squared terms', '平方项') };
  const pc = (v: number) => (v > 0.995 ? '> 99%' : `${Math.round(v * 100)}%`);
  return (
    <div className="power-box">
      <b>{L('Will these runs show what matters? (power)', '这些试验够不够发现重要的效应？（功效）')}</b>
      <div className="power-in">
        {p.responses.length > 1 && (
          <label className="inline-field">
            {L('Response', '响应')}
            <Select value={which} options={p.responses.map((r) => ({ value: r.id, label: r.name }))} onChange={(v) => save(signal, noise, v)} />
          </label>
        )}
        <label className="inline-field" title={L('The smallest change of the response, from the low to the high setting, that you would not want to miss.', '因素从低到高时，响应至少变化多少你才在意。')}>
          {L('Smallest change worth finding', '值得发现的最小变化')}
          <NumberInput value={signal} nullable min={0} onChange={(v) => (setSignal(v), save(v, noise))} /> {unit}
        </label>
        <label className="inline-field" title={L('Standard deviation of results when the same run is repeated: from earlier work or a few trial runs.', '同一条件重复试验时结果的标准差：来自以往数据或几次预试验。')}>
          {L('Usual scatter between repeats (std. dev.)', '重复试验的波动（标准差）')}
          <NumberInput value={noise} nullable min={0} onChange={(v) => (setNoise(v), save(signal, v))} /> {unit}
        </label>
      </div>
      {!pw && <p className="muted small">{L('No degrees of freedom are left to measure error, so nothing can be tested: add repeats or centre points.', '没有剩余自由度估计误差，无法检验：请增加重复或中心点。')}</p>}
      {pw && ratio && (
        <p>
          {pw.worst.map((w, i) => (
            <span key={w.kind}>
              {i > 0 && ' · '}
              {name[w.kind]} <b className={w.power >= 0.8 ? 'good' : 'poor'}>{pc(w.power)}</b>
            </span>
          ))}
          <span className="muted"> {main && main.power < 0.8 ? L('chance of finding such a change; 80% is the usual aim.', '的把握能发现这样的变化；通常要求 80%。') : L('chance of finding such a change.', '的把握能发现这样的变化。')}</span>
          {main && main.power < 0.8 && (more ? ` ${L(`Making every run ${more.replicates} times (${more.runs} runs) would be enough for the main effects.`, `每个试验做 ${more.replicates} 次（共 ${more.runs} 次）就能满足主效应的要求。`)}` : ` ${L('Widen the ranges of the factors, reduce the scatter, or choose a larger design.', '可以拉大因素范围、减小波动，或选更大的设计。')}`)}
        </p>
      )}
      {pw && (
        <p className="muted small">
          {L('With 80% power these runs find changes of ', '以 80% 的把握，这些试验能发现：')}
          {pw.worst.map((w, i) => `${i ? L(', ', '，') : ''}${noise ? sig(w.detect * noise, 3) : L(`${sig(w.detect, 2)} × the scatter`, `波动的 ${sig(w.detect, 2)} 倍`)} (${name[w.kind]})`).join('')}
          {L('.', '。')}{pw.model === 'linear' && usual === '2fi' ? L(' Interactions are counted as error here.', '这里把交互作用算作误差。') : ''}
        </p>
      )}
    </div>
  );
}
