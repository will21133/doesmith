// Plots as self-contained SVG (styles inline), so that what is on screen can be saved as it is.
import { useRef, useState, type ReactNode } from 'react';
import { Download } from 'lucide-react';
import { contour, ticks } from '../../core/analysis.ts';
import { api } from './api.ts';
import { errText, L } from './i18n.ts';
import { savedToast } from './dialogs.tsx';
import { Menu, toast } from './ui.tsx';

const FONT = "Arial, Helvetica, 'PingFang SC', 'Microsoft YaHei', sans-serif";
const INK = '#1f2328';
const GREY = '#6b7280';
export const COLORS = ['#2f5597', '#c55a11', '#3b7d3b', '#8e44ad', '#b8860b', '#c0392b'];

/** Dark blue → teal → yellow: readable for colour-blind people and in grey. */
const STOPS = [[38, 50, 110], [35, 96, 142], [38, 140, 140], [92, 180, 110], [190, 210, 80], [250, 230, 90]];
export function ramp(t: number): string {
  const x = Math.min(1, Math.max(0, t)) * (STOPS.length - 1);
  const i = Math.min(STOPS.length - 2, Math.floor(x));
  const f = x - i;
  return `rgb(${STOPS[i].map((v, k) => Math.round(v + f * (STOPS[i + 1][k] - v))).join(',')})`;
}
export const tick = (v: number) => {
  const a = Math.abs(v);
  return (v < 0 ? '−' : '') + (a !== 0 && (a >= 1e6 || a < 1e-4) ? a.toExponential(1) : String(Number(a.toPrecision(5))));
};

export async function svgPng(svg: SVGSVGElement, scale = 3): Promise<{ data: string; w: number; h: number }> {
  const [, , w, h] = svg.getAttribute('viewBox')!.split(' ').map(Number);
  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgText(svg));
  await img.decode();
  const c = document.createElement('canvas');
  c.width = w * scale;
  c.height = h * scale;
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return { data: c.toDataURL('image/png').split(',')[1], w, h };
}
export function svgText(svg: SVGSVGElement): string {
  const [, , w, h] = svg.getAttribute('viewBox')!.split(' ');
  const c = svg.cloneNode(true) as SVGSVGElement;
  c.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  c.setAttribute('width', w);
  c.setAttribute('height', h);
  c.removeAttribute('class');
  c.removeAttribute('style');
  return c.outerHTML;
}

/** Frame with a title and a save menu around one plot. */
export function Figure({ title, name, children, wide }: { title: string; name: string; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLElement>(null);
  const save = async (kind: 'png' | 'svg') => {
    const svg = ref.current?.querySelector('svg.plot') as SVGSVGElement | null;
    if (!svg) return;
    try {
      savedToast(await api.saveImage(kind === 'svg' ? { fileName: name, svg: svgText(svg) } : { fileName: name, png: (await svgPng(svg)).data }));
    } catch (e) {
      toast(errText(e), 'error');
    }
  };
  return (
    <figure className={`figure${wide ? ' wide' : ''}`} ref={ref} data-title={title}>
      <figcaption>
        <span>{title}</span>
        <Menu
          align="right"
          trigger={(open) => (
            <button type="button" className="icon-btn" title={L('Save the plot', '保存图')} aria-label={L('Save the plot', '保存图')} onClick={open}>
              <Download size={13} />
            </button>
          )}
          items={[
            { label: L('PNG, high resolution', 'PNG，高分辨率'), run: () => void save('png') },
            { label: L('SVG, editable', 'SVG，可编辑'), run: () => void save('svg') },
          ]}
        />
      </figcaption>
      {children}
    </figure>
  );
}

export interface Scale {
  (v: number): number;
  min: number;
  max: number;
}
export function scale(min: number, max: number, a: number, b: number): Scale {
  const f = ((v: number) => a + ((v - min) / (max - min || 1)) * (b - a)) as Scale;
  f.min = min;
  f.max = max;
  return f;
}
export function extent(v: number[], pad = 0.06): [number, number] {
  const f = v.filter(Number.isFinite);
  if (!f.length) return [0, 1];
  let a = Math.min(...f);
  let b = Math.max(...f);
  if (a === b) (a -= Math.abs(a) * 0.05 || 1), (b += Math.abs(b) * 0.05 || 1);
  const d = (b - a) * pad;
  return [a - d, b + d];
}

export interface Axis {
  label: string;
  domain: [number, number];
  /** Fixed tick positions with their labels */
  marks?: { v: number; t: string }[];
}
export function Plot({ x, y, w = 380, h = 300, children, frame = true, grid = false }: { x: Axis; y: Axis; w?: number; h?: number; children: (sx: Scale, sy: Scale) => ReactNode; frame?: boolean; grid?: boolean }) {
  const ty = y.marks ?? ticks(y.domain[0], y.domain[1], 5).map((v) => ({ v, t: tick(v) }));
  const tx = x.marks ?? ticks(x.domain[0], x.domain[1], 5).map((v) => ({ v, t: tick(v) }));
  const left = 26 + Math.max(16, ...ty.map((m) => m.t.length * 6.3));
  const sx = scale(x.domain[0], x.domain[1], left, w - 12);
  const sy = scale(y.domain[0], y.domain[1], h - 40, 10);
  return (
    <svg className="plot" viewBox={`0 0 ${w} ${h}`} fontFamily={FONT} fontSize={11}>
      <rect x={0} y={0} width={w} height={h} fill="#ffffff" />
      {grid && ty.map((m) => <line key={m.v} x1={left} x2={w - 12} y1={sy(m.v)} y2={sy(m.v)} stroke="#ebedf0" />)}
      {children(sx, sy)}
      {frame && <rect x={left} y={10} width={w - 12 - left} height={h - 50} fill="none" stroke="#9aa0a8" />}
      {tx.map((m) => (
        <g key={m.v}>
          <line x1={sx(m.v)} x2={sx(m.v)} y1={h - 40} y2={h - 36} stroke="#9aa0a8" />
          <text x={sx(m.v)} y={h - 25} textAnchor="middle" fill={INK}>
            {m.t}
          </text>
        </g>
      ))}
      {ty.map((m) => (
        <g key={m.v}>
          <line x1={left - 4} x2={left} y1={sy(m.v)} y2={sy(m.v)} stroke="#9aa0a8" />
          <text x={left - 7} y={sy(m.v) + 3.8} textAnchor="end" fill={INK}>
            {m.t}
          </text>
        </g>
      ))}
      <text x={(left + w - 12) / 2} y={h - 7} textAnchor="middle" fill={INK} fontSize={12}>
        {x.label}
      </text>
      <text transform={`translate(13 ${(h - 30) / 2}) rotate(-90)`} textAnchor="middle" fill={INK} fontSize={12}>
        {y.label}
      </text>
    </svg>
  );
}

export const poly = (pts: [number, number][]) => pts.map(([a, b], i) => `${i ? 'L' : 'M'}${a.toFixed(1)} ${b.toFixed(1)}`).join('');

/** Points with an optional reference line. */
export function Scatter({ pts, x, y, line, zero, limits, w, h }: { pts: { x: number; y: number; label?: string; bad?: boolean }[]; x: Axis; y: Axis; line?: [[number, number], [number, number]]; zero?: boolean; limits?: number; w?: number; h?: number }) {
  return (
    <Plot x={x} y={y} w={w} h={h}>
      {(sx, sy) => (
        <>
          {zero && <line x1={sx(x.domain[0])} x2={sx(x.domain[1])} y1={sy(0)} y2={sy(0)} stroke="#9aa0a8" />}
          {limits !== undefined &&
            [limits, -limits].filter((v) => v > y.domain[0] && v < y.domain[1]).map((v) => <line key={v} x1={sx(x.domain[0])} x2={sx(x.domain[1])} y1={sy(v)} y2={sy(v)} stroke="#c0392b" strokeDasharray="4 3" />)}
          {line && <line x1={sx(line[0][0])} y1={sy(line[0][1])} x2={sx(line[1][0])} y2={sy(line[1][1])} stroke="#9aa0a8" strokeDasharray="5 3" />}
          {pts.map((p, i) => (
            <circle key={i} cx={sx(p.x)} cy={sy(p.y)} r={3.8} fill={p.bad ? '#c0392b' : COLORS[0]} fillOpacity={0.85} stroke="#ffffff" strokeWidth={0.7}>
              {p.label && <title>{p.label}</title>}
            </circle>
          ))}
        </>
      )}
    </Plot>
  );
}

export interface Grid {
  xs: number[];
  ys: number[];
  z: number[][];
  min: number;
  max: number;
}

const shades = new WeakMap<Grid, string>();
/** The colours of a surface as a small smooth picture. */
function shade(g: Grid): string {
  const old = shades.get(g);
  if (old) return old;
  const N = 200;
  const n = g.z.length;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const d = c.getContext('2d')!;
  const im = d.createImageData(N, N);
  const span = g.max - g.min || 1;
  for (let r = 0; r < N; r++)
    for (let k = 0; k < N; k++) {
      const v = ((N - 1 - r) / (N - 1)) * (n - 1);
      const u = (k / (N - 1)) * (n - 1);
      const i = Math.min(n - 2, Math.floor(v));
      const j = Math.min(n - 2, Math.floor(u));
      const a = v - i;
      const b = u - j;
      const z = (1 - a) * ((1 - b) * g.z[i][j] + b * g.z[i][j + 1]) + a * ((1 - b) * g.z[i + 1][j] + b * g.z[i + 1][j + 1]);
      const [R, G, B] = ramp((z - g.min) / span).match(/\d+/g)!.map(Number);
      const at = (r * N + k) * 4;
      im.data[at] = R;
      im.data[at + 1] = G;
      im.data[at + 2] = B;
      im.data[at + 3] = 255;
    }
  d.putImageData(im, 0, 0);
  const url = c.toDataURL('image/png');
  shades.set(g, url);
  return url;
}

/** Filled contour plot in real units. */
/** A spot for the label of a line: near its middle, inside the frame and away from the points. */
function labelSpot(pts: [number, number][], start: number, box: [number, number, number, number], dots: [number, number][]): [number, number] | null {
  const free = (q: [number, number]) => q[0] > box[0] && q[0] < box[1] && q[1] > box[2] && q[1] < box[3] && dots.every((d) => Math.abs(d[0] - q[0]) > 16 || Math.abs(d[1] - q[1]) > 11);
  for (let k = 0; k < pts.length; k++) for (const i of [start + k, start - k]) if (i > 0 && i < pts.length - 1 && free(pts[i])) return pts[i];
  return null;
}

export function ContourPlot({ g, x, y, points, mark, digits, w = 470, h = 400 }: { g: Grid; x: Axis; y: Axis; points: { x: number; y: number; n: number }[]; mark?: { x: number; y: number } | null; digits?: number; w?: number; h?: number }) {
  void digits;
  const n = g.z.length;
  const span = g.max - g.min || 1;
  const levels = ticks(g.min, g.max, 8).filter((v) => v > g.min && v < g.max);
  const at = (d: [number, number], t: number) => d[0] + ((d[1] - d[0]) * t) / (n - 1);
  return (
    <Plot x={x} y={y} w={w} h={h}>
      {(sx, sy) => {
        return (
          <>
            <image href={shade(g)} x={sx(x.domain[0])} y={sy(y.domain[1])} width={sx(x.domain[1]) - sx(x.domain[0])} height={sy(y.domain[0]) - sy(y.domain[1])} preserveAspectRatio="none" />
            {levels.flatMap((l) =>
              contour(g.z, l).map((line, i) => {
                const pts = line.map(([a, b]): [number, number] => [sx(at(x.domain, a)), sy(at(y.domain, b))]);
                const len = pts.length;
                const m = labelSpot(pts, Math.floor(len / 2), [sx(x.domain[0]) + 18, sx(x.domain[1]) - 18, sy(y.domain[1]) + 10, sy(y.domain[0]) - 10], points.map((p) => [sx(p.x), sy(p.y)]));
                const far = len > 8;
                const dark = (l - g.min) / span < 0.45;
                return (
                  <g key={`${l},${i}`}>
                    <path d={poly(pts)} fill="none" stroke={dark ? '#ffffff' : '#20242a'} strokeOpacity={0.75} strokeWidth={1} />
                    {far && m && (
                      <text x={m[0]} y={m[1] + 3.8} textAnchor="middle" fill={dark ? '#ffffff' : '#111111'} stroke={ramp((l - g.min) / span)} strokeWidth={3} paintOrder="stroke" fontSize={11}>
                        {tick(l)}
                      </text>
                    )}
                  </g>
                );
              }),
            )}
            {points.map((p, i) => (
              <g key={i}>
                <circle cx={sx(p.x)} cy={sy(p.y)} r={4} fill="#c0392b" stroke="#ffffff" strokeWidth={1.2} />
                {p.n > 1 && (
                  <text x={sx(p.x) + 7} y={sy(p.y) - 5} fill="#ffffff" stroke="#20242a" strokeWidth={2.5} paintOrder="stroke" fontWeight={700}>
                    {p.n}
                  </text>
                )}
              </g>
            ))}
            {mark && <path d={`M${sx(mark.x) - 7} ${sy(mark.y)}h14m-7 -7v14`} stroke="#ffffff" strokeWidth={4} fill="none" />}
            {mark && <path d={`M${sx(mark.x) - 7} ${sy(mark.y)}h14m-7 -7v14`} stroke="#111111" strokeWidth={2} fill="none" />}
          </>
        );
      }}
    </Plot>
  );
}

/** Where the limits of all responses are met: dark green also for 95% of single runs. */
export function OverlayPlot({ o, x, y, points, mark, colors, w = 470, h = 400 }: { o: { ok: number[][]; lines: { response: string; text: string; z: number[][]; level: number }[] }; x: Axis; y: Axis; points: { x: number; y: number; n: number }[]; mark?: { x: number; y: number } | null; colors: Record<string, string>; w?: number; h?: number }) {
  const n = o.ok.length;
  const at = (d: [number, number], t: number) => d[0] + ((d[1] - d[0]) * t) / (n - 1);
  return (
    <Plot x={x} y={y} w={w} h={h}>
      {(sx, sy) => {
        const X = (c: number) => sx(at(x.domain, Math.min(n - 1, Math.max(0, c))));
        const Y = (r: number) => sy(at(y.domain, Math.min(n - 1, Math.max(0, r))));
        const cells: { d: string; v: number }[] = [];
        o.ok.forEach((row, r) => {
          for (let c = 0; c < n; ) {
            let e = c;
            while (e + 1 < n && row[e + 1] === row[c]) e++;
            if (row[c]) cells.push({ v: row[c], d: `M${X(c - 0.5).toFixed(1)} ${Y(r - 0.5).toFixed(1)}H${X(e + 0.5).toFixed(1)}V${Y(r + 0.5).toFixed(1)}H${X(c - 0.5).toFixed(1)}Z` });
            c = e + 1;
          }
        });
        return (
          <>
            <rect x={sx(x.domain[0])} y={sy(y.domain[1])} width={sx(x.domain[1]) - sx(x.domain[0])} height={sy(y.domain[0]) - sy(y.domain[1])} fill="#e4e4e2" />
            {[1, 2].map((v) => (
              <path key={v} d={cells.filter((c) => c.v === v).map((c) => c.d).join('')} fill={v === 1 ? '#cfe6c4' : '#7fbf7b'} stroke={v === 1 ? '#cfe6c4' : '#7fbf7b'} strokeWidth={0.6} />
            ))}
            {o.lines.flatMap((l, k) =>
              contour(l.z, l.level).map((line, i) => {
                const pts = line.map(([a, b]): [number, number] => [X(a), Y(b)]);
                // Labels of different limits start at different places along their lines
                const m = labelSpot(pts, Math.floor(pts.length * (0.35 + 0.2 * (k % 3))), [sx(x.domain[0]) + 40, sx(x.domain[1]) - 40, sy(y.domain[1]) + 16, sy(y.domain[0]) - 8], points.map((p) => [sx(p.x), sy(p.y)])) ?? pts[Math.floor(pts.length / 2)];
                return (
                  <g key={`${k},${i}`}>
                    <path d={poly(pts)} fill="none" stroke={colors[l.response]} strokeWidth={1.8} />
                    {pts.length > 8 && (
                      <text x={Math.min(Math.max(m[0], sx(x.domain[0]) + 60), sx(x.domain[1]) - 60)} y={m[1] - 5} textAnchor="middle" fill={colors[l.response]} stroke="#ffffff" strokeWidth={3} paintOrder="stroke" fontSize={11} fontWeight={600}>
                        {l.text}
                      </text>
                    )}
                  </g>
                );
              }),
            )}
            {points.map((p, i) => (
              <circle key={i} cx={sx(p.x)} cy={sy(p.y)} r={3.5} fill="#ffffff" stroke="#20242a" strokeWidth={1.2} />
            ))}
            {mark && <path d={`M${sx(mark.x) - 7} ${sy(mark.y)}h14m-7 -7v14`} stroke="#ffffff" strokeWidth={4} fill="none" />}
            {mark && <path d={`M${sx(mark.x) - 7} ${sy(mark.y)}h14m-7 -7v14`} stroke="#111111" strokeWidth={2} fill="none" />}
          </>
        );
      }}
    </Plot>
  );
}

/** Response surface in 3D; drag to rotate. */
export function SurfacePlot({ g, x, y, zLabel, w = 520, h = 430 }: { g: Grid; x: Axis; y: Axis; zLabel: string; w?: number; h?: number }) {
  const [rot, setRot] = useState({ a: 0.62, e: 0.46 });
  const drag = useRef<{ x: number; y: number; a: number; e: number } | null>(null);
  const n = g.z.length;
  const tz = ticks(g.min, g.max, 5);
  const lo = Math.min(g.min, tz[0] ?? g.min);
  const hi = Math.max(g.max, tz[tz.length - 1] ?? g.max);
  const span = hi - lo || 1;
  const { a, e } = rot;
  const S = Math.min(w, h * 1.15) * 0.3;
  const project = (u: number, v: number, z: number): [number, number, number] => {
    // u, v in −1 … 1; z in 0 … 1
    const X = u * Math.cos(a) - v * Math.sin(a);
    const Y = u * Math.sin(a) + v * Math.cos(a);
    const Z = (z - 0.5) * 1.25;
    return [w / 2 + X * S, h / 2 + 6 - (Z * Math.cos(e) + Y * Math.sin(e)) * S * 0.92, Y * Math.cos(e) - Z * Math.sin(e)];
  };
  const zs = (v: number) => (v - lo) / span;
  const u = (i: number) => -1 + (2 * i) / (n - 1);
  const P = g.z.map((row, r) => row.map((v, c) => project(u(c), u(r), zs(v))));
  const quads: { d: number; p: string; f: string }[] = [];
  for (let r = 0; r < n - 1; r++)
    for (let c = 0; c < n - 1; c++) {
      const q = [P[r][c], P[r][c + 1], P[r + 1][c + 1], P[r + 1][c]];
      const m = (g.z[r][c] + g.z[r][c + 1] + g.z[r + 1][c + 1] + g.z[r + 1][c]) / 4;
      quads.push({ d: q.reduce((s, k) => s + k[2], 0), p: q.map((k) => `${k[0].toFixed(1)},${k[1].toFixed(1)}`).join(' '), f: ramp((m - g.min) / (g.max - g.min || 1)) });
    }
  quads.sort((p, q) => q.d - p.d);
  // Walls behind the surface
  const bu = project(1, 0, 0)[2] > project(-1, 0, 0)[2] ? 1 : -1;
  const bv = project(0, 1, 0)[2] > project(0, -1, 0)[2] ? 1 : -1;
  const ln = (p: [number, number, number], q: [number, number, number], k: string, c = '#c9ced6') => <line key={k} x1={p[0]} y1={p[1]} x2={q[0]} y2={q[1]} stroke={c} />;
  const mx = x.marks ?? ticks(x.domain[0], x.domain[1], 4).map((v) => ({ v, t: tick(v) }));
  const my = y.marks ?? ticks(y.domain[0], y.domain[1], 4).map((v) => ({ v, t: tick(v) }));
  const ux = (v: number) => -1 + (2 * (v - x.domain[0])) / (x.domain[1] - x.domain[0]);
  const vy = (v: number) => -1 + (2 * (v - y.domain[0])) / (y.domain[1] - y.domain[0]);
  const out = (p: [number, number, number], q: [number, number, number], d: number): [number, number] => {
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    return [q[0] + ((q[0] - p[0]) / l) * d, q[1] + ((q[1] - p[1]) / l) * d];
  };
  const anchor = (p: [number, number, number], q: [number, number, number]) => (Math.abs(q[0] - p[0]) < 6 ? 'middle' : q[0] > p[0] ? 'start' : 'end');
  const step = Math.max(1, Math.round((n - 1) / 20));
  const wire = (pts: [number, number, number][]) => pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('');
  void wire;
  void step;
  const zu = -bu;
  const zv = bv;
  return (
    <svg
      className="plot surface"
      viewBox={`0 0 ${w} ${h}`}
      fontFamily={FONT}
      fontSize={11}
      onPointerDown={(ev) => {
        (ev.currentTarget as SVGSVGElement).setPointerCapture(ev.pointerId);
        drag.current = { x: ev.clientX, y: ev.clientY, a, e };
      }}
      onPointerMove={(ev) => {
        const d = drag.current;
        if (!d) return;
        setRot({ a: d.a + (ev.clientX - d.x) * 0.01, e: Math.min(1.45, Math.max(0.08, d.e + (ev.clientY - d.y) * 0.008)) });
      }}
      onPointerUp={() => (drag.current = null)}
    >
      <rect x={0} y={0} width={w} height={h} fill="#ffffff" />
      {tz.map((t) => (
        <g key={t}>
          {ln(project(bu, -1, zs(t)), project(bu, 1, zs(t)), `a${t}`)}
          {ln(project(-1, bv, zs(t)), project(1, bv, zs(t)), `b${t}`)}
        </g>
      ))}
      {mx.map((m) => ln(project(ux(m.v), -1, 0), project(ux(m.v), 1, 0), `x${m.v}`))}
      {my.map((m) => ln(project(-1, vy(m.v), 0), project(1, vy(m.v), 0), `y${m.v}`))}
      {ln(project(-1, -1, 0), project(1, -1, 0), 'e1', '#9aa0a8')}
      {ln(project(-1, 1, 0), project(1, 1, 0), 'e2', '#9aa0a8')}
      {ln(project(-1, -1, 0), project(-1, 1, 0), 'e3', '#9aa0a8')}
      {ln(project(1, -1, 0), project(1, 1, 0), 'e4', '#9aa0a8')}
      {ln(project(zu, zv, 0), project(zu, zv, 1), 'e5', '#9aa0a8')}
      {ln(project(bu, bv, 0), project(bu, bv, 1), 'e6', '#9aa0a8')}
      {quads.map((q, i) => (
        <polygon key={i} points={q.p} fill={q.f} stroke="#20242a" strokeOpacity={0.28} strokeWidth={0.5} strokeLinejoin="round" />
      ))}
      {mx.map((m) => {
        const p = project(ux(m.v), bv, 0);
        const q = project(ux(m.v), -bv, 0);
        const [tx, ty] = out(p, q, 11);
        return (
          <text key={m.v} x={tx} y={ty + 4} textAnchor={anchor(p, q)} fill={INK}>
            {m.t}
          </text>
        );
      })}
      {my.map((m) => {
        const p = project(bu, vy(m.v), 0);
        const q = project(-bu, vy(m.v), 0);
        const [tx, ty] = out(p, q, 11);
        return (
          <text key={m.v} x={tx} y={ty + 4} textAnchor={anchor(p, q)} fill={INK}>
            {m.t}
          </text>
        );
      })}
      {tz.map((t) => {
        const q = project(zu, zv, zs(t));
        const right = q[0] > w / 2;
        return (
          <text key={t} x={q[0] + (right ? 8 : -8)} y={q[1] + 4} textAnchor={right ? 'start' : 'end'} fill={INK}>
            {tick(t)}
          </text>
        );
      })}
      {(() => {
        const px = out(project(0, bv, 0), project(0, -bv, 0), 38);
        const py = out(project(bu, 0, 0), project(-bu, 0, 0), 42);
        const side = (q: [number, number], len: number): { x: number; a: 'start' | 'middle' | 'end' } => {
          const wide = len * 6.4;
          if (Math.abs(q[0] - w / 2) < 40) return { x: q[0], a: 'middle' };
          return q[0] < w / 2 ? { x: Math.max(wide + 6, q[0] + 26), a: 'end' } : { x: Math.min(w - wide - 6, q[0] - 26), a: 'start' };
        };
        const tx = side(px, x.label.length);
        const ty = side(py, y.label.length);
        const pz = project(zu, zv, 1);
        const clamp = (v: number, len: number) => Math.min(w - len * 3.3, Math.max(len * 3.3, v));
        return (
          <>
            <text x={tx.x} y={Math.min(h - 6, px[1] + 6)} textAnchor={tx.a} fontSize={12} fill={INK}>
              {x.label}
            </text>
            <text x={ty.x} y={Math.min(h - 6, py[1] + 6)} textAnchor={ty.a} fontSize={12} fill={INK}>
              {y.label}
            </text>
            <text x={clamp(pz[0], zLabel.length)} y={Math.max(14, pz[1] - 14)} textAnchor="middle" fontSize={12} fill={INK}>
              {zLabel}
            </text>
          </>
        );
      })()}
    </svg>
  );
}

/** Fitted lines over a factor, with confidence bands. */
export function LinePlot({ series, x, y, w, h, legend }: { series: { name: string; pts: { x: number; y: number; lo: number | null; hi: number | null }[]; discrete?: boolean }[]; x: Axis; y: Axis; w?: number; h?: number; legend?: string }) {
  return (
    <Plot x={x} y={y} w={w} h={h} grid>
      {(sx, sy) => (
        <>
          {series.map((s, i) => {
            const c = COLORS[i % COLORS.length];
            const band = s.pts.every((p) => p.lo !== null);
            const line = s.pts.map((p): [number, number] => [sx(p.x), sy(p.y)]);
            return (
              <g key={i}>
                {band && !s.discrete && <path d={`${poly(s.pts.map((p) => [sx(p.x), sy(p.hi!)]))}${poly([...s.pts].reverse().map((p) => [sx(p.x), sy(p.lo!)])).replace('M', 'L')}Z`} fill={c} fillOpacity={0.13} />}
                <path d={poly(line)} fill="none" stroke={c} strokeWidth={2} />
                {s.discrete && s.pts.map((p, j) => <g key={j}>{band && <line x1={sx(p.x)} x2={sx(p.x)} y1={sy(p.lo!)} y2={sy(p.hi!)} stroke={c} strokeWidth={1.3} />}<circle cx={sx(p.x)} cy={sy(p.y)} r={4} fill={c} /></g>)}
              </g>
            );
          })}
          {legend !== undefined && (
            <g>
              {series.map((s, i) => (
                <g key={i} transform={`translate(${sx(x.domain[0]) + 10} ${24 + i * 16})`}>
                  <line x1={0} x2={18} y1={0} y2={0} stroke={COLORS[i % COLORS.length]} strokeWidth={2.4} />
                  <text x={24} y={4} fill={INK} stroke="#ffffff" strokeWidth={3} paintOrder="stroke">
                    {s.name}
                  </text>
                </g>
              ))}
            </g>
          )}
        </>
      )}
    </Plot>
  );
}

/** Horizontal bars, largest first, with a reference line. */
export function Pareto({ bars, limit, label, w = 460 }: { bars: { name: string; v: number; on: boolean; sign: number }[]; limit?: number; label: string; w?: number }) {
  const h = 52 + bars.length * 19;
  const mx = Math.max(limit ?? 0, ...bars.map((b) => b.v)) * 1.06 || 1;
  const left = 22 + Math.max(...bars.map((b) => b.name.length)) * 7;
  const sx = scale(0, mx, left, w - 14);
  return (
    <svg className="plot" viewBox={`0 0 ${w} ${h}`} fontFamily={FONT} fontSize={11}>
      <rect x={0} y={0} width={w} height={h} fill="#ffffff" />
      {bars.map((b, i) => (
        <g key={b.name}>
          <rect x={left} y={10 + i * 19} width={Math.max(0.5, sx(b.v) - left)} height={13} fill={b.sign < 0 ? COLORS[1] : COLORS[0]} fillOpacity={b.on ? 0.95 : 0.35} />
          <text x={left - 6} y={20.5 + i * 19} textAnchor="end" fill={INK}>
            {b.name}
          </text>
        </g>
      ))}
      <line x1={left} x2={left} y1={6} y2={h - 38} stroke="#9aa0a8" />
      {limit !== undefined && <line x1={sx(limit)} x2={sx(limit)} y1={6} y2={h - 38} stroke="#c0392b" strokeDasharray="4 3" />}
      {ticks(0, mx, 5).map((t) => (
        <text key={t} x={sx(t)} y={h - 25} textAnchor="middle" fill={GREY}>
          {tick(t)}
        </text>
      ))}
      <text x={(left + w - 14) / 2} y={h - 7} textAnchor="middle" fontSize={12} fill={INK}>
        {label}
      </text>
    </svg>
  );
}
