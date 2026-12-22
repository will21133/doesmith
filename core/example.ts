// Example project: strength and print time of a 3D-printed part, Box–Behnken design. Invented data.
import { newId, responseSchema, type Factor, type Project } from './model.ts';
import { APP_VERSION } from './model.ts';
import { makeRuns } from './plan.ts';
import { codeRun } from './terms.ts';
import { rng } from './random.ts';
import { qnorm } from './dist.ts';

export function exampleProject(lang: 'en' | 'zh'): Project {
  const zh = lang === 'zh';
  const f = (name: string, unit: string, low: number, high: number): Factor => ({ id: newId(), name, unit, type: 'numeric', low, high, levels: [] });
  const factors = [f(zh ? '喷嘴温度' : 'Nozzle temperature', '°C', 200, 230), f(zh ? '层高' : 'Layer height', 'mm', 0.1, 0.3), f(zh ? '打印速度' : 'Print speed', 'mm/s', 40, 80)];
  const design = { kind: 'bbd' as const, centerPoints: 5, seed: 7 };
  const { runs, factors: fs } = makeRuns(factors, design);
  const rand = rng(42);
  const z = () => qnorm(Math.min(1 - 1e-9, Math.max(1e-9, rand())));
  const strength: Record<string, number> = {};
  const time: Record<string, number> = {};
  for (const r of runs) {
    const [a, b, c] = codeRun(fs, r);
    strength[r.id] = Math.round((47.5 + 2.6 * a - 3.4 * b - 1.5 * c + 1.4 * a * c - 3.1 * a * a - 1.9 * b * b - 0.8 * c * c + 0.55 * z()) * 10) / 10;
    time[r.id] = Math.round(62 - 17 * b - 11 * c + 4.5 * b * c + 5.5 * b * b + 2.4 * c * c + 0.9 * z());
  }
  return {
    app: 'doesmith',
    format: 1,
    version: APP_VERSION,
    name: zh ? '示例：3D 打印件的强度' : 'Example: strength of a 3D-printed part',
    notes: zh ? '虚构数据，仅用于演示。' : 'Invented data, for demonstration only.',
    factors: fs,
    design,
    runs,
    responses: [
      responseSchema.parse({ id: newId(), name: zh ? '拉伸强度' : 'Tensile strength', unit: 'MPa', values: strength, goal: { kind: 'max', importance: 5 } }),
      responseSchema.parse({ id: newId(), name: zh ? '打印时间' : 'Print time', unit: 'min', values: time, goal: { kind: 'min', importance: 3 } }),
    ],
    limits: {},
    alphaLevel: 0.05,
    constants: '',
    power: null,
  };
}
