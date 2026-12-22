// Self-test of an installed app (CI): example project, model, optimum, files with plots.
import { api } from './api.ts';
import { fitResponse } from '../../core/regress.ts';
import { optimize } from '../../core/analysis.ts';
import { reportFigures } from './figures.tsx';

export async function runSelftest() {
  const out: Record<string, unknown> = {};
  try {
    const { id } = await api.example('en');
    const { project } = await api.get(id);
    const f = fitResponse(project, project.responses[0]);
    out.r2 = f.r2;
    out.runs = project.runs.length;
    out.desirability = optimize(project).solutions[0].desirability;
    const figures = await reportFigures(project);
    out.figures = figures.length;
    out.docx = (await api.export(id, { kind: 'docx', lang: 'en', figures })).name;
    out.xlsx = (await api.export(id, { kind: 'xlsx', lang: 'zh' })).name;
    out.ok = out.runs === 17 && Math.abs(f.r2 - 0.9955) < 0.0005 && figures.length >= 6;
    out.step = 'done';
  } catch (e) {
    out.ok = false;
    out.step = 'error';
    out.error = String((e as Error)?.message ?? e);
  }
  await api.selftest(out).catch(() => {});
}
