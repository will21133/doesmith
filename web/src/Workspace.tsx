// The project: four steps from factors to the best settings.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Undo2, Redo2, Download, Languages, Home as HomeIcon, Plug } from 'lucide-react';
import type { Change, Project } from '../../core/model.ts';
import { Boundary } from './Boundary.tsx';
import { fillFromTable } from '../../core/plan.ts';
import { api, fileBase64 } from './api.ts';
import { errText, getLang, L, setLang, t, useLang } from './i18n.ts';
import { clearToasts, Menu, toast } from './ui.tsx';
import { useProject, useProjectState, type ProjectState } from './state.ts';
import { AIDialog, Logo, savedToast } from './dialogs.tsx';
import { DesignPage } from './DesignPage.tsx';
import { RunsPage } from './RunsPage.tsx';
import { AnalysePage } from './AnalysePage.tsx';
import { OptimisePage } from './OptimisePage.tsx';
import { ImportDialog } from './ImportDialog.tsx';
import { reportFigures } from './figures.tsx';
import { DesktopLink, ONLINE } from './online.tsx';

export type Step = 'design' | 'runs' | 'analyse' | 'optimise';

export interface Ctx {
  s: ProjectState;
  p: Project;
  apply: (c: Change, label?: string, merge?: string) => boolean;
  dialog: (d: ReactNode) => void;
  go: (s: Step) => void;
  exportFile: (kind: string) => void;
  importFile: () => void;
  /** Response shown in the analysis */
  resp: string;
  setResp: (id: string) => void;
}

export const filled = (p: Project) => p.runs.filter((r) => !r.excluded && p.responses.every((q) => typeof q.values[r.id] === 'number')).length;

export function Workspace({ id, onClose }: { id: string; onClose: () => void }) {
  useLang();
  const { state, error } = useProjectState(id);
  if (error)
    return (
      <div className="center-msg">
        <p className="error">{error}</p>
        <button type="button" className="btn" onClick={onClose}>
          {L('All projects', '所有项目')}
        </button>
      </div>
    );
  if (!state) return <div className="center-msg muted">{L('Loading…', '载入中…')}</div>;
  return <Loaded s={state} onClose={onClose} />;
}

function Loaded({ s, onClose }: { s: ProjectState; onClose: () => void }) {
  useProject(s);
  const p = s.project;
  const done = filled(p);
  const [step, setStep] = useState<Step>(() => (!p.runs.length ? 'design' : done < p.runs.length / 2 ? 'runs' : 'analyse'));
  const go = useCallback((x: Step) => (clearToasts(), setStep(x)), []);
  const [dialogNode, dialog] = useState<ReactNode>(null);
  const [respId, setRespId] = useState('');
  const setResp = useCallback((x: string) => (clearToasts(), setRespId(x)), []);
  const fileRef = useRef<HTMLInputElement>(null);
  const resp = p.responses.some((r) => r.id === respId) ? respId : (p.responses[0]?.id ?? '');

  useEffect(() => {
    s.onExternal = () => toast(L('Updated by an AI assistant or another window', '已由 AI 助手或另一个窗口更新'));
    return () => {
      s.onExternal = undefined;
    };
  }, [s]);
  const apply = useCallback((c: Change, label = '', merge?: string) => s.apply(c, label, merge), [s]);
  const exportFile = useCallback(
    async (kind: string) => {
      try {
        const figures = kind === 'docx' ? await reportFigures(s.project) : undefined;
        savedToast(await api.export(s.id, { kind, lang: getLang(), figures }));
      } catch (e) {
        toast(errText(e), 'error');
      }
    },
    [s],
  );
  const importTable = async (f: File) => {
    try {
      const { columns } = await api.readTable(f.name, await fileBase64(f));
      // The filled-in run sheet of this project: keep the design, take the results
      const own = fillFromTable(s.project, columns);
      if (own?.cells.length) {
        apply({ cells: own.cells }, L('Fill in results', '填入结果'));
        toast(L(`${own.cells.length} results entered from your run sheet`, `已从试验记录表填入 ${own.cells.length} 个结果`));
        return go('runs');
      }
      dialog(<ImportDialog source={f.name} columns={columns} p={s.project} onClose={() => dialog(null)} onDone={(c) => {
        dialog(null);
        // A project without a name of its own takes that of the file
        const own = /^(New experiment|New project|新试验|新项目)( \(?\d+\)?)?$/.test(s.project.name) ? { name: f.name.replace(/\.[^.]+$/, '').slice(0, 200) || s.project.name } : {};
        apply({ ...c, set: { ...c.set, ...own } }, L('Import runs', '导入试验'));
        go('analyse');
      }} />);
    } catch (e) {
      toast(errText(e), 'error');
    }
  };
  const ctx: Ctx = useMemo(() => ({ s, p, apply, dialog, go, exportFile: (k) => void exportFile(k), importFile: () => fileRef.current?.click(), resp, setResp }), [s, p, apply, exportFile, resp]);

  useEffect(() => {
    const cmd = (c: string) => {
      if (c === 'undo') s.undo();
      else if (c === 'redo') s.redo();
      else if (c === 'import') fileRef.current?.click();
      else if (c === 'exportResults') void exportFile('docx');
      else if (c === 'exportProject') void exportFile('project');
    };
    (window as any).__doesmithEditor = cmd;
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || !(e.metaKey || e.ctrlKey)) return;
      const k = e.key.toLowerCase();
      if (k === 'z') (e.preventDefault(), e.shiftKey ? s.redo() : s.undo());
      else if (k === 'y') (e.preventDefault(), s.redo());
    };
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('keydown', key);
      (window as any).__doesmithEditor = undefined;
    };
  }, [s, exportFile]);

  const steps: { id: Step; label: string; sub?: string; ok: boolean }[] = [
    { id: 'design', label: L('Design', '设计'), sub: p.runs.length ? L(`${p.runs.length} runs`, `${p.runs.length} 次`) : undefined, ok: p.runs.length > 0 },
    { id: 'runs', label: L('Runs and results', '试验与结果'), sub: p.runs.length ? `${done}/${p.runs.length}` : undefined, ok: p.runs.length > 0 && done === p.runs.filter((r) => !r.excluded).length },
    { id: 'analyse', label: L('Analysis', '分析'), ok: false },
    { id: 'optimise', label: L('Best settings', '最佳条件'), ok: false },
  ];
  return (
    <div
      className="ws"
      onDragOver={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        void importTable(e.dataTransfer.files[0]);
      }}
    >
      <header className="topbar">
        <button type="button" className="icon-btn" title={L('All projects', '所有项目')} aria-label={L('All projects', '所有项目')} onClick={onClose}>
          <HomeIcon size={15} />
        </button>
        <Logo small />
        <ProjectName p={p} apply={apply} />
        <button type="button" className="icon-btn" title={`${L('Undo', '撤销')}${s.undoLabel ? ': ' + s.undoLabel : ''}`} aria-label={L('Undo', '撤销')} disabled={!s.canUndo} onClick={() => s.undo()}>
          <Undo2 size={15} />
        </button>
        <button type="button" className="icon-btn" title={L('Redo', '重做')} aria-label={L('Redo', '重做')} disabled={!s.canRedo} onClick={() => s.redo()}>
          <Redo2 size={15} />
        </button>
        <span className={`save-status ${s.status}`}>{s.status === 'saving' ? L('Saving…', '保存中…') : s.status === 'error' ? t('saveFailed') : L('Saved', '已保存')}</span>
        <span className="spacer" />
        {ONLINE ? <DesktopLink app="doesmith" className="btn ghost" size={14} /> : (<button type="button" className="btn ghost" onClick={() => dialog(<AIDialog onClose={() => dialog(null)} />)}>
          <Plug size={14} /> {L('Connect AI', '连接 AI')}
        </button>)}
        <Menu
          align="right"
          trigger={(open) => (
            <button type="button" className="btn ghost" onClick={open}>
              <Download size={14} /> {L('Export', '导出')}
            </button>
          )}
          items={[
            { label: L('Run sheet to fill in (Word)', '试验记录表，供填写（Word）'), run: () => void exportFile('runsheet-docx') },
            { label: L('Run sheet to fill in (Excel)', '试验记录表，供填写（Excel）'), run: () => void exportFile('runsheet-xlsx') },
            { label: L('Report with tables and plots (Word)', '报告：文字、表格和图（Word）'), run: () => void exportFile('docx') },
            { label: L('All tables (Excel)', '所有表格（Excel）'), run: () => void exportFile('xlsx') },
            { label: L('Runs and results (CSV)', '试验与结果（CSV）'), run: () => void exportFile('csv') },
            { label: L('R script', 'R 脚本'), run: () => void exportFile('r') },
            { label: L('Project file (.doesmith)', '项目文件（.doesmith）'), run: () => void exportFile('project') },
          ]}
        />
        <button type="button" className="icon-btn" title={L('Language: 中文', '语言：English')} aria-label={L('Language', '语言')} onClick={() => setLang(getLang() === 'zh' ? 'en' : 'zh')}>
          <Languages size={15} />
        </button>
      </header>
      <nav className="steps" role="tablist">
        {steps.map((x, i) => (
          <button key={x.id} type="button" role="tab" aria-selected={step === x.id} className={`step${step === x.id ? ' on' : ''}${x.ok ? ' done' : ''}`} onClick={() => go(x.id)}>
            <span className="n">{i + 1}</span>
            {x.label}
            {x.sub && <span className="small">{x.sub}</span>}
          </button>
        ))}
      </nav>
      <main className="ws-main" key={step}>
        <Boundary key={step} onUndo={s.canUndo ? () => s.undo() : undefined}>
          {step === 'design' && <DesignPage ctx={ctx} />}
          {step === 'runs' && <RunsPage ctx={ctx} />}
          {step === 'analyse' && <AnalysePage key={resp} ctx={ctx} />}
          {step === 'optimise' && <OptimisePage ctx={ctx} />}
        </Boundary>
      </main>
      <input
        ref={fileRef}
        type="file"
        accept=".csv,.tsv,.txt,.xlsx,.sav"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void importTable(f);
        }}
      />
      {dialogNode}
    </div>
  );
}

function ProjectName({ p, apply }: { p: Project; apply: Ctx['apply'] }) {
  const [v, setV] = useState(p.name);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!editing) setV(p.name);
  }, [p.name, editing]);
  return (
    <input
      className="project-title"
      value={v}
      aria-label={L('Project name', '项目名称')}
      title={p.name}
      style={{ width: `calc(${Math.min(48, Math.max(10, [...v].reduce((n, ch) => n + (ch > '⿿' ? 2 : 1), 0) + 2))}ch + 12px)` }}
      onFocus={() => setEditing(true)}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => {
        setEditing(false);
        const n = v.trim();
        if (n && n !== p.name) apply({ set: { name: n.slice(0, 200) } }, L('Rename', '重命名'));
        else setV(p.name);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur();
      }}
    />
  );
}
