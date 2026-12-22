// Step 4: goals for the responses, the best settings, and predictions anywhere in the region.
import { useMemo, useState } from 'react';
import type { Goal, Project, Response } from '../../core/model.ts';
import { canonical, confirmations, goalLimits, optimize, overlay, windows } from '../../core/analysis.ts';
import { addRuns } from '../../core/plan.ts';
import { fitResponse, predict, type Fit } from '../../core/regress.ts';
import { code, decode } from '../../core/design.ts';
import { advice, confirmationText, num, sig } from '../../core/report.ts';
import { errText, getLang, L } from './i18n.ts';
import { NumberInput, Select, toast } from './ui.tsx';
import type { Ctx } from './Workspace.tsx';
import { FactorSlider } from './AnalysePage.tsx';
import { Figure } from './charts.tsx';
import * as G from './figures.tsx';
import { Notes } from './parts.tsx';

export function OptimisePage({ ctx }: { ctx: Ctx }) {
  const { p, apply, go } = ctx;
  const ready = p.responses.filter((r) => Object.values(r.values).filter((v) => v !== null).length > 1);
  const fits = useMemo(() => {
    const m = new Map<string, Fit>();
    for (const r of ready)
      try {
        m.set(r.id, fitResponse(p, r));
      } catch {
        /* shown in the analysis */
      }
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p]);
  const opt = useMemo(() => {
    try {
      return { o: optimize(p), err: '' };
    } catch (e) {
      return { o: null, err: errText(e) };
    }
  }, [p]);
  const [pick, setPick] = useState(0);
  const [free, setFree] = useState<number[] | null>(null);
  const [axes, setAxes] = useState<[number, number] | null>(null);
  const sols = opt.o?.solutions ?? [];
  const sol = sols[Math.min(pick, sols.length - 1)];
  const x = free ?? sol?.coded ?? G.centre(p.factors);
  if (!ready.length)
    return (
      <div className="empty-view">
        <p className="muted">{L('Enter results first.', '请先填写结果。')}</p>
        <button type="button" className="btn primary" onClick={() => go(p.runs.length ? 'runs' : 'design')}>
          {L('Go to the runs', '去填写')}
        </button>
      </div>
    );
  const setGoal = (r: Response, g: Partial<Goal>) => {
    setFree(null);
    setPick(0);
    apply({ responses: [{ ...r, goal: { ...r.goal, ...g } }] }, L('Goal', '目标'));
  };
  const setLimit = (id: string, l: Project['limits'][string] | null) => {
    setFree(null);
    setPick(0);
    const { [id]: _old, ...rest } = p.limits;
    apply({ set: { limits: l && Object.keys(l).length ? { ...rest, [id]: l } : rest } }, L('Limits', '范围'));
  };
  const confirm = () => {
    try {
      // Settings one can really dial in: four significant digits
      const set = Object.fromEntries(p.factors.map((f, i) => [f.id, f.type === 'categorical' ? f.levels[x[i]] : Number(decode(f, x[i]).toPrecision(4))]));
      const extra = addRuns(p, 'confirm', { count: 4, settings: set });
      apply({ plan: { factors: p.factors, design: p.design, runs: [...p.runs, ...extra] } }, L('Add runs', '追加试验'));
      toast(L('4 runs added at the end of the run sheet', '已在试验表末尾追加 4 次试验'));
      go('runs');
    } catch (e) {
      toast(errText(e), 'error');
    }
  };
  const plotResp = ready.find((r) => r.goal.kind !== 'none' && fits.has(r.id)) ?? ready[0];
  const pf = fits.get(plotResp.id);
  const best = pf ? G.topPair(pf, p.factors) : null;
  const pair = axes && axes[0] !== axes[1] ? axes : best;
  const nums = p.factors.map((f, i) => (f.type === 'numeric' ? i : -1)).filter((i) => i >= 0);
  const hasOverlay = !!pair && !!overlay(p, fits, pair[0], pair[1], x, 3);
  const room = opt.o ? windows(p, fits, x) : [];
  const warn = ready.filter((r) => r.goal.kind !== 'none').flatMap((r) => (fits.has(r.id) ? advice(p, r, fits.get(r.id)!).filter((a) => a.level === 'warn' && ['outlier', 'curvature', 'lof', 'model', 'pred', 'precision', 'saturated'].includes(a.code)).map((a) => ({ ...a, en: `${r.name}: ${a.en}`, zh: `${r.name}：${a.zh}` })) : []));
  const card = (s: (typeof sols)[number], i: number) => (
            <div key={i} role="button" tabIndex={0} className={`solution${!free && i === Math.min(pick, sols.length - 1) ? ' on' : ''}`} onClick={() => (setPick(i), setFree(null))} onKeyDown={(e) => e.key === 'Enter' && (setPick(i), setFree(null))}>
              <div className="top">
                <span>{i ? L(`Alternative ${i}`, `备选 ${i}`) : s.desirability > 0 ? L('Recommended', '推荐') : L('Closest compromise', '最接近的折中')}</span>
                <span title={L('Overall desirability from 0 to 1', '综合满意度，0 到 1')}>{L('desirability', '满意度')} {num(s.desirability, 3)}</span>
              </div>
              <dl>
                {p.factors.map((f) => (
                  <div key={f.id} style={{ display: 'contents' }}>
                    <dt>{f.name}</dt>
                    <dd>
                      <b>{typeof s.x[f.id] === 'number' ? sig(s.x[f.id] as number) : s.x[f.id]}</b> {f.unit}
                    </dd>
                  </div>
                ))}
              </dl>
              <hr />
              <dl>
                {s.responses.map((q) => (
                  <div key={q.id} style={{ display: 'contents' }}>
                    <dt>{q.name}</dt>
                    <dd>
                      <b>{sig(q.prediction.mean)}</b> {p.responses.find((r) => r.id === q.id)?.unit} {q.prediction.pi && <span className="muted">{L('95% of new runs', '95% 的新试验落在')}: {sig(q.prediction.pi[0])} – {sig(q.prediction.pi[1])}</span>}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          );
  return (
    <div className="page">
      <div className="optim">
        <div>
          <h2>{L('Goals', '目标')}</h2>
          <p className="muted small">{L('Say what you want from each response. The search weighs them against each other.', '说明对每个响应的要求，搜索时会综合权衡。')}</p>
          {ready.map((r) => {
            const [lo, hi] = goalLimits(p, r);
            const g = r.goal;
            const field = (k: 'low' | 'high' | 'target', label: string, def: number) => (
              <label key={k}>
                {label}
                <NumberInput value={g[k] ?? null} nullable placeholder={Number.isNaN(def) ? L('no limit', '不限') : sig(def, 3)} onChange={(v) => { const { [k]: _x, ...rest } = g; setFree(null); setPick(0); apply({ responses: [{ ...r, goal: (v === null ? rest : { ...rest, [k]: v }) as Goal }] }, L('Goal', '目标')); }} />
              </label>
            );
            return (
              <div key={r.id} className="goal-row">
                <div className="top">
                  <b>{G.axisName(r)}</b>
                  <Select<Goal['kind']>
                    value={g.kind}
                    options={[
                      { value: 'none', label: L('No goal', '不设目标') },
                      { value: 'max', label: L('As large as possible', '越大越好') },
                      { value: 'min', label: L('As small as possible', '越小越好') },
                      { value: 'target', label: L('Close to a target', '接近目标值') },
                      { value: 'range', label: L('Within limits', '在范围内') },
                    ]}
                    onChange={(kind) => setGoal(r, { kind })}
                  />
                </div>
                {g.kind !== 'none' && (
                  <div className="fields">
                    {g.kind === 'max' && [field('low', L('unacceptable below', '低于此值不可接受'), lo), field('high', L('fully satisfied at', '达到此值即满意'), hi)]}
                    {g.kind === 'min' && [field('low', L('fully satisfied at', '达到此值即满意'), lo), field('high', L('unacceptable above', '高于此值不可接受'), hi)]}
                    {g.kind === 'target' && [field('low', L('from', '下限'), lo), field('target', L('target', '目标'), (lo + hi) / 2), field('high', L('to', '上限'), hi)]}
                    {g.kind === 'range' && [field('low', L('at least', '不低于'), NaN), field('high', L('at most', '不高于'), NaN)]}
                    <label>
                      {L('importance', '重要性')}
                      <Select value={String(g.importance)} options={['1', '2', '3', '4', '5'].map((v) => ({ value: v, label: v }))} onChange={(v) => setGoal(r, { importance: Number(v) })} />
                    </label>
                  </div>
                )}
              </div>
            );
          })}
          <h3>{L('Settings that may be used', '允许的取值')}</h3>
          <table className="factor-table">
            <thead>
              <tr>
                <th>{L('Factor', '因素')}</th>
                <th>{L('at least', '不低于')}</th>
                <th>{L('at most', '不高于')}</th>
              </tr>
            </thead>
            <tbody>
              {p.factors.map((f) => {
                const l = p.limits[f.id] ?? {};
                return (
                  <tr key={f.id}>
                    <td>{G.axisName(f)}</td>
                    {f.type === 'categorical' ? (
                      <td colSpan={2}>
                        <Select value={l.fixed === undefined ? '' : String(l.fixed)} options={[{ value: '', label: L('any', '任意') }, ...f.levels.map((v) => ({ value: String(v), label: String(v) }))]} onChange={(v) => setLimit(f.id, v ? { fixed: v } : null)} />
                      </td>
                    ) : (
                      <>
                        <td>
                          <NumberInput value={l.low ?? null} nullable placeholder={String(f.low)} onChange={(v) => { const { low: _l, ...rest } = l; setLimit(f.id, v === null ? rest : { ...rest, low: v }); }} />
                        </td>
                        <td>
                          <NumberInput value={l.high ?? null} nullable placeholder={String(f.high)} onChange={(v) => { const { high: _h, ...rest } = l; setLimit(f.id, v === null ? rest : { ...rest, high: v }); }} />
                        </td>
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="muted small">{L('Beyond the low and high settings of the experiment, predictions are guesses.', '超出试验的低、高水平，预测只是推测。')}</p>
        </div>
        <div>
          <h2>{L('Best settings', '最佳条件')}</h2>
          {opt.err && <p className="muted">{opt.err}</p>}
          {sols[0]?.desirability === 0 && <p className="error">{L('No settings meet all goals at once. This is the closest compromise; relax a limit or drop a goal.', '没有条件能同时满足所有目标。下面是最接近的折中；请放宽范围或去掉某个目标。')} {L('Not met: ', '未满足：')}{sols[0].responses.filter((q) => q.desirability === 0).map((q) => q.name).join(', ')}.</p>}
          <Notes list={warn} />
          {opt.o && opt.o.beyond.length > 0 && <p className="error">{L(`The limits for ${opt.o.beyond.join(', ')} go beyond the experiment. There the model is a guess: do not rely on it without new runs.`, `${opt.o.beyond.join('、')} 的允许范围超出了试验范围，那里的预测只是推测，不做新试验就不能依赖。`)}</p>}
          {opt.o && opt.o.free.length > 0 && <p className="muted small">{L(`The responses with a goal do not depend on ${opt.o.free.join(', ')}. If the other responses do not matter, choose the cheapest setting.`, `有目标的响应与 ${opt.o.free.join('、')} 无关。如果不在意其他响应，选最省事的取值即可。`)}</p>}
          {sol && sol.desirability > 0 && sol.responses.some((q) => { const g = p.responses.find((r) => r.id === q.id)!.goal; const i = q.prediction.pi; return g.kind === 'range' && i && ((g.high !== undefined && i[1] > g.high) || (g.low !== undefined && i[0] < g.low)); }) && <p className="error">{L('At these settings single results will often miss a limit, because the prediction sits close to it. Set a stricter limit to stay on the safe side.', '在这些条件下，单次结果常会超出限制，因为预测值紧贴界限。要留余地，请把限制设得更严。')}</p>}
          {sols[0] && card(sols[0], 0)}
          {opt.o?.bestRun && opt.o.bestRun.desirability > 0 && <p className="muted small">{L(`Best run so far: run ${opt.o.bestRun.order}${opt.o.bestRun.confirm ? ' (confirmation)' : ''} (${opt.o.bestRun.values.map((v) => `${v.name} ${v.value}`).join(', ')}), desirability ${num(opt.o.bestRun.desirability, 3)}.`, `已做试验中最好的是第 ${opt.o.bestRun.order} 次${opt.o.bestRun.confirm ? '（验证试验）' : ''}（${opt.o.bestRun.values.map((v) => `${v.name} ${v.value}`).join('，')}），满意度 ${num(opt.o.bestRun.desirability, 3)}。`)}</p>}
          {sols.length > 0 && (
            <p className="small">
              {L('Confirm before you rely on it. About 19 of 20 single results should fall within the interval above, and the mean of several closer to the prediction.', '使用之前请先验证：单次结果约有 95% 落在上面的区间内，几次的平均值应更接近预测。')}{' '}
              <button type="button" className="btn small" onClick={confirm}>
                {L('Add 4 confirmation runs', '追加 4 次验证试验')}
              </button>
            </p>
          )}
          {confirmations(p).some((c) => c.responses.length) && (
            <ul className="notes">
              {confirmations(p).filter((c) => c.responses.length).map((c, i) => (
                <li key={i} className={c.responses.some((q) => q.inside === false) ? 'warn' : ''}>
                  <span>{confirmationText({ ...p, runs: p.runs.filter((r) => r.type !== 'confirm' || c.runs.includes(r.order)) }, getLang())}</span>
                </li>
              ))}
            </ul>
          )}
          {sols.length > 1 && (
            <details open={!free && pick > 0} className="alias">
              <summary>{L(`${sols.length - 1} alternatives, nearly as good`, `${sols.length - 1} 个备选，效果相近`)}</summary>
              {sols.slice(1).map((s, i) => card(s, i + 1))}
            </details>
          )}

          <h3>{L('Try settings', '试算任意条件')}</h3>
          <div className="design-opts" style={{ marginTop: 0, alignItems: 'flex-start' }}>
            <div style={{ width: 230 }}>
              {p.factors.map((f, i) => (
                <FactorSlider key={f.id} ctx={ctx} i={i} v={x[i]} lo={f.type === 'numeric' ? Math.min(-1, p.limits[f.id]?.low !== undefined ? code(f, p.limits[f.id].low!) : -1) : 0} hi={f.type === 'numeric' ? Math.max(1, p.limits[f.id]?.high !== undefined ? code(f, p.limits[f.id].high!) : 1) : 0} onChange={(v) => setFree(x.map((q, j) => (j === i ? v : q)))} />
              ))}
            </div>
            <table className="table" style={{ width: 'auto' }}>
              <thead>
                <tr>
                  <th>{L('Response', '响应')}</th>
                  <th className="num">{L('Predicted', '预测')}</th>
                  <th className="num">{L('95% of new runs', '95% 的新试验')}</th>
                </tr>
              </thead>
              <tbody>
                {ready.map((r) => {
                  const f = fits.get(r.id);
                  const q = f ? predict(f, p.factors, x) : null;
                  return (
                    <tr key={r.id}>
                      <td>{G.axisName(r)}</td>
                      <td className="num">{q ? sig(q.mean) : '–'}</td>
                      <td className="num">{q?.pi ? `${sig(q.pi[0])} – ${sig(q.pi[1])}` : '–'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {pf && pair && nums.length > 2 && (
            <div className="query-bar" style={{ marginTop: 14 }}>
              {([0, 1] as const).map((k) => (
                <label key={k} className="inline-field">
                  {k ? L('Up', '纵轴') : L('Across', '横轴')}
                  <Select value={String(pair[k])} options={nums.filter((i) => i !== pair[1 - k]).map((i) => ({ value: String(i), label: p.factors[i].name }))} onChange={(v) => setAxes(k ? [pair[0], Number(v)] : [Number(v), pair[1]])} />
                </label>
              ))}
              <span className="muted small">{L('The other factors are held at the settings above.', '其余因素固定在上面的条件。')}</span>
            </div>
          )}
          {pf && pair && (
            <div className="figures" style={{ marginTop: 14 }}>
              <Figure title={L(`${plotResp.name}; the cross marks these settings`, `${plotResp.name}；十字为当前条件`)} name={`${p.name} optimum`} wide>
                <G.Contour p={p} f={pf} a={pair[0]} b={pair[1]} at={x} r={plotResp} mark={x} />
              </Figure>
              {hasOverlay && (
                <Figure title={L('Overlay: green where all limits are met', '叠加图：绿色区域满足所有限制')} name={`${p.name} overlay`} wide>
                  <G.Overlay p={p} fits={fits} a={pair[0]} b={pair[1]} at={x} mark={x} />
                </Figure>
              )}
            </div>
          )}
          {pf && pair && hasOverlay && <p className="muted small">{L('Dark green: 95% of single runs also stay within the limits. Light green: only the average does. Grey: a limit is missed.', '深绿：95% 的单次试验也在限制之内；浅绿：只有平均值满足；灰色：有限制未满足。')}</p>}
          {pf && pair && !hasOverlay && <p className="muted small">{L('Enter limits for the responses (for example “at least 45”) to see the region where all of them are met.', '给响应填上界限（例如“不低于 45”），就能看到同时满足所有限制的区域。')}</p>}
          {room.length > 0 && (
            <table className="table" style={{ width: 'auto', marginTop: 10 }}>
              <thead>
                <tr>
                  <th>{L('Room to move, the others kept', '可变动的范围（其余不变）')}</th>
                  <th className="num">{L('limits met on average', '平均值满足限制')}</th>
                  <th className="num">{L('also by 95% of single runs', '95% 的单次试验也满足')}</th>
                </tr>
              </thead>
              <tbody>
                {room.map((q) => (
                  <tr key={q.factor}>
                    <td>{q.unit ? `${q.factor} (${q.unit})` : q.factor}</td>
                    <td className="num">{`${sig(q.average[0])} – ${sig(q.average[1])}`}</td>
                    <td className="num">{q.safe ? `${sig(q.safe[0])} – ${sig(q.safe[1])}` : '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {ready.map((r) => {
            const f = fits.get(r.id);
            const c = f ? canonical(f, p.factors) : null;
            if (!c || c.kind === 'ridge') return null;
            const where = p.factors.map((q, i) => `${q.name} ${sig(c.actual[i])}${q.unit ? ' ' + q.unit : ''}`).join(', ');
            return (
              <p key={r.id} className="muted small">
                {L(`${r.name}: the fitted surface has a ${c.kind === 'saddle' ? 'saddle point (neither highest nor lowest)' : c.kind} at ${where}${c.inside ? '' : ', outside the region studied'}.`, `${r.name}：拟合曲面在 ${where} 处为${c.kind === 'saddle' ? '鞍点（既非最高也非最低）' : c.kind === 'maximum' ? '最大值点' : '最小值点'}${c.inside ? '' : '，在试验范围之外'}。`)}
              </p>
            );
          })}
        </div>
      </div>
    </div>
  );
}
