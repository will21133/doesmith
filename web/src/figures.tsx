// The plots used in the analysis pages and, rendered off screen, in the Word report.
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server.browser';
import type { Factor, Project, Response } from '../../core/model.ts';
import { fitResponse, lenth, predictMean, type Fit } from '../../core/regress.ts';
import { optimize, overlay, profile, rangeAnalysis, surface } from '../../core/analysis.ts';
import { decode } from '../../core/design.ts';
import { codeRun, termDf, termId } from '../../core/terms.ts';
import { qnorm, qt } from '../../core/dist.ts';
import { L } from './i18n.ts';
import { ContourPlot, OverlayPlot, extent, LinePlot, Pareto, Scatter, SurfacePlot, type Axis } from './charts.tsx';

export const axisName = (x: { name: string; unit: string }) => (x.unit ? `${x.name} (${x.unit})` : x.name);

function factorAxis(f: Factor, reach = 1): Axis {
  if (f.type === 'categorical') return { label: f.name, domain: [-0.5, f.levels.length - 0.5], marks: f.levels.map((l, i) => ({ v: i, t: String(l) })) };
  return { label: axisName(f), domain: [decode(f, -reach), decode(f, reach)] };
}

/** One factor's fitted effect with the others held fixed. */
export function MainEffect({ f, factors, i, at, r, domain }: { f: Fit; factors: Factor[]; i: number; at: number[]; r: Response; domain?: [number, number] }) {
  const fa = factors[i];
  const cat = fa.type === 'categorical';
  const pts = profile(f, factors, i, at).map((p) => ({ ...p, x: cat ? p.x : decode(fa, p.x) }));
  return <LinePlot series={[{ name: '', pts, discrete: cat }]} x={factorAxis(fa)} y={{ label: axisName(r), domain: domain ?? extent(pts.flatMap((p) => [p.y, p.lo ?? p.y, p.hi ?? p.y])) }} />;
}
export function mainDomain(f: Fit, factors: Factor[], at: number[]): [number, number] {
  return extent(factors.flatMap((_, i) => profile(f, factors, i, at, 15).flatMap((p) => [p.lo ?? p.y, p.hi ?? p.y])));
}

export function Interaction({ f, factors, a, b, at, r }: { f: Fit; factors: Factor[]; a: number; b: number; at: number[]; r: Response }) {
  const fa = factors[a];
  const fb = factors[b];
  const lv = fb.type === 'categorical' ? fb.levels.map((l, i) => ({ v: i, t: `${fb.name}: ${l}` })) : [-1, 1].map((v) => ({ v, t: `${fb.name}: ${Number(decode(fb, v).toPrecision(6))}${fb.unit ? ' ' + fb.unit : ''}` }));
  const cat = fa.type === 'categorical';
  const series = lv.map((l) => {
    const x = [...at];
    x[b] = l.v;
    return { name: l.t, discrete: cat, pts: profile(f, factors, a, x).map((p) => ({ ...p, x: cat ? p.x : decode(fa, p.x) })) };
  });
  const dom = extent(series.flatMap((s) => s.pts.flatMap((p) => [p.lo ?? p.y, p.hi ?? p.y])));
  // Room for the legend above the lines
  return <LinePlot series={series} x={factorAxis(fa)} y={{ label: axisName(r), domain: [dom[0], dom[1] + (dom[1] - dom[0]) * 0.07 * series.length] }} legend="" />;
}

export const rangeOf = (p: Project, i: number) => Math.min(2, Math.max(1, ...p.runs.map((q) => Math.abs(codeRun(p.factors, q)[i]))));

/** Runs that lie in the slice of the design shown in a plot over two factors. */
function slicePoints(p: Project, a: number, b: number, at: number[]) {
  const F = p.factors;
  const m = new Map<string, { x: number; y: number; n: number }>();
  for (const q of p.runs) {
    if (q.excluded || q.type === 'confirm') continue;
    const c = codeRun(F, q);
    // Only runs that lie in the slice shown
    if (F.some((_, i) => i !== a && i !== b && !(F[i].type === 'categorical' && at[i] < 0) && Math.abs(c[i] - at[i]) > 1e-6)) continue;
    if (Math.abs(c[a]) > 1.0001 || Math.abs(c[b]) > 1.0001) continue;
    const k = `${c[a].toFixed(4)},${c[b].toFixed(4)}`;
    const e = m.get(k);
    if (e) e.n++;
    else m.set(k, { x: Number(q.x[F[a].id]), y: Number(q.x[F[b].id]), n: 1 });
  }
  return [...m.values()];
}

export function Contour({ p, f, a, b, at, r, mark }: { p: Project; f: Fit; a: number; b: number; at: number[]; r: Response; mark?: number[] | null }) {
  void r;
  const F = p.factors;
  const g = surface(f, F, a, b, at, 41);
  const points = slicePoints(p, a, b, at);
  const held = heldAt(f, F, at, [a, b]);
  const ax = factorAxis(F[a]);
  return <ContourPlot g={g} x={held.length && held.join(', ').length < 60 ? { ...ax, label: `${ax.label}   |   ${held.join(', ')}` } : ax} y={factorAxis(F[b])} points={points} mark={mark ? { x: decode(F[a], mark[a]), y: decode(F[b], mark[b]) } : null} />;
}
const LINES = ['#1f4e9c', '#b4531a', '#6b3fa0', '#0d7a6f', '#a3204f', '#5c5c00'];
export function Overlay({ p, fits, a, b, at, mark }: { p: Project; fits: Map<string, Fit>; a: number; b: number; at: number[]; mark?: number[] | null }) {
  const F = p.factors;
  const o = overlay(p, fits, a, b, at);
  if (!o) return null;
  const held = heldAt([...fits.values()], F, at, [a, b]);
  const ax = factorAxis(F[a]);
  return <OverlayPlot o={o} x={held.length && held.join(', ').length < 60 ? { ...ax, label: `${ax.label}   |   ${held.join(', ')}` } : ax} y={factorAxis(F[b])} points={slicePoints(p, a, b, at)} colors={Object.fromEntries(p.responses.map((r, i) => [r.id, LINES[i % LINES.length]]))} mark={mark ? { x: decode(F[a], mark[a]), y: decode(F[b], mark[b]) } : null} />;
}
export function Surface3D({ p, f, a, b, at, r }: { p: Project; f: Fit; a: number; b: number; at: number[]; r: Response }) {
  return <SurfacePlot g={surface(f, p.factors, a, b, at, 25)} x={factorAxis(p.factors[a])} y={factorAxis(p.factors[b])} zLabel={axisName(r)} />;
}

export function ParetoEffects({ f, factors }: { f: Fit; factors: Factor[] }) {
  // Standardised effects |t| when error can be estimated, else effects with Lenth's margin
  if (f.sd !== null && f.dfResidual > 0) {
    const bars = f.anova.filter((x) => f.terms.some((t) => termId(t) === x.key) && x.f !== null).map((x) => ({ name: x.label, v: Math.sqrt(x.f!), on: x.p! < 0.05, sign: termDf(f.terms.find((t) => termId(t) === x.key)!, factors) === 1 ? Math.sign(f.coefs.find((c) => c.term === x.key)!.est) : 1 }));
    const multi = f.terms.some((t) => termDf(t, factors) > 1);
    return <Pareto bars={bars.sort((p, q) => q.v - p.v).slice(0, 24)} limit={multi ? undefined : qt(0.975, f.dfResidual)} label={multi ? '√F' : '|t|'} />;
  }
  const l = lenth(f, factors);
  if (!l) return null;
  return <Pareto bars={l.rows.slice(0, 24).map((x) => ({ name: x.label, v: Math.abs(x.effect), on: x.significant, sign: Math.sign(x.effect) }))} limit={l.me} label={L('Size of the effect', '效应大小')} />;
}
export function HalfNormal({ f, factors }: { f: Fit; factors: Factor[] }) {
  const l = lenth(f, factors);
  if (!l) return null;
  const pts = l.rows.map((x) => ({ x: Math.abs(x.effect), y: x.q, label: `${x.label}: ${x.effect.toPrecision(4)}`, bad: x.significant }));
  return <Scatter pts={pts} x={{ label: L('Size of the effect', '效应大小'), domain: [0, extent(pts.map((q) => q.x))[1]] }} y={{ label: L('Half-normal quantile', '半正态分位数'), domain: [0, extent(pts.map((q) => q.y))[1]] }} line={[[0, 0], [Math.min(l.pse * 2.4, extent(pts.map((q) => q.x))[1]), Math.min(l.pse * 2.4, extent(pts.map((q) => q.x))[1]) / l.pse]]} />;
}

const res = (f: Fit) => f.runs.map((x) => ({ ...x, r: x.rstudent ?? x.student ?? x.residual }));
export function NormalPlot({ f }: { f: Fit }) {
  const s = res(f).sort((a, b) => a.r - b.r);
  const n = s.length;
  const pts = s.map((x, i) => ({ x: x.r, y: qnorm((i + 0.625) / (n + 0.25)), label: L(`Run ${x.order}`, `第 ${x.order} 次`), bad: Math.abs(x.r) > 3.5 }));
  const pc = [1, 5, 10, 25, 50, 75, 90, 95, 99];
  return <Scatter pts={pts} x={{ label: L('Studentised residual', '学生化残差'), domain: extent([...pts.map((q) => q.x), -2, 2]) }} y={{ label: L('Normal probability, %', '正态概率，%'), domain: [-2.5, 2.5], marks: pc.map((v) => ({ v: qnorm(v / 100), t: String(v) })) }} line={[[-2.3, -2.3], [2.3, 2.3]]} />;
}
export function ResidualPlot({ f, by }: { f: Fit; by: 'predicted' | 'order' }) {
  const pts = res(f).map((x) => ({ x: x[by], y: x.r, label: L(`Run ${x.order}`, `第 ${x.order} 次`), bad: Math.abs(x.r) > 3.5 }));
  const mx = Math.max(4, ...pts.map((q) => Math.abs(q.y) * 1.1));
  return <Scatter pts={pts} zero limits={3.5} x={{ label: by === 'order' ? L('Run order', '试验次序') : L('Predicted', '预测值'), domain: extent(pts.map((q) => q.x)) }} y={{ label: L('Studentised residual', '学生化残差'), domain: [-mx, mx] }} />;
}
export function PredictedActual({ f }: { f: Fit }) {
  const d = extent(f.runs.flatMap((x) => [x.actual, x.predicted]));
  return <Scatter pts={f.runs.map((x) => ({ x: x.actual, y: x.predicted, label: L(`Run ${x.order}`, `第 ${x.order} 次`) }))} x={{ label: L('Actual', '实际值'), domain: d }} y={{ label: L('Predicted', '预测值'), domain: d }} line={[[d[0], d[0]], [d[1], d[1]]]} />;
}

/** Mean result at each setting of every factor, side by side (orthogonal arrays). */
export function LevelMeans({ p, r }: { p: Project; r: Response }) {
  const a = rangeAnalysis(p, r);
  const marks: { v: number; t: string }[] = [];
  let x = 0;
  const series = a.rows.map((row) => {
    const pts = row.levels.map((l) => {
      marks.push({ v: x, t: l.label });
      return { x: x++, y: l.mean, lo: null, hi: null };
    });
    x += 0.8;
    return { name: `${row.letter} ${row.factor}`, pts, discrete: true };
  });
  const dom = extent(series.flatMap((s) => s.pts.map((q) => q.y)), 0.15);
  return <LinePlot w={560} h={320} series={series} legend="" x={{ label: a.rows.map((q) => `${q.letter} ${q.factor}`).join('   ·   '), domain: [-0.6, x - 1 + 0.4], marks }} y={{ label: axisName(r), domain: [dom[0], dom[1] + (dom[1] - dom[0]) * 0.055 * series.length] }} />;
}

/** The two numeric factors with the largest effects, for a first contour plot. */
export function topPair(f: Fit, factors: Factor[]): [number, number] | null {
  const num = factors.map((x, i) => (x.type === 'numeric' ? i : -1)).filter((i) => i >= 0);
  if (num.length < 2) return null;
  const ss = (i: number) => f.terms.reduce((s, t) => s + (t[i] ? (f.anova.find((x) => x.key === termId(t))?.ss ?? 0) : 0), 0);
  const [a, b] = [...num].sort((x, y) => ss(y) - ss(x));
  return a < b ? [a, b] : [b, a];
}
export const centre = (factors: Factor[]) => factors.map(() => 0);
/** Middle of numeric factors and the average over categories (−1 stands for none in particular). */
export const average = (factors: Factor[]) => factors.map((f) => (f.type === 'categorical' ? -1 : 0));
/** The factors not on the axes, with the value they are held at. */
export const heldAt = (f: Fit | Fit[], factors: Factor[], at: number[], axes: number[]) =>
  factors
    .map((x, i) => (axes.includes(i) || !(Array.isArray(f) ? f : [f]).some((q) => q.terms.some((t) => t[i])) ? '' : x.type === 'categorical' ? (at[i] < 0 ? '' : `${x.name} ${x.levels[at[i]]}`) : `${x.name} ${Number(decode(x, at[i]).toPrecision(4))}${x.unit ? ` ${x.unit}` : ''}`))
    .filter(Boolean);

// ---------- For the Word report ----------

async function raster(el: ReactElement, scale = 3): Promise<{ data: string; w: number; h: number }> {
  const svg = renderToStaticMarkup(el).replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ');
  const [, w, h] = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/)!.map(Number);
  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg.replace('<svg ', `<svg width="${w}" height="${h}" `));
  await img.decode();
  const c = document.createElement('canvas');
  c.width = w * scale;
  c.height = h * scale;
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return { data: c.toDataURL('image/png').split(',')[1], w, h };
}

export async function reportFigures(p: Project): Promise<{ title: string; data: string; w: number; h: number }[]> {
  const out: { title: string; data: string; w: number; h: number }[] = [];
  for (const r of p.responses) {
    if (Object.values(r.values).filter((v) => v !== null).length < 2) continue;
    try {
      const f = fitResponse(p, r);
      if (!f.terms.length) continue;
      const at = average(p.factors);
      if (p.design?.kind === 'array') out.push({ title: L(`${r.name}: mean result at each setting`, `${r.name}：各水平的平均结果`), ...(await raster(<LevelMeans p={p} r={r} />)) });
      const pair = topPair(f, p.factors);
      const curved = f.terms.some((t) => t.reduce((s, e) => s + e, 0) > 1);
      if (pair && curved && p.design?.kind !== 'array') {
        out.push({ title: L(`${r.name}: response surface; other factors at their middle`, `${r.name}：响应曲面，其余因素取中间值`), ...(await raster(<Surface3D p={p} f={f} a={pair[0]} b={pair[1]} at={at} r={r} />)) });
        out.push({ title: L(`${r.name}: contour plot with the runs as points; other factors at their middle`, `${r.name}：等高线图，点为试验；其余因素取中间值`), ...(await raster(<Contour p={p} f={f} a={pair[0]} b={pair[1]} at={at} r={r} />)) });
      } else if (f.terms.length > 2 && p.design?.kind !== 'array') {
        out.push({ title: L(`${r.name}: size of the effects; the dashed line marks p = .05`, `${r.name}：效应大小；虚线为 p = 0.05`), ...(await raster(<ParetoEffects f={f} factors={p.factors} />)) });
      }
      if (f.dfResidual > 0) out.push({ title: L(`${r.name}: predicted against actual values`, `${r.name}：预测值与实际值`), ...(await raster(<PredictedActual f={f} />)) });
      if (f.dfResidual > 2) {
        out.push({ title: L(`${r.name}: normal plot of the residuals`, `${r.name}：残差正态图`), ...(await raster(<NormalPlot f={f} />)) });
        out.push({ title: L(`${r.name}: residuals against predicted values`, `${r.name}：残差与预测值`), ...(await raster(<ResidualPlot f={f} by="predicted" />)) });
      }
    } catch {
      /* a response that cannot be fitted has no figures */
    }
  }
  // Several limits at once: the window where all are met
  try {
    const o = optimize(p, 1);
    const first = p.responses.find((r) => o.fits.has(r.id) && r.goal.kind !== 'none');
    const pair = first ? topPair(o.fits.get(first.id)!, p.factors) : null;
    const x = o.solutions[0]?.coded;
    if (pair && x && overlay(p, o.fits, pair[0], pair[1], x, 5)) {
      const held = heldAt([...o.fits.values()], p.factors, x, pair);
      out.push({ title: L(`Overlay plot: green where all limits are met, dark green also for 95% of single runs; the cross marks the suggested settings${held.length ? `; ${held.join(', ')}` : ''}`, `叠加图：绿色为所有限制都满足的区域，深绿色为 95% 的单次试验也满足；十字为推荐条件${held.length ? `；${held.join('，')}` : ''}`), ...(await raster(<Overlay p={p} fits={o.fits} a={pair[0]} b={pair[1]} at={x} mark={x} />)) });
    }
  } catch {
    /* no goals */
  }
  return out;
}
export { predictMean };
