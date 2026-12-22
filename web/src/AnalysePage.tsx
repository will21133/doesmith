// Step 3: a model for each response, its analysis of variance, checks and plots.
import { useMemo, useState } from 'react';
import type { Response } from '../../core/model.ts';
import { backwardSelect, boxCox, defaultModel, fitResponse, lenth, modelSummary, termsOf, type Fit, type Transform } from '../../core/regress.ts';
import { decode, modelTerms } from '../../core/design.ts';
import { sortTerms, termId, termLabel, termName, withHierarchy, type Term } from '../../core/terms.ts';
import { advice, anovaTable, coefTable, equations, num, pText, rangeTable, reportText, sig } from '../../core/report.ts';
import { errText, getLang, L } from './i18n.ts';
import { NumberInput, Segmented, Select, toast } from './ui.tsx';
import type { Ctx } from './Workspace.tsx';
import { Figure } from './charts.tsx';
import * as G from './figures.tsx';
import { FollowUpDialog } from './FollowUp.tsx';
import { Notes, TableView, TextBlock } from './parts.tsx';

type Tab = 'range' | 'anova' | 'plots' | 'checks';
/** Results that enter the analysis */
const count = (p: Ctx['p'], r: Response) => p.runs.filter((q) => !q.excluded && q.type !== 'confirm' && typeof r.values[q.id] === 'number').length;

export function AnalysePage({ ctx }: { ctx: Ctx }) {
  const { p, apply, go } = ctx;
  const r = p.responses.find((x) => x.id === ctx.resp) ?? p.responses[0];
  const array = p.design?.kind === 'array';
  const [tab, setTab] = useState<Tab>(array ? 'range' : 'anova');
  const fit = useMemo((): { f: Fit | null; err: string } => {
    try {
      return { f: fitResponse(p, r), err: '' };
    } catch (e) {
      return { f: null, err: errText(e) };
    }
  }, [p, r]);
  if (!p.runs.length || !r || count(p, r) < 2)
    return (
      <div className="analyse">
        <aside className="analyse-side">
          <RespList ctx={ctx} />
        </aside>
        <div className="empty-view">
          <p className="muted">{L(`Enter the results of ${r?.name ?? ''} first.`, `请先填写 ${r?.name ?? ''} 的结果。`)}</p>
          <button type="button" className="btn primary" onClick={() => go(p.runs.length ? 'runs' : 'design')}>
            {p.runs.length ? L('Enter results', '填写结果') : L('Choose a design', '选择设计')}
          </button>
        </div>
      </div>
    );
  const save = (patch: Partial<Response>, label: string) => apply({ responses: [{ ...r, ...patch }] }, label);
  return (
    <div className="analyse">
      <aside className="analyse-side">
        <RespList ctx={ctx} />
        <ModelPanel ctx={ctx} r={r} f={fit.f} save={save} />
      </aside>
      <div className="analyse-main">
        <div className="query-bar">
          <span className="seg-wrap" style={{ width: array ? 520 : 400 }}>
            <Segmented<Tab>
              value={tab}
              options={[
                ...(array ? [{ value: 'range' as const, label: L('Range analysis', '极差分析') }] : []),
                { value: 'anova', label: L('Analysis of variance', '方差分析') },
                { value: 'plots', label: L('Plots', '图') },
                { value: 'checks', label: L('Checks', '模型诊断') },
              ]}
              onChange={setTab}
            />
          </span>
        </div>
        {fit.err && tab !== 'range' && <p className="error">{fit.err}</p>}
        {tab === 'range' && <RangeTab ctx={ctx} r={r} />}
        {fit.f && tab === 'anova' && <Anova ctx={ctx} r={r} f={fit.f} />}
        {fit.f && tab === 'plots' && <Plots ctx={ctx} r={r} f={fit.f} />}
        {fit.f && tab === 'checks' && <Checks ctx={ctx} r={r} f={fit.f} save={save} />}
      </div>
    </div>
  );
}

function RespList({ ctx }: { ctx: Ctx }) {
  const { p, resp, setResp } = ctx;
  return (
    <>
      <h3>{L('Response', '响应')}</h3>
      <ul className="resp-list">
        {p.responses.map((r) => (
          <li key={r.id}>
            <button type="button" className={r.id === resp ? 'on' : ''} onClick={() => setResp(r.id)}>
              <span>{G.axisName(r)}</span>
              <span className="muted small">{count(p, r)}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

function ModelPanel({ ctx, r, f, save }: { ctx: Ctx; r: Response; f: Fit | null; save: (patch: Partial<Response>, label: string) => void }) {
  const { p } = ctx;
  const terms = termsOf(p, r);
  const ids = new Set(terms.map(termId));
  const pool = useMemo(() => {
    const base = modelTerms(p.factors, 'quadratic');
    const extra = terms.filter((t) => !base.some((b) => termId(b) === termId(t)));
    return sortTerms([...base, ...extra]);
  }, [p.factors, terms]);
  const summary = useMemo(() => {
    try {
      return modelSummary(p, r);
    } catch {
      return [];
    }
  }, [p, r]);
  const set = (t: Term[], selection?: Response['selection']) => save({ terms: t.map(termId), selection }, L('Change model', '修改模型'));
  const toggle = (t: Term) => {
    if (ids.has(termId(t))) {
      // Terms that contain it cannot stay without it
      const gone = terms.filter((u) => t.every((e, i) => e <= u[i]));
      set(terms.filter((u) => !gone.includes(u)));
      if (gone.length > 1) toast(L(`Also removed: ${gone.filter((g) => termId(g) !== termId(t)).map(termName).join(', ')}`, `同时移除：${gone.filter((g) => termId(g) !== termId(t)).map(termName).join('、')}`));
    } else set(withHierarchy([...terms, t]));
  };
  const reduce = (how: 'p' | 'aicc') => {
    try {
      const s = backwardSelect(p, r, how);
      if (!s.steps.length) return toast(L('Nothing to remove.', '没有可删去的项。'));
      set(s.terms, { how, ...(how === 'p' ? { alpha: 0.1 } : {}), removed: s.steps.map((x) => x.removed) });
      toast(L(`Removed: ${s.steps.map((x) => x.removed).join(', ')}`, `已删去：${s.steps.map((x) => x.removed).join('、')}`));
    } catch (e) {
      toast(errText(e), 'error');
    }
  };
  const orders = [
    ['linear', L('Linear', '线性')],
    ['2fi', L('+ Interactions', '+ 交互')],
    ['quadratic', L('Quadratic', '二次')],
    ['cubic', L('Cubic', '三次')],
  ] as const;
  const sug = summary.find((s) => s.suggested);
  const same = (m: (typeof orders)[number][0]) => JSON.stringify(modelTerms(p.factors, m).map(termId)) === JSON.stringify(terms.map(termId));
  return (
    <>
      <h3>{L('Model', '模型')}</h3>
      <div className="orders">
        {orders
          .filter(([m]) => m !== 'quadratic' || p.factors.some((x) => x.type === 'numeric'))
          .map(([m, name]) => {
            const s = summary.find((x) => x.model === m);
            return (
              <button key={m} type="button" className={`btn small${same(m) ? ' primary' : ''}`} disabled={!s || s.aliased} title={!s ? '' : s.aliased ? L('This design cannot estimate all its terms.', '这个设计无法估计其全部项。') : `${L('Predicted R²', '预测 R²')} ${num(s.r2pred, 3)}${s.seqP !== null ? `; ${L('added terms', '新增项')} p ${pText(s.seqP)}` : ''}`} onClick={() => set(modelTerms(p.factors, m))}>
                {name}
                {sug?.model === m && ' ★'}
              </button>
            );
          })}
      </div>
      {sug && !(sug.model === 'mean' && (p.design?.kind === 'array' || (f?.anova.find((a) => a.key === 'model')?.p ?? 1) < 0.05)) && <p className="muted small" style={{ marginTop: 6 }}>{sug.model === 'mean' ? L('★ No order of model is significant yet.', '★ 目前没有任何阶次的模型显著。') : L('★ the highest complete order whose added terms matter together; a single interaction can matter as well, see the terms below', '★ 新增项整体仍显著的最高阶次；单个交互也可能重要，请看下面的模型项')}</p>}
      <h3>{L('Terms', '模型项')}</h3>
      <div className="terms">
        {pool.map((t) => {
          const a = f?.anova.find((x) => x.key === termId(t));
          const dropped = f?.dropped.some((d) => termId(d) === termId(t));
          return (
            <button key={termId(t)} type="button" aria-pressed={ids.has(termId(t))} className={`term${ids.has(termId(t)) ? (dropped || (a && a.p !== null && a.p > 0.1) ? ' weak' : ' on') : ''}`} title={`${termLabel(t, p.factors)}${a?.p !== null && a ? `, p ${pText(a.p)}` : ''}${dropped ? ` — ${L('not estimable', '无法估计')}` : ''}`} onClick={() => toggle(t)}>
              {termName(t)}
            </button>
          );
        })}
      </div>
      <p className="muted small" style={{ marginTop: 6 }}>{L('Filled: in the model. Dashed: in the model, but not significant (p > 0.1) or impossible to estimate from these runs.', '实色：在模型中；虚线框：在模型中，但不显著（p > 0.1）或无法由这些试验估计。')}</p>
      <div className="orders">
        <button type="button" className="btn small" title={L('Removes the least significant term again and again until all have p ≤ 0.1. Main effects stay when their interactions do.', '反复删去最不显著的项，直到所有项 p ≤ 0.1；交互保留时，相应主效应也保留。')} disabled={!f || f.dfResidual < 1} onClick={() => reduce('p')}>
          {L('Reduce by p', '按 p 值精简')}
        </button>
        <button type="button" className="btn small" title={L('Removes terms while the corrected Akaike criterion improves.', '只要校正赤池准则（AICc）变好就继续删项。')} disabled={!f} onClick={() => reduce('aicc')}>
          {L('Reduce by AICc', '按 AICc 精简')}
        </button>
      </div>
      <h3>{L('Transformation', '响应变换')}</h3>
      <Select<Transform>
        value={r.transform}
        options={[
          { value: 'none', label: L('None', '不变换') },
          { value: 'sqrt', label: '√y' },
          { value: 'ln', label: 'ln y' },
          { value: 'log10', label: 'log₁₀ y' },
          { value: 'inverse', label: '1/y' },
          { value: 'square', label: 'y²' },
        ]}
        onChange={(transform) => {
          try {
            fitResponse(p, { ...r, transform });
            save({ transform }, L('Transformation', '响应变换'));
          } catch (e) {
            toast(errText(e), 'error');
          }
        }}
      />
      {r.terms && (
        <button type="button" className="link small" style={{ marginTop: 10 }} onClick={() => { const { terms: _t, selection: _s, ...rest } = r; ctx.apply({ responses: [{ ...rest, transform: 'none' }] }, L('Reset model', '恢复默认模型')); }}>
          {L(`Back to the default model (${defaultModel(p)})`, '恢复默认模型')}
        </button>
      )}
    </>
  );
}

function Anova({ ctx, r, f }: { ctx: Ctx; r: Response; f: Fit }) {
  const { p } = ctx;
  const lang = getLang();
  const e = equations(p, r, f);
  const stat = (k: string, v: string, title = '') => (
    <div title={title}>
      <b>{v}</b>
      <span>{k}</span>
    </div>
  );
  const l = f.dfResidual === 0 ? lenth(f, p.factors) : null;
  const unused = p.runs.length - f.n;
  return (
    <>
      <div className="stats">
        {stat('R²', num(f.r2, 3))}
        {stat(L('Adjusted R²', '调整 R²'), num(f.r2adj, 3))}
        {stat(L('Predicted R²', '预测 R²'), num(f.r2pred, 3), L('How well each run is predicted by a model fitted without it', '用去掉该次试验后拟合的模型预测它的效果'))}
        {f.lofP !== null && stat(L('Lack of fit, p', '失拟项 p'), pText(f.lofP), L('Above .05 is good: the model fits as well as the repeats allow', '大于 0.05 为好：模型的偏差不超过重复误差'))}
        {stat(L('Std. dev.', '标准差'), sig(f.sd, 3))}
        {stat('C.V.', f.cv === null ? '–' : `${num(f.cv, 1)}%`)}
        {stat(L('Adequate precision', '精密度'), num(f.adeqPrecision, 1), L('Signal compared with noise; above 4 is wanted', '信噪比，希望大于 4'))}
      </div>
      {unused > 0 && <p className="muted small">{L(`Fitted to ${f.n} runs. Not used: ${unused} (left out, confirmation runs, or no result).`, `用 ${f.n} 次试验拟合；另有 ${unused} 次未使用（已剔除、验证试验或没有结果）。`)}</p>}
      <Notes list={advice(p, r, f)} />
      {['full', 'fractional', 'pb', 'array'].includes(p.design?.kind ?? '') && p.factors.length > 2 && (
        <p>
          <button type="button" className="btn small" onClick={() => ctx.dialog(<FollowUpDialog ctx={ctx} onClose={() => ctx.dialog(null)} />)}>
            {L('Next experiment with the factors that matter…', '用重要的因素做后续试验……')}
          </button>
        </p>
      )}
      <TableView x={anovaTable(p, r, f, lang)} cls={(row, j) => (j === 5 || j === 0 ? (row[5] && row[5] !== '–' && !row[0].startsWith('  ') ? (row[5].startsWith('<') || Number(row[5]) < p.alphaLevel ? 'sig' : Number(row[5]) > 0.1 ? 'weak-p' : '') : '') : '')} />
      {l && (
        <div className="figures" style={{ marginTop: 14 }}>
          <Figure title={L('Effects (dashed line: Lenth margin of error)', '效应（虚线：Lenth 误差界）')} name={`${p.name} ${r.name} effects`} wide>
            <G.ParetoEffects f={f} factors={p.factors} />
          </Figure>
          <Figure title={L('Half-normal plot of effects', '效应的半正态图')} name={`${p.name} ${r.name} half-normal`}>
            <G.HalfNormal f={f} factors={p.factors} />
          </Figure>
        </div>
      )}
      <TableView x={coefTable(p, f, lang)} />
      <h3>{L('Equation in coded units (−1 to +1)', '编码方程（−1 到 +1）')}</h3>
      <div className="eq">{e.coded}</div>
      {e.actual.length > 0 && (
        <>
          <h3>{L('Equation in real units', '实际单位方程')}</h3>
          <div className="eq">
            {e.actual.map((a) => (
              <div key={a.when}>
                {a.when && <b>{a.when}: </b>}
                {a.text}
              </div>
            ))}
          </div>
        </>
      )}
      <TextBlock title={L('For your paper', '可用于论文的文字')} text={reportText(p, r, lang)} />
    </>
  );
}

function RangeTab({ ctx, r }: { ctx: Ctx; r: Response }) {
  const { p, apply } = ctx;
  let table;
  try {
    table = rangeTable(p, r, getLang());
  } catch (e) {
    return <p className="error">{errText(e)}</p>;
  }
  return (
    <>
      <label className="inline-field">
        {L('Goal', '目标')}
        <Select value={['max', 'min'].includes(r.goal.kind) ? (r.goal.kind as 'max' | 'min') : 'none'} options={[{ value: 'none', label: L('Choose…', '请选择……') }, { value: 'max', label: L('Larger is better', '越大越好') }, { value: 'min', label: L('Smaller is better', '越小越好') }]} onChange={(kind) => apply({ responses: [{ ...r, goal: { ...r.goal, kind: kind as 'none' | 'max' | 'min' } }] }, L('Goal', '目标'))} />
      </label>
      <TableView x={table} />
      <div className="figures" style={{ marginTop: 16 }}>
        <Figure title={L('Mean result at each setting', '各水平的平均结果')} name={`${p.name} ${r.name} levels`} wide>
          <G.LevelMeans p={p} r={r} />
        </Figure>
      </div>
      <p className="muted small">{L('The factor with the largest range matters most. The range says nothing about random error or interactions: see the analysis of variance, and test the best combination if it was not among the runs.', '极差最大的因素影响最大。极差不反映随机误差和交互作用：请看方差分析；如果最优组合不在已做的试验里，请补做验证。')}</p>
    </>
  );
}

function Plots({ ctx, r, f }: { ctx: Ctx; r: Response; f: Fit }) {
  const { p } = ctx;
  const F = p.factors;
  const first = G.topPair(f, F);
  const [pair, setPair] = useState<[number, number] | null>(first);
  const [at, setAt] = useState<number[]>(() => G.average(F));
  if (!f.terms.length) return <p className="muted">{L('The model has no terms, so there is nothing to plot.', '模型里没有任何项，无图可画。')}</p>;
  const inter: [number, number][] = f.terms.filter((t) => t.filter(Boolean).length === 2 && t.reduce((s, e) => s + e, 0) === 2).map((t) => { const i = t.findIndex((e) => e); return [i, t.findIndex((e, j) => j > i && e > 0)]; });
  const used = F.map((_, i) => i).filter((i) => f.terms.some((t) => t[i]));
  const dom = G.mainDomain(f, F, at);
  const others = F.map((_, i) => i).filter((i) => !pair || !pair.includes(i));
  const name = (s: string) => `${p.name} ${r.name} ${s}`;
  const num2 = F.map((x, i) => (x.type === 'numeric' ? i : -1)).filter((i) => i >= 0);
  return (
    <>
      <Notes list={advice(p, r, f).filter((a) => ['curvature', 'lof', 'outlier'].includes(a.code))} />
      {pair && (
        <>
          <div className="query-bar">
            <label className="inline-field">
              {L('Across', '横轴')}
              <Select value={String(pair[0])} options={num2.filter((i) => i !== pair[1]).map((i) => ({ value: String(i), label: F[i].name }))} onChange={(v) => setPair([Number(v), pair[1]])} />
            </label>
            <label className="inline-field">
              {L('Up', '纵轴')}
              <Select value={String(pair[1])} options={num2.filter((i) => i !== pair[0]).map((i) => ({ value: String(i), label: F[i].name }))} onChange={(v) => setPair([pair[0], Number(v)])} />
            </label>
            {others.map((i) => (
              <div key={i} style={{ width: 210 }}>
                <FactorSlider ctx={ctx} i={i} v={at[i]} onChange={(v) => setAt(at.map((x, j) => (j === i ? v : x)))} />
              </div>
            ))}
          </div>
          <div className="figures">
            <Figure title={L('Response surface (drag to turn)', '响应曲面（拖动可旋转）')} name={name('surface')} wide>
              <G.Surface3D p={p} f={f} a={pair[0]} b={pair[1]} at={at} r={r} />
            </Figure>
            <Figure title={L('Contours; points are runs in this slice', '等高线；点为此切面上的试验')} name={name('contour')} wide>
              <G.Contour p={p} f={f} a={pair[0]} b={pair[1]} at={at} r={r} />
            </Figure>
          </div>
        </>
      )}
      <h3>{L('Effect of each factor; other numbers at the settings above, other categories averaged (band: 95% confidence)', '各因素的影响；其余数值因素取上面的设定，其余分类因素取平均（阴影：95% 置信带）')}</h3>
      <div className="figures">
        {used.map((i) => (
          <Figure key={i} title={F[i].name} name={name(F[i].name)}>
            <G.MainEffect f={f} factors={F} i={i} at={at} r={r} domain={dom} />
          </Figure>
        ))}
      </div>
      {inter.length > 0 && (
        <>
          <h3>{L('Interactions: lines that are not parallel', '交互作用：线不平行')}</h3>
          <div className="figures">
            {inter.map(([a, b]) => (
              <Figure key={`${a},${b}`} title={`${F[a].name} × ${F[b].name}`} name={name(`${F[a].name} x ${F[b].name}`)}>
                <G.Interaction f={f} factors={F} a={a} b={b} at={at} r={r} />
              </Figure>
            ))}
          </div>
        </>
      )}
      <h3>{L('Which terms matter most', '各项的重要程度')}</h3>
      <div className="figures">
        <Figure title={L('Pareto chart (blue raises the response, orange lowers it)', '帕累托图（蓝色：增大响应；橙色：减小响应）')} name={name('pareto')} wide>
          <G.ParetoEffects f={f} factors={F} />
        </Figure>
      </div>
    </>
  );
}

/** Setting of one factor: slider with a number for numeric factors, a list for categories. */
export function FactorSlider({ ctx, i, v, onChange, lo = -1, hi = 1 }: { ctx: Ctx; i: number; v: number; onChange: (v: number) => void; lo?: number; hi?: number }) {
  const f = ctx.p.factors[i];
  if (f.type === 'categorical')
    return (
      <div className="slider">
        <span>{f.name}</span>
        <Select value={String(v)} options={[...(v < 0 ? [{ value: '-1', label: L('average', '平均') }] : []), ...f.levels.map((l, j) => ({ value: String(j), label: String(l) }))]} onChange={(x) => onChange(Number(x))} />
      </div>
    );
  const real = Number(decode(f, v).toPrecision(5));
  return (
    <div className="slider">
      <span>{G.axisName(f)}</span>
      <input type="range" min={lo} max={hi} step={0.01} value={v} aria-label={f.name} onChange={(e) => onChange(Number(e.target.value))} />
      <NumberInput value={real} min={decode(f, lo)} max={decode(f, hi)} onChange={(x) => x !== null && onChange((x - (f.low + f.high) / 2) / ((f.high - f.low) / 2))} />
    </div>
  );
}

function Checks({ ctx, r, f, save }: { ctx: Ctx; r: Response; f: Fit; save: (patch: Partial<Response>, label: string) => void }) {
  const { p } = ctx;
  const b = useMemo(() => {
    try {
      return boxCox(p, r);
    } catch {
      return null;
    }
  }, [p, r]);
  const odd = f.runs.find((x) => x.rstudent !== null && Math.abs(x.rstudent) > 3.5);
  const name = (s: string) => `${p.name} ${r.name} ${s}`;
  const TR: Record<Transform, string> = { none: '', sqrt: '√y', ln: 'ln y', log10: 'log₁₀ y', inverse: '1/y', square: 'y²' };
  if (f.dfResidual < 1) return <p className="muted">{L('Residuals can only be checked when there are degrees of freedom for error. Reduce the model first.', '有误差自由度时才能检查残差。请先精简模型。')}</p>;
  return (
    <>
      <p className="muted small" style={{ maxWidth: 820 }}>{L('Good signs: points near the line on the left; no pattern, funnel or drift in the residuals; predicted close to actual. Points beyond the red lines deserve a second look at the record.', '理想的情况：左图的点接近直线；残差没有规律、不呈喇叭形、不随次序漂移；预测值接近实际值。超出红线的点请核对原始记录。')}</p>
      <div className="figures">
        <Figure title={L('Normal plot of residuals', '残差正态图')} name={name('normal')}>
          <G.NormalPlot f={f} />
        </Figure>
        <Figure title={L('Residuals against predicted', '残差与预测值')} name={name('residuals')}>
          <G.ResidualPlot f={f} by="predicted" />
        </Figure>
        <Figure title={L('Residuals in run order', '残差与试验次序')} name={name('run order')}>
          <G.ResidualPlot f={f} by="order" />
        </Figure>
        <Figure title={L('Predicted against actual', '预测值与实际值')} name={name('predicted')}>
          <G.PredictedActual f={f} />
        </Figure>
      </div>
      {r.transform === 'none' && b && (
        <p>
          {L(`Box–Cox: best power ${num(b.lambda, 1)}, 95% interval ${num(b.lo, 1)} to ${num(b.hi, 1)}. `, `Box–Cox：最佳幂次 ${num(b.lambda, 1)}，95% 区间 ${num(b.lo, 1)} 到 ${num(b.hi, 1)}。`)}
          {b.advice !== 'none' && odd ? L(`Look at run ${odd.order} first: one wrong value can make a transformation seem necessary.`, `请先核对第 ${odd.order} 次试验：一个错误的值就会让变换显得有必要。`) : b.advice === 'none' ? L('No transformation is needed.', '不需要变换。') : L(`Consider ${TR[b.advice]}.`, `可以考虑 ${TR[b.advice]}。`)}{' '}
          {b.advice !== 'none' && !odd && (
            <button type="button" className="btn small" onClick={() => save({ transform: b.advice }, L('Transformation', '响应变换'))}>
              {L('Use it', '使用')}
            </button>
          )}
        </p>
      )}
      <TableView
        x={{
          title: L('Runs', '各次试验'),
          rows: [[L('Run', '次序'), L('Actual', '实际值'), L('Predicted', '预测值'), L('Residual', '残差'), L('Leverage', '杠杆值'), L('Studentised', '学生化残差'), 'Cook'], ...f.runs.map((x) => [String(x.order), sig(x.actual), sig(x.predicted), sig(x.residual, 3), num(x.leverage, 3), num(x.rstudent ?? x.student, 2), num(x.cook, 3)])],
          note: f.transform !== 'none' ? L('Values on the transformed scale.', '数值为变换后的尺度。') : undefined,
        }}
        cls={(row, j) => (j === 5 && Math.abs(Number(row[5].replace('−', '-'))) > 3.5 ? 'low' : '')}
      />
    </>
  );
}
