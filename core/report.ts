// Results as text and tables for a paper, in English or Chinese, and an R script that repeats the analysis.
import { APP_VERSION, type Project, type Response } from './model.ts';
import { actualEquation, confounding, defaultModel, fitResponse, fitTerms, prepare, lenth, termsOf, type Fit } from './regress.ts';
import { canonical, confirmations, goalLimits, optimize, rangeAnalysis } from './analysis.ts';
import { designInfo, foldKind } from './plan.ts';
import { power } from './power.ts';
import { ARRAYS, modelTerms } from './design.ts';
import { LETTERS, order, termId, termName, type Term } from './terms.ts';

export type Lang = 'en' | 'zh';
export interface Table {
  title: string;
  rows: string[][];
  note?: string;
  /** Short name for an Excel sheet */
  sheet?: string;
}

export const num = (v: number | null | undefined, d = 3) => (v === null || v === undefined || !Number.isFinite(v) ? '–' : (v < 0 && Number(Math.abs(v).toFixed(d)) !== 0 ? '−' : '') + Math.abs(v).toFixed(d));
/** About `s` significant digits without exponents for everyday sizes. */
export const sig = (v: number | null | undefined, s = 4): string => {
  if (v === null || v === undefined || !Number.isFinite(v)) return '–';
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a >= 1e7 || a < 1e-5) return `${v < 0 ? '−' : ''}${a.toExponential(s - 1).replace('e+', '×10^').replace('e-', '×10^−')}`;
  const d = Math.max(0, Math.min(8, s - 1 - Math.floor(Math.log10(a))));
  return (v < 0 && Number(a.toFixed(d)) !== 0 ? '−' : '') + a.toFixed(d);
};
export const setting = (v: number | string) => (typeof v === 'number' ? String(Number(v.toPrecision(6))) : v);
export const pText = (p: number | null | undefined) => (p === null || p === undefined ? '–' : p < 0.0001 ? '< 0.0001' : p.toFixed(4));
const pEq = (p: number | null) => (p === null ? '' : p < 0.0001 ? 'p < 0.0001' : `p = ${p < 0.001 ? p.toFixed(4) : p.toFixed(3)}`);
const unit = (r: { name: string; unit: string }) => (r.unit ? `${r.name} (${r.unit})` : r.name);

/** A two-level design that was extended later */
const axial = (p: Project, zh: boolean) => (p.runs.some((r) => r.type === 'axial') ? (zh ? '（已追加轴点）' : ' extended with axial runs') : '');

export function designName(p: Project, lang: Lang): string {
  const zh = lang === 'zh';
  const d = p.design;
  const k = p.factors.length;
  if (!d) return zh ? '尚未设计' : 'No design yet';
  switch (d.kind) {
    case 'full':
      return (zh ? '全因子设计' : 'Full factorial') + axial(p, zh);
    case 'fractional':
      return zh ? `二水平部分析因设计（2^(${k}−${k - Math.log2(d.runs ?? 1 << k)})）${axial(p, zh)}` : `Two-level fractional factorial, 2^(${k}−${k - Math.log2(d.runs ?? 1 << k)})${axial(p, zh)}`;
    case 'pb':
      return zh ? 'Plackett–Burman 设计' : 'Plackett–Burman design';
    case 'ccd':
      return zh ? `中心复合设计（${d.alpha === 'face' ? '面心' : d.alpha === 'practical' ? '实用 α' : '可旋转'}）` : `Central composite design (${d.alpha === 'face' ? 'face-centred' : d.alpha === 'practical' ? 'practical α' : 'rotatable'})`;
    case 'bbd':
      return zh ? 'Box–Behnken 设计' : 'Box–Behnken design';
    case 'array': {
      const id = d.array ?? ARRAYS.find((a) => a.runs === p.runs.length / (d.replicates ?? 1))?.id ?? '';
      return zh ? `正交试验设计 ${id}` : `Orthogonal array ${id}`;
    }
    case 'optimal':
      return zh ? 'D-最优设计' : 'D-optimal design';
    case 'custom':
      return zh ? '导入的试验数据' : 'Imported runs';
  }
}

export function factorTable(p: Project, lang: Lang): Table {
  const zh = lang === 'zh';
  return {
    title: zh ? '因素与水平' : 'Factors and settings',
    rows: [
      ['', zh ? '因素' : 'Factor', zh ? '单位' : 'Unit', zh ? '低（−1）' : 'Low (−1)', zh ? '高（+1）' : 'High (+1)', zh ? '水平' : 'Settings'],
      ...p.factors.map((f, i) => [LETTERS[i], f.name, f.unit, f.type === 'numeric' ? setting(f.low) : '', f.type === 'numeric' ? setting(f.high) : '', f.levels.map(setting).join(', ')]),
    ],
  };
}

/** `note`: an empty column for remarks in the laboratory. */
export function runTable(p: Project, lang: Lang, o: { note?: boolean } = {}): Table {
  const zh = lang === 'zh';
  // As many decimals as the most exact value of each response
  const dec = p.responses.map((q) => { const v = Object.values(q.values).filter((x): x is number => typeof x === 'number'); return v.some((x) => /e/.test(String(x))) ? null : Math.min(6, Math.max(0, ...v.map((x) => String(x).split('.')[1]?.length ?? 0))); });
  const blocks = new Set(p.runs.map((r) => r.block)).size > 1;
  return {
    title: zh ? '试验方案与结果' : 'Runs and results',
    rows: [
      [zh ? '试验次序' : 'Run', zh ? '标准序' : 'Std', ...(blocks ? [zh ? '区组' : 'Block'] : []), ...p.factors.map(unit), ...p.responses.map(unit), ...(o.note ? [zh ? '备注' : 'Note'] : [])],
      ...[...p.runs].sort((a, b) => a.order - b.order).map((r) => [String(r.order) + (r.excluded ? (zh ? '（剔除）' : ' (excluded)') : r.type === 'confirm' ? (zh ? '（验证）' : ' (confirmation)') : ''), String(r.std), ...(blocks ? [String(r.block + 1)] : []), ...p.factors.map((f) => setting(r.x[f.id])), ...p.responses.map((q) => { const v = q.values[r.id]; return v === null || v === undefined ? '' : dec[p.responses.indexOf(q)] === null ? String(v) : v.toFixed(dec[p.responses.indexOf(q)]!); }), ...(o.note ? [''] : [])]),
    ],
    ...(p.runs.some((r) => r.excluded || r.note) ? { note: [...p.runs].sort((a, b) => a.order - b.order).filter((r) => r.excluded || r.note).map((r) => `${zh ? `第 ${r.order} 次` : `Run ${r.order}`}${r.excluded ? (zh ? '已剔除' : ' left out') : ''}: ${r.note || (zh ? '未注明原因' : 'no reason given')}`).join(zh ? '；' : '; ') } : {}),
  };
}

const ROWS: Record<string, [string, string]> = { block: ['Block', '区组'], model: ['Model', '模型'], residual: ['Residual', '残差'], lof: ['  Lack of fit', '  失拟项'], pure: ['  Pure error', '  纯误差'], total: ['Total', '总和'], curvature: ['Curvature (centre points)', '弯曲（中心点）'] };
export function anovaTable(p: Project, r: Response, f: Fit, lang: Lang): Table {
  const zh = lang === 'zh';
  const label = (k: string, l: string) => {
    if (ROWS[k]) return ROWS[k][zh ? 1 : 0];
    const t = f.terms.find((x) => termId(x) === k);
    return t && order(t) === 1 ? `${l}: ${p.factors[t.findIndex((e) => e)].name}` : l;
  };
  return {
    title: zh ? `方差分析：${r.name}` : `Analysis of variance: ${r.name}`,
    sheet: zh ? '方差分析' : 'ANOVA',
    rows: [[zh ? '来源' : 'Source', zh ? '平方和' : 'Sum of squares', zh ? '自由度' : 'df', zh ? '均方' : 'Mean square', 'F', 'p'], ...f.anova.map((a) => [label(a.key, a.label), sig(a.ss, 5), String(a.df), a.ms === null ? '' : sig(a.ms, 5), a.f === null ? '' : num(a.f, 2), a.p === null ? '' : pText(a.p)])],
    note: [zh ? '偏平方和（III 型）。' : 'Partial (type III) sums of squares.', f.transform !== 'none' ? (zh ? `响应经 ${f.transform} 变换。` : `Response transformed: ${f.transform}.`) : '', f.dropped.length ? (zh ? `无法估计、已略去：${f.dropped.map(termName).join('、')}。` : `Not estimable with this design, left out: ${f.dropped.map(termName).join(', ')}.`) : ''].filter(Boolean).join(' '),
  };
}

export function fitTable(f: Fit, lang: Lang): Table {
  const zh = lang === 'zh';
  return {
    title: zh ? '拟合统计量' : 'Fit statistics',
    rows: [
      ['R²', zh ? '调整 R²' : 'Adjusted R²', zh ? '预测 R²' : 'Predicted R²', zh ? '标准差' : 'Std. dev.', zh ? '均值' : 'Mean', 'C.V. %', zh ? '精密度' : 'Adeq. precision', 'PRESS'],
      [num(f.r2, 4), num(f.r2adj, 4), num(f.r2pred, 4), sig(f.sd), sig(f.mean), num(f.cv, 2), num(f.adeqPrecision, 2), sig(f.press)],
    ],
  };
}

/** What +1 and −1 mean for categories. */
export function codingNote(p: Project, f: Fit, lang: Lang): string {
  const zh = lang === 'zh';
  return p.factors
    .map((x, i) => ({ x, i }))
    .filter(({ x, i }) => x.type === 'categorical' && f.terms.some((t) => t[i]))
    .map(({ x, i }) => (x.levels.length === 2 ? `${LETTERS[i]}: +1 = ${x.levels[0]}, −1 = ${x.levels[1]}` : `${x.levels.slice(0, -1).map((l, j) => `${LETTERS[i]}[${j + 1}] = ${l}`).join(', ')}${zh ? `；${x.levels.at(-1)} 为其余之和的相反数` : `; ${x.levels.at(-1)} is minus their sum`}`))
    .join(zh ? '。' : '. ');
}

export function coefTable(p: Project, f: Fit, lang: Lang): Table {
  const zh = lang === 'zh';
  const cats = p.factors.filter((x, i) => x.type === 'categorical' && f.terms.some((t) => t[i]));
  return {
    title: zh ? '编码系数' : 'Coefficients in coded units',
    sheet: zh ? '编码系数' : 'Coefficients',
    rows: [[zh ? '项' : 'Term', zh ? '估计值' : 'Estimate', 'SE', '95% CI', 'p', 'VIF'], ...f.coefs.map((c) => [zh && c.term === '1' ? '截距' : zh && c.term === 'curvature' ? '弯曲' : c.label, sig(c.est), sig(c.se, 3), c.lo === null ? '–' : `[${sig(c.lo)}, ${sig(c.hi)}]`, pText(c.p), c.vif === null ? '' : num(c.vif, 2)])],
    ...(cats.length ? { note: codingNote(p, f, lang) } : {}),
  };
}

/** y = … with letters (coded) or names (real units). */
export function equations(p: Project, r: Response, f: Fit): { coded: string; actual: { when: string; text: string }[] } {
  const lhs = f.transform === 'none' ? r.name : { sqrt: `√(${r.name})`, ln: `ln(${r.name})`, log10: `log10(${r.name})`, inverse: `1/(${r.name})`, square: `(${r.name})²` }[f.transform];
  const join = (l: { c: number; n: string }[], s: number) => l.map((x, i) => `${i ? (x.c < 0 ? ' − ' : ' + ') : x.c < 0 ? '−' : ''}${sig(Math.abs(x.c), s)}${x.n ? ` ${x.n}` : ''}`).join('');
  const coded = `${lhs} = ${join(f.coefs.filter((c) => c.term !== 'block' && c.term !== 'curvature').map((c) => ({ c: c.est, n: c.term === '1' ? '' : c.label })), 4)}`;
  const name = (t: Term) => t.map((e, i) => (e ? `${/^[\p{L}\p{N}_]+$/u.test(p.factors[i].name) ? p.factors[i].name : `[${p.factors[i].name}]`}${e === 2 ? '²' : e === 3 ? '³' : ''}` : '')).filter(Boolean).join('·');
  return { coded, actual: actualEquation(f, p.factors).map((a) => ({ when: a.when, text: `${lhs} = ${join(a.terms.map((x) => ({ c: x.coef, n: order(x.term) ? name(x.term) : '' })), 6)}` })) };
}

export interface Advice {
  level: 'warn' | 'info';
  code: string;
  en: string;
  zh: string;
}
/** What to notice about a fitted model, in plain words. */
export function advice(p: Project, r: Response, f: Fit): Advice[] {
  const out: Advice[] = [];
  const add = (level: Advice['level'], code: string, en: string, zh: string) => out.push({ level, code, en, zh });
  const model = f.anova.find((a) => a.key === 'model');
  const outl = f.runs.filter((x) => x.rstudent !== null && Math.abs(x.rstudent) > 3.5);
  // First, because a wrong value can cause most of the other warnings
  if (outl.length && f.dfResidual >= 4) add('warn', 'outlier', `Run ${outl.map((x) => x.order).join(', ')} is far from what the model predicts (externally studentised residual above 3.5). Check the record first: a wrong value spoils everything below. Leave it out only with a reason.`, `第 ${outl.map((x) => x.order).join('、')} 次试验与模型预测相差很大（外部学生化残差超过 3.5）。请先核对记录：一个错误的值会影响下面所有结果。只有有理由时才剔除。`);
  // Axial runs suit a few numeric factors; otherwise go on with those that matter
  const next = p.factors.length <= 4 && p.factors.every((x) => x.type === 'numeric') ? { en: 'Add axial runs (Runs and results → Add runs) to find out which factor is responsible and where the optimum lies.', zh: '请追加轴点（“试验与结果”→“追加试验”），才能知道是哪个因素造成的、最佳点在哪里。' } : { en: 'To find the optimum, make a new experiment with the two to four factors that matter and choose “The best settings”.', zh: '要找最佳条件，请用重要的两到四个因素新建一个试验，并选择“最佳条件（响应面）”。' };
  if (f.curvature && f.curvature.p !== null && f.curvature.p < 0.05) add('warn', 'curvature', `The response is curved: the centre points average ${sig(Math.abs(f.curvature.est), 3)} ${f.curvature.est > 0 ? 'above' : 'below'} what a two-level model expects (p ${pText(f.curvature.p).startsWith('<') ? pText(f.curvature.p) : `= ${pText(f.curvature.p)}`}). The tests of the factors allow for this, but predictions between the settings do not. ${next.en}`, `响应是弯曲的：中心点的平均值比二水平模型预期的${f.curvature.est > 0 ? '高' : '低'} ${sig(Math.abs(f.curvature.est), 3)}（p ${pText(f.curvature.p).startsWith('<') ? pText(f.curvature.p) : `= ${pText(f.curvature.p)}`}）。各因素的检验已考虑这一点，但中间水平的预测不可靠。${next.zh}`);
  if (f.dfResidual === 0) add('warn', 'saturated', 'The model uses every run, so nothing is left to estimate error: there are no p values. Usual ways out: move the factor or term with the smallest sum of squares into the error (and say so), or repeat some runs.', '模型用完了所有试验，没有剩余自由度估计误差，因此没有 p 值。常用做法：把平方和最小的因素或项并入误差（并在文中说明），或重复部分试验。');
  else if (f.dfResidual < 3) add('warn', 'fewdf', `Only ${f.dfResidual} degree${f.dfResidual > 1 ? 's' : ''} of freedom for error: the tests have little power.`, `误差自由度只有 ${f.dfResidual}，检验的把握度很低。`);
  if (model?.p !== null && model && model.p! >= 0.05) {
    if (f.dfResidual < 4) add('warn', 'model', `The model is not significant, but with ${f.dfResidual} degree${f.dfResidual > 1 ? 's' : ''} of freedom for error the test can hardly show anything. Remove the smallest terms, then look again.`, `模型不显著，但误差自由度只有 ${f.dfResidual}，这个检验几乎说明不了什么。请先删去最小的几项再看。`);
    else add('warn', 'model', 'The model is not significant: these factors do not explain the results better than chance.', '模型不显著：这些因素对结果的解释并不比偶然更好。');
  }
  if (f.lofP !== null && f.lofP < 0.05) add('warn', 'lof', 'Lack of fit is significant: the model misses part of the pattern. Consider a higher-order model, a transformation, or a typing error in the results.', '失拟项显著：模型没有抓住部分规律。可以考虑更高阶的模型、变换响应，或检查数据是否录错。');
  if (f.terms.length && f.r2pred !== null && f.r2adj !== null && f.r2adj - f.r2pred > 0.2) add('warn', 'pred', `Predicted R² (${num(f.r2pred, 2)}) is much lower than adjusted R² (${num(f.r2adj, 2)}): the model may be over-fitted. Remove terms that are not significant, or look for an outlier.`, `预测 R²（${num(f.r2pred, 2)}）远低于调整 R²（${num(f.r2adj, 2)}）：模型可能过拟合。请删去不显著的项，或检查异常值。`);
  if (f.adeqPrecision !== null && f.adeqPrecision < 4) add('warn', 'precision', 'Adequate precision is below 4: the signal is too weak compared with the noise to use the model for predictions.', '精密度低于 4：信号相对噪声太弱，不适合用模型做预测。');
  // A main effect stays while its interaction or square is in the model
  const held = (key: string) => { const t = f.terms.find((x) => termId(x) === key); return !!t && f.terms.some((u) => u !== t && t.every((e, i) => e <= u[i])); };
  const drop = f.anova.filter((a) => a.p !== null && a.p > 0.1 && !ROWS[a.key] && !held(a.key));
  if (drop.length && f.dfResidual > 0 && f.terms.length > 2) add('info', 'reduce', `Not significant (p > 0.1): ${drop.map((a) => a.label).join(', ')}. The model can be reduced.`, `不显著（p > 0.1）：${drop.map((a) => a.label).join('、')}。可以精简模型。`);
  const sq = f.dropped.filter((t) => t.some((e) => e > 1));
  if (f.curvature && sq.length) add('info', 'squares', `${sq.map(termName).join(', ')} cannot be told apart with two settings and centre points: one test of curvature is all these runs allow.`, `只有两个水平加中心点时，${sq.map(termName).join('、')} 无法区分，只能对弯曲做一个总的检验。`);
  else if (f.dropped.length) add('info', 'alias', `This design cannot separate ${f.dropped.slice(0, 8).map(termName).join(', ')}${f.dropped.length > 8 ? ', …' : ''} from other terms, so they were left out.`, `这个设计无法把 ${f.dropped.slice(0, 8).map(termName).join('、')}${f.dropped.length > 8 ? ' 等' : ''} 与其他项区分开，已略去。`);
  const conf = confounded(p, f);
  if (conf.length) add('info', 'confounded', `These runs cannot tell apart: ${conf.slice(0, 8).join('; ')}${conf.length > 8 ? ` and ${conf.length - 8} more groups` : ''}. A significant one may be any of them; subject knowledge or more runs must decide (Add runs → fold-over on one of these factors).`, `这些试验分不开以下效应：${conf.slice(0, 8).join('；')}${conf.length > 8 ? ` 等 ${conf.length} 组` : ''}。显著的可能是其中任何一个，要靠专业知识，或追加试验来判断（“追加试验”→对其中一个因素折叠）。`);
  const miss = p.runs.filter((x) => !x.excluded && x.type !== 'confirm' && typeof r.values[x.id] !== 'number').length;
  if (miss) add('info', 'missing', `${miss} run${miss > 1 ? 's have' : ' has'} no result for ${r.name} and ${miss > 1 ? 'are' : 'is'} not used.`, `有 ${miss} 次试验没有 ${r.name} 的结果，未使用。`);
  return out;
}

/** Terms of the model that other main effects or two-factor interactions copy exactly, as "AB = CE = FG". */
export function confounded(p: Project, f: Fit): string[] {
  const m = confounding(p);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of f.terms) {
    const id = termId(t);
    const w = m.get(id);
    if (!w || seen.has(id)) continue;
    [id, ...w].forEach((x) => seen.add(x));
    out.push([id, ...w].join(' = '));
  }
  return out;
}

const REDUCED = { p: ['by backward elimination', '用逐步向后剔除法'], aicc: ['by backward elimination on AICc', '按 AICc 逐步向后剔除'] } as const;

/** What was done: factors, design, runs used. Only says what the project knows. */
export function methodsText(p: Project, lang: Lang): string {
  const zh = lang === 'zh';
  const out: string[] = [];
  const base = p.runs.filter((x) => x.type !== 'confirm');
  const n = base.length;
  const cp = base.filter((x) => x.type === 'center').length;
  const nb = new Set(base.map((x) => x.block)).size;
  const custom = !p.design || p.design.kind === 'custom';
  const fl = p.factors.map((x, i) => `${LETTERS[i]} ${x.name}${x.type === 'numeric' ? (zh ? `（${setting(x.low)}–${setting(x.high)}${x.unit ? ` ${x.unit}` : ''}）` : ` (${setting(x.low)}–${setting(x.high)}${x.unit ? ` ${x.unit}` : ''})`) : zh ? `（${x.levels.join('、')}${x.unit ? ` ${x.unit}` : ''}）` : ` (${x.levels.join(', ')}${x.unit ? ` ${x.unit}` : ''})`}`).join(zh ? '、' : '; ');
  if (custom) {
    out.push(zh ? `分析了 ${n} 次试验，考察 ${p.factors.length} 个因素：${fl}。【请补充：采用了什么试验设计、试验次序是否随机。】` : `The data are ${n} runs with ${p.factors.length} factors: ${fl}. [Add: which design was used, and whether the runs were done in random order.]`);
  } else {
    const dn = designName(p, lang);
    const lower = /^(Box|Plackett|D-)/.test(dn) ? dn : dn[0].toLowerCase() + dn.slice(1);
    const art = /^[aeiou]/i.test(lower) ? 'An' : 'A';
    const res = p.design!.kind === 'fractional' ? designInfo(p, '2fi') : null;
    const roman = res?.resolution ? (['', '', '', 'III', 'IV', 'V', 'VI', 'VII'][res.resolution] ?? String(res.resolution)) : '';
    out.push(
      zh
        ? `采用${dn}${res?.resolution ? `（分辨度 ${roman}，生成元 ${res.generators!.join('、')}）` : ''}考察 ${p.factors.length} 个因素：${fl}，共 ${n} 次试验${cp ? `，其中中心点 ${cp} 次` : ''}${nb > 1 ? `，分 ${nb} 个区组` : ''}。试验次序由软件随机给出。`
        : `${art} ${lower}${res?.resolution ? ` of resolution ${roman} (generators ${res.generators!.join(', ')})` : ''} with ${n} runs${cp ? `, ${cp} of them at the centre,` : ''}${nb > 1 ? ` in ${nb} blocks` : ''} was used to study ${p.factors.length} factors: ${fl}. The run order was randomised${nb > 1 ? ' within blocks' : ''}.`,
    );
  }
  if (p.constants) out.push(zh ? `其余条件保持不变：${p.constants.replace(/[。.]$/, '')}。` : `Held constant: ${p.constants.replace(/\.$/, '')}.`);
  if (p.power && !custom) {
    try {
      const w = power(p.factors, base.filter((x) => x.block === 0 || nb === (p.design?.blocks ?? 1)), defaultModel(p), p.power.signal / p.power.noise, { alpha: p.alphaLevel })?.worst.find((x) => x.kind === 'main');
      const q = w && (p.responses.find((x) => x.id === p.power!.response) ?? p.responses[0]);
      const pc = !w ? '' : w.power > 0.995 ? (zh ? '99% 以上' : 'more than 99%') : `${Math.round(w.power * 100)}%`;
      if (q) out.push(zh ? `按 ${q.name} 重复试验标准差 ${p.power.noise}${q.unit ? ` ${q.unit}` : ''} 估计，该设计有 ${pc} 的功效发现 ${q.name} ${p.power.signal}${q.unit ? ` ${q.unit}` : ''} 的主效应（α = ${p.alphaLevel}）。` : `Assuming a standard deviation of ${p.power.noise}${q.unit ? ` ${q.unit}` : ''} between repeats, the design had ${pc} power to detect a main effect of ${p.power.signal}${q.unit ? ` ${q.unit}` : ''} on ${q.name} (α = ${p.alphaLevel}).`);
    } catch {
      /* a design without error degrees of freedom has no power to report */
    }
  }
  const screen = ['full', 'fractional', 'pb'].includes(p.design?.kind ?? '');
  if (screen && base.some((x) => x.type === 'axial')) out.push(zh ? '随后追加了轴点和中心点（作为新的区组），用来估计弯曲。' : 'Axial and centre runs were added afterwards, as a further block, to estimate curvature.');
  const fold = p.design?.kind !== 'full' && screen && (p.design?.replicates ?? 1) === 1 ? foldKind({ ...p, runs: base }) : null;
  if (fold === 'all') out.push(zh ? '随后追加了折叠试验（所有因素反号，作为新的区组），使主效应与二因素交互分开。' : 'A fold-over (all factors reversed) was added afterwards, as a further block, to separate main effects from two-factor interactions.');
  else if (fold === 'repeat') out.push(zh ? '随后把这些试验重复了一遍，作为新的区组。' : 'The runs were later repeated once, as a further block.');
  else if (typeof fold === 'number') out.push(zh ? `随后追加了对因素 ${LETTERS[fold]} 的折叠试验（作为新的区组），使含 ${LETTERS[fold]} 的二因素交互与其他交互分开。` : `A fold-over on factor ${LETTERS[fold]} was added afterwards, as a further block, to separate the two-factor interactions of ${LETTERS[fold]} from the others.`);
  const ex = base.filter((x) => x.excluded).sort((a, b) => a.order - b.order);
  if (ex.length) out.push(zh ? `剔除了 ${ex.map((x) => `第 ${x.order} 次试验（${x.note || '【请注明原因】'}）`).join('、')}。` : `${ex.map((x) => `Run ${x.order} was left out (${x.note || '[give the reason]'})`).join('; ')}.`);
  out.push(zh ? `使用 DOEsmith ${APP_VERSION} 以最小二乘法拟合模型。` : `Models were fitted by least squares in DOEsmith ${APP_VERSION}.`);
  return out.join(zh ? '' : ' ');
}

export function resultText(p: Project, r: Response, lang: Lang): string {
  const zh = lang === 'zh';
  const f = fitResponse(p, r);
  const out: string[] = [];
  const m = f.anova.find((a) => a.key === 'model');
  const eq = equations(p, r, f);
  const used = p.runs.filter((x) => !x.excluded && x.type !== 'confirm').length;
  if (f.n < used) out.push(zh ? `${r.name} 有 ${used - f.n} 次试验缺少结果，用其余 ${f.n} 次拟合。` : `${r.name} was missing for ${used - f.n} run${used - f.n > 1 ? 's' : ''}; the other ${f.n} were used.`);
  // How the model came to have these terms
  const kind = defaultModel(p);
  // Terms the runs cannot estimate were never in the model, so they were not removed either
  let full = modelTerms(p.factors, kind);
  try {
    const d = prepare(p, r);
    full = fitTerms({ ...d, terms: full, transform: r.transform }).terms;
  } catch {
    /* keep the full list */
  }
  const has = new Set(f.terms.map(termId));
  const gone = full.filter((t) => !has.has(termId(t)) && !f.dropped.some((d) => termId(d) === termId(t)));
  const kn = { linear: ['main-effects', '主效应'], '2fi': ['two-factor interaction', '二因素交互'], quadratic: ['quadratic', '二次'] }[kind];
  if (gone.length && f.terms.length) {
    const sel = r.selection;
    const how = sel ? `${REDUCED[sel.how][zh ? 1 : 0]}${sel.how === 'p' ? (zh ? `（p > ${sel.alpha ?? 0.1} 的项剔除，保留层级）` : ` (terms with p > ${sel.alpha ?? 0.1} removed, hierarchy kept)`) : zh ? '（保留层级）' : ' (hierarchy kept)'}` : '';
    out.push(zh ? `${r.name} 的完整${kn[1]}模型${how}精简，去掉了 ${gone.map(termName).join('、')}，其变异并入误差。` : `For ${r.name}, the full ${kn[0]} model was reduced${how ? ` ${how}` : ''}; ${gone.map(termName).join(', ')} ${gone.length > 1 ? 'were' : 'was'} removed and pooled into the error.`);
  }
  if (f.transform !== 'none') out.push(zh ? `响应经 ${f.transform} 变换后分析。` : `The response was analysed after a ${f.transform} transformation.`);
  if (m?.f !== null && m) {
    const lof = f.anova.find((a) => a.key === 'lof');
    out.push(
      zh
        ? `${r.name} 的模型${m.p! < 0.05 ? '显著' : '不显著'}（F(${m.df}, ${f.dfResidual}) = ${num(m.f, 2)}，${pEq(m.p)}），R² = ${num(f.r2, 3)}，调整 R² = ${num(f.r2adj, 3)}${f.r2pred !== null ? `，预测 R² = ${num(f.r2pred, 3)}` : ''}${f.lofP !== null && lof ? `；失拟项${f.lofP < 0.05 ? '显著' : '不显著'}（F(${lof.df}, ${f.dfPure}) = ${num(lof.f, 2)}，${pEq(f.lofP)}）` : ''}。`
        : `The model for ${r.name} was ${m.p! < 0.05 ? 'significant' : 'not significant'}, F(${m.df}, ${f.dfResidual}) = ${num(m.f, 2)}, ${pEq(m.p)}, with R² = ${num(f.r2, 3)}, adjusted R² = ${num(f.r2adj, 3)}${f.r2pred !== null ? ` and predicted R² = ${num(f.r2pred, 3)}` : ''}${f.lofP !== null && lof ? `; lack of fit was ${f.lofP < 0.05 ? 'significant' : 'not significant'}, F(${lof.df}, ${f.dfPure}) = ${num(lof.f, 2)}, ${pEq(f.lofP)}` : ''}.`,
    );
    const sg = f.anova.filter((a) => !ROWS[a.key] && a.p !== null && a.p < p.alphaLevel).sort((a, b) => b.f! - a.f!);
    if (sg.length) out.push(zh ? `显著的项（α = ${p.alphaLevel}，按 F 值从大到小）：${sg.map((a) => `${a.label}（${pEq(a.p)}）`).join('、')}。` : `Significant terms (α = ${p.alphaLevel}, by F): ${sg.map((a) => `${a.label} (${pEq(a.p)})`).join(', ')}.`);
  } else {
    const l = lenth(f, p.factors);
    if (l) out.push(zh ? `没有误差自由度，按 Lenth 法判断（误差界 ${sig(l.me, 3)}），突出的效应有：${l.rows.filter((x) => x.significant).map((x) => `${x.label}（${sig(x.effect, 3)}）`).join('、') || '无'}。` : `There were no degrees of freedom for error; by Lenth's method (margin of error ${sig(l.me, 3)}) the effects that stood out were ${l.rows.filter((x) => x.significant).map((x) => `${x.label} (${sig(x.effect, 3)})`).join(', ') || 'none'}.`);
  }
  if (f.curvature && f.curvature.p !== null) {
    const a = f.anova.find((x) => x.key === 'curvature')!;
    out.push(zh ? `中心点检验显示弯曲${a.p! < 0.05 ? '显著' : '不显著'}（F(1, ${f.dfResidual}) = ${num(a.f, 2)}，${pEq(a.p)}）${a.p! < 0.05 ? '，因此这个模型只适合判断因素的作用，不适合预测中间水平' : ''}。` : `The centre points showed ${a.p! < 0.05 ? 'significant' : 'no significant'} curvature, F(1, ${f.dfResidual}) = ${num(a.f, 2)}, ${pEq(a.p)}${a.p! < 0.05 ? '; the model therefore serves to judge the factors, not to predict settings in between' : ''}.`);
  }
  const conf = confounded(p, f);
  if (conf.length) out.push(zh ? `这个设计中以下效应互相混杂、无法区分：${conf.join('；')}。` : `In this design the following effects are confounded and cannot be told apart: ${conf.join('; ')}.`);
  out.push(zh ? `编码方程：${eq.coded}。${codingNote(p, f, lang) ? `其中 ${codingNote(p, f, lang)}。` : ''}` : `In coded units, ${eq.coded}.${codingNote(p, f, lang) ? ` (${codingNote(p, f, lang)}.)` : ''}`);
  const c = canonical(f, p.factors);
  if (c && (c.kind === 'maximum' || c.kind === 'minimum')) out.push(zh ? `拟合曲面的${c.kind === 'maximum' ? '最大值' : '最小值'}点为 ${p.factors.map((x, i) => `${x.name} = ${sig(c.actual[i])}${x.unit ? ` ${x.unit}` : ''}`).join('，')}，预测值 ${sig(c.value)}${r.unit ? ` ${r.unit}` : ''}${c.inside ? '' : '；该点在试验范围之外，只能作为方向参考'}。` : `The fitted surface has a ${c.kind} at ${p.factors.map((x, i) => `${x.name} = ${sig(c.actual[i])}${x.unit ? ` ${x.unit}` : ''}`).join(', ')}, with a predicted value of ${sig(c.value)}${r.unit ? ` ${r.unit}` : ''}${c.inside ? '' : '; this point lies outside the region studied and only shows a direction'}.`);
  return out.join(zh ? '' : ' ');
}

export function confirmationText(p: Project, lang: Lang): string {
  const zh = lang === 'zh';
  return confirmations(p)
    .filter((c) => c.responses.length)
    .map((c) => {
      const at = Object.entries(c.settings).map(([k, v]) => `${k} ${setting(v)}`).join(zh ? '，' : ', ');
      const rs = c.responses.map((q) => (zh ? `${q.name} 平均 ${sig(q.mean)}，预测 ${sig(q.predicted)}${q.interval ? `，${q.values.length} 次平均的 95% 预测区间 ${sig(q.interval[0])}–${sig(q.interval[1])}，${q.inside ? '相符' : '不相符'}` : ''}` : `${q.name} averaged ${sig(q.mean)} against a prediction of ${sig(q.predicted)}${q.interval ? ` (95% prediction interval for the mean of ${q.values.length}: ${sig(q.interval[0])} to ${sig(q.interval[1])}), ${q.inside ? 'in agreement' : 'not in agreement'}` : ''}`));
      // Single runs scatter more than their mean; about one in twenty lies outside its interval by chance
      const single = c.responses.filter((q) => q.single && q.within < q.values.length).map((q) => (zh ? `${q.name} 有 ${q.values.length - q.within} 次单次结果超出单次试验的区间 ${sig(q.single![0])}–${sig(q.single![1])}` : `${q.values.length - q.within} of ${q.values.length} single results for ${q.name} lay outside the interval for single runs (${sig(q.single![0])} to ${sig(q.single![1])})`));
      const lim = c.responses.filter((q) => q.meet !== null);
      const met = lim.length ? (lim.every((q) => q.meet === q.values.length) ? (zh ? '所有验证试验都满足设定的限制。' : ' All confirmation runs met the limits set.') : zh ? `设定的限制：${lim.map((q) => `${q.name} ${q.meet}/${q.values.length} 次满足`).join('，')}。` : ` Limits met: ${lim.map((q) => `${q.name} in ${q.meet} of ${q.values.length} runs`).join(', ')}.`) : '';
      return zh ? `在 ${at} 条件下做了 ${c.runs.length} 次验证试验：${rs.join('；')}。${single.length ? `${single.join('；')}。` : ''}${met}` : `${c.runs.length} confirmation run${c.runs.length > 1 ? 's' : ''} at ${at}: ${rs.join('; ')}.${single.length ? ` ${single.join('; ')}.` : ''}${met}`;
    })
    .join(zh ? '' : ' ');
}

export function reportText(p: Project, r: Response, lang: Lang): string {
  const c = confirmationText(p, lang);
  return [methodsText(p, lang), resultText(p, r, lang), ...(c ? [c] : [])].join(lang === 'zh' ? '' : ' ');
}

/** The goals and permitted settings behind the suggested settings. */
export function goalsText(p: Project, lang: Lang): string {
  const zh = lang === 'zh';
  const goals = p.responses.filter((r) => r.goal.kind !== 'none').map((r) => {
    const g = r.goal;
    const [lo, hi] = goalLimits(p, r);
    const L = sig(g.low ?? lo, 3);
    const H = sig(g.high ?? hi, 3);
    const what = g.kind === 'max' ? (zh ? `越大越好（${L} 以下不可接受，${H} 为理想）` : `maximise (not acceptable below ${L}, ideal from ${H})`) : g.kind === 'min' ? (zh ? `越小越好（${H} 以上不可接受，${L} 为理想）` : `minimise (not acceptable above ${H}, ideal from ${L} down)`) : g.kind === 'target' ? (zh ? `目标 ${sig(g.target ?? (Number(g.low ?? lo) + Number(g.high ?? hi)) / 2, 3)}（${L}–${H}）` : `target ${sig(g.target ?? (Number(g.low ?? lo) + Number(g.high ?? hi)) / 2, 3)} (${L} to ${H})`) : g.low !== undefined && g.high !== undefined ? (zh ? `${L}–${H}` : `between ${L} and ${H}`) : g.low !== undefined ? (zh ? `不低于 ${L}` : `at least ${L}`) : zh ? `不高于 ${H}` : `at most ${H}`;
    return `${r.name}: ${what}${zh ? `，重要性 ${g.importance}` : `, importance ${g.importance}`}`;
  });
  const lim = p.factors.flatMap((f) => {
    const l = p.limits[f.id];
    if (!l) return [];
    return [l.fixed !== undefined ? `${f.name} = ${l.fixed}` : `${f.name} ${setting(l.low ?? f.low)}–${setting(l.high ?? f.high)}`];
  });
  return `${goals.join(zh ? '；' : '; ')}${lim.length ? (zh ? `。限定条件：${lim.join('，')}` : `. Settings limited to ${lim.join(', ')}`) : ''}${zh ? '。' : '.'}`;
}

export function optimumTable(p: Project, lang: Lang): Table | null {
  const zh = lang === 'zh';
  if (!p.responses.some((r) => r.goal.kind !== 'none')) return null;
  let o;
  try {
    o = optimize(p);
  } catch {
    return null;
  }
  const rs = p.responses.filter((r) => r.goal.kind !== 'none');
  return {
    title: zh ? '优化方案' : 'Suggested settings',
    sheet: zh ? '优化方案' : 'Suggested settings',
    rows: [['', ...p.factors.map(unit), ...rs.flatMap((r) => [unit(r), zh ? '95% 预测区间' : '95% PI']), zh ? '满意度' : 'Desirability'], ...o.solutions.map((s, i) => [String(i + 1), ...p.factors.map((f) => (typeof s.x[f.id] === 'number' ? sig(s.x[f.id] as number) : String(s.x[f.id]))), ...s.responses.flatMap((q) => [sig(q.prediction.mean), q.prediction.pi ? `[${sig(q.prediction.pi[0])}, ${sig(q.prediction.pi[1])}]` : '–']), num(s.desirability, 3)])],
    note: `${zh ? '目标：' : 'Goals: '}${goalsText(p, lang)}${confirmations(p).some((c) => c.responses.length) ? '' : zh ? ' 请在建议的条件下做几次验证试验；每次结果应落在预测区间内。' : ' Confirm the suggestion with a few new runs: each result should fall within the prediction interval.'}${o.free.length ? (zh ? ` 有目标的响应与 ${o.free.join('、')} 无关，可任意取值。` : ` The responses with a goal do not depend on ${o.free.join(', ')}: any setting will do for them.`) : ''}${o.beyond.length ? (zh ? ` ${o.beyond.join('、')} 的允许范围超出了试验范围，结果是外推。` : ` The settings allowed for ${o.beyond.join(', ')} go beyond the experiment: this is extrapolation.`) : ''}`,
  };
}

export function rangeTable(p: Project, r: Response, lang: Lang): Table {
  const zh = lang === 'zh';
  const a = rangeAnalysis(p, r);
  const L = Math.max(...a.rows.map((x) => x.levels.length));
  const rows: string[][] = [['', ...a.rows.map((x) => `${x.letter} ${x.factor}`)]];
  for (let l = 0; l < L; l++) rows.push([`K${l + 1}`, ...a.rows.map((x) => (x.levels[l] ? sig(x.levels[l].sum, 5) : ''))]);
  for (let l = 0; l < L; l++) rows.push([`k${l + 1}`, ...a.rows.map((x) => (x.levels[l] ? `${sig(x.levels[l].mean, 4)}` : ''))]);
  rows.push([zh ? '极差 R' : 'Range R', ...a.rows.map((x) => sig(x.range, 4))]);
  rows.push([zh ? '主次' : 'Rank', ...a.rows.map((x) => String(x.rank))]);
  if (['max', 'min'].includes(a.goal) && a.rows.every((x) => x.levels.every((l) => l.sn !== null))) {
    for (let l = 0; l < L; l++) rows.push([`S/N ${l + 1}`, ...a.rows.map((x) => (x.levels[l] ? num(x.levels[l].sn, 2) : ''))]);
    rows.push([zh ? 'S/N 极差' : 'S/N range', ...a.rows.map((x) => num(Math.max(...x.levels.map((l) => l.sn!)) - Math.min(...x.levels.map((l) => l.sn!)), 2))]);
  }
  if (a.rows.every((x) => x.best)) rows.push([zh ? '优水平' : 'Best setting', ...a.rows.map((x) => x.best!)]);
  return { title: zh ? `极差分析：${r.name}` : `Range analysis: ${r.name}`, sheet: zh ? '极差分析' : 'Range analysis', rows, note: `${zh ? 'K：各水平结果之和；k：平均值；R：k 的最大与最小之差。主次顺序：' : 'K: sum of the results at each setting; k: their mean; R: largest minus smallest k. Order of importance: '}${a.order}${zh ? '。' : '.'}${['max', 'min'].includes(a.goal) ? (zh ? ` S/N：信噪比（dB，${a.goal === 'max' ? '望大' : '望小'}特性），越大越好。` : ` S/N: signal-to-noise ratio in dB (${a.goal === 'max' ? 'larger is better' : 'smaller is better'}); a larger ratio is better.`) : ''}${a.balanced ? '' : zh ? ' 各水平的试验次数不同，请以方差分析为准。' : ' The settings were not used equally often: rely on the analysis of variance.'}${['array', 'full', 'custom'].includes(p.design?.kind ?? '') ? '' : zh ? ' 极差分析适用于正交试验；这个设计请看方差分析和响应面。' : ' Range analysis is meant for orthogonal arrays; for this design use the analysis of variance and the surface.'}` };
}

/** Fitted values and case statistics of every run. */
export function residualTable(r: Response, f: Fit, lang: Lang): Table {
  const zh = lang === 'zh';
  return {
    title: zh ? `残差：${r.name}` : `Residuals: ${r.name}`,
    sheet: zh ? '残差' : 'Residuals',
    rows: [zh ? ['次序', '实际值', '预测值', '残差', '杠杆值', '学生化残差', 'Cook 距离'] : ['Run', 'Actual', 'Predicted', 'Residual', 'Leverage', 'Studentised', "Cook's distance"], ...f.runs.map((x) => [String(x.order), sig(x.actual, 5), sig(x.predicted, 5), sig(x.residual, 3), num(x.leverage, 3), num(x.rstudent ?? x.student, 2), num(x.cook, 3)])],
    ...(f.transform !== 'none' ? { note: zh ? '数值为变换后的尺度。' : 'Values on the transformed scale.' } : {}),
  };
}

/** All tables of one response. */
export function tables(p: Project, r: Response, lang: Lang): Table[] {
  const f = fitResponse(p, r);
  const out: Table[] = [];
  if (p.design?.kind === 'array') out.push(rangeTable(p, r, lang));
  out.push(anovaTable(p, r, f, lang), fitTable(f, lang), coefTable(p, f, lang));
  return out;
}

export function rScript(p: Project): string {
  const q = (s: string) => JSON.stringify(s);
  const runs = [...p.runs].sort((a, b) => a.order - b.order);
  const lines = [`# ${p.name}`, `# Exported from DOEsmith ${APP_VERSION}; repeats the analysis with base R`, 'options(contrasts = c("contr.sum", "contr.poly"))', '', 'd <- data.frame('];
  const cols = p.factors.map((f, i) => (f.type === 'numeric' ? `  ${LETTERS[i]} = (c(${runs.map((r) => r.x[f.id]).join(', ')}) - ${(f.low + f.high) / 2}) / ${(f.high - f.low) / 2}` : `  ${LETTERS[i]} = factor(c(${runs.map((r) => q(String(r.x[f.id]))).join(', ')}), levels = c(${f.levels.map((l) => q(String(l))).join(', ')}))`));
  const blocks = new Set(runs.map((r) => r.block)).size > 1;
  if (blocks) cols.push(`  Block = factor(c(${runs.map((r) => r.block + 1).join(', ')}))`);
  const cv = p.responses.map((r) => { try { return !!fitResponse(p, r).curvature; } catch { return false; } });
  if (cv.some(Boolean)) cols.push(`  Curvature = c(${runs.map((r) => (r.type === 'center' || p.factors.every((f) => f.type !== 'numeric' || Math.abs(Number(r.x[f.id]) - (f.low + f.high) / 2) < 1e-9) ? 1 : 0)).join(', ')})`);
  p.responses.forEach((r, i) => cols.push(`  y${i + 1} = c(${runs.map((x) => (x.excluded || x.type === 'confirm' ? 'NA' : (r.values[x.id] ?? 'NA'))).join(', ')})`));
  const notes = runs.filter((x) => x.excluded || x.type === 'confirm').map((x) => `# Run ${x.order} ${x.excluded ? `is left out: ${x.note || 'no reason given'}` : 'is a confirmation run and not used to fit the models'}`);
  lines.push(cols.map((c, i) => c + (i < cols.length - 1 ? ',' : '')).join('\n'), ')', `# ${p.factors.map((f, i) => `${LETTERS[i]} = ${f.name}${f.unit ? ` (${f.unit})` : ''}${f.type === 'numeric' ? `, coded: ${setting(f.low)} = -1, ${setting(f.high)} = +1` : ''}`).join('; ')}`);
  lines.push(...notes);
  const letters = p.factors.map((_, i) => LETTERS[i]);
  p.responses.forEach((r, i) => {
    let terms: string[];
    try {
      terms = fitResponse(p, r).terms.map((t) => { const s = t.map((e, j) => (e ? (e > 1 ? `I(${LETTERS[j]}^${e})` : LETTERS[j]) : '')).filter(Boolean).join(':'); return s; });
    } catch {
      terms = termsOf(p, r).map((t) => termId(t));
      return;
    }
    const y = { none: `y${i + 1}`, sqrt: `sqrt(y${i + 1})`, ln: `log(y${i + 1})`, log10: `log10(y${i + 1})`, inverse: `I(1/y${i + 1})`, square: `I(y${i + 1}^2)` }[r.transform];
    lines.push('', `# ${r.name}${r.unit ? ` (${r.unit})` : ''}`, ...(cv[i] ? ['# Curvature: centre points against the other runs. R counts it as explained in R squared; DOEsmith leaves it out, so its R squared values are a little lower'] : []), `m${i + 1} <- lm(${y} ~ ${[...(blocks ? ['Block'] : []), ...(cv[i] ? ['Curvature'] : []), ...terms].join(' + ') || '1'}, data = d)`, `summary(m${i + 1})`, `drop1(m${i + 1}, scope = . ~ ., test = "F")   # partial sums of squares`, `local({ m <- m${i + 1}; y <- model.response(model.frame(m)); 1 - sum((resid(m) / (1 - hatvalues(m)))^2) / sum((y - mean(y))^2) })   # predicted R squared${blocks ? ' (blocks not separated)' : ''}`, `anova(m${i + 1}, lm(${y} ~ ${[...(blocks ? ['Block'] : []), `interaction(${letters.join(', ')}, drop = TRUE)`].join(' + ')}, data = d))   # lack of fit, when runs were repeated`);
  });
  return lines.join('\n') + '\n';
}
