// Start page: projects on this computer, open a data file or project, example.
import { UpdateNote } from './UpdateNote.tsx';
import { useEffect, useRef, useState } from 'react';
import { FolderOpen, Plus, FileUp, MoreHorizontal, BookOpen, Languages, Plug } from 'lucide-react';
import { api, fileBase64, type ProjectInfo } from './api.ts';
import { t, errText, getLang, setLang, useLang, L, fmtDate } from './i18n.ts';
import { Confirm, Menu, toast } from './ui.tsx';
import { AIDialog, Logo } from './dialogs.tsx';
import exampleEn from './images/example-en.png';
import exampleZh from './images/example-zh.png';
import { DesktopLink, ONLINE } from './online.tsx';

export function Home({ onOpen }: { onOpen: (id: string) => void }) {
  useLang();
  const [list, setList] = useState<ProjectInfo[] | null>(null);
  const [dialog, setDialog] = useState<null | 'ai' | { del: ProjectInfo }>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const refresh = () => api.list().then(setList, (e) => toast(errText(e), 'error'));
  useEffect(() => {
    void refresh();
  }, []);

  const create = () => api.create({ lang: getLang() }).then((r) => onOpen(r.id), (e) => toast(errText(e), 'error'));
  const importFile = async (f: File) => {
    try {
      onOpen((await api.importProject({ data: await fileBase64(f) })).id);
    } catch (e) {
      toast(errText(e), 'error');
    }
  };


  return (
    <div
      className="home"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const f = e.dataTransfer.files[0];
        if (f) void importFile(f);
      }}
    >
      <header className="home-top">
        <Logo />
        <span className="spacer" />
        {ONLINE ? <DesktopLink app="doesmith" className="btn ghost" size={14} /> : (<button type="button" className="btn ghost" onClick={() => setDialog('ai')}>
          <Plug size={14} /> {L('Connect AI', '连接 AI')}
        </button>)}
        <button type="button" className="btn ghost" title={L('Language', '语言')} onClick={() => setLang(getLang() === 'zh' ? 'en' : 'zh')}>
          <Languages size={14} /> {getLang() === 'zh' ? 'English' : '中文'}
        </button>
      </header>
      <main className={`home-main${list?.length === 0 ? ' first' : ''}`}>
        <div className="home-intro">
          <h1>{L('Design of experiments', '试验设计与分析')}</h1>
          <p className="muted">{L('Choose the factors, get a run sheet with as few runs as possible, enter the results, and see which factors matter and which settings are best.', '选好因素，用尽量少的试验次数生成试验表；填入结果，就能看到哪些因素重要、最佳条件是什么。')}</p>
          <div className="home-actions">
            <button type="button" className="btn primary" onClick={create}>
              <Plus size={14} /> {L('New experiment', '新建试验')}
            </button>
            <button type="button" className="btn" onClick={() => fileRef.current?.click()}>
              <FileUp size={14} /> {L('Open a project file', '打开项目文件')}
            </button>
            <button
              type="button"
              className="btn"
              onClick={() =>
                api.example(getLang()).then(
                  (r) => onOpen(r.id),
                  (e) => toast(errText(e), 'error'),
                )
              }
            >
              <BookOpen size={14} /> {L('Try the example', '试试示例')}
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".doesmith"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void importFile(f);
              }}
            />
          </div>
          <p className="muted small">{L('Results from an earlier experiment? Make a new experiment, then import the table.', '已有试验结果？先新建试验，再导入表格。')}</p>
        </div>
        {list?.length === 0 ? (
          <figure className="home-example">
            <button type="button" onClick={() => void api.example(getLang()).then((r) => onOpen(r.id), (e) => toast(errText(e), 'error'))}>
              <img src={getLang() === 'zh' ? exampleZh : exampleEn} width={756} height={663} alt="" />
              <span>{getLang() === 'zh' ? '示例：3D 打印件的强度，17 次试验。点图片打开。' : 'Example: strength of 3D-printed parts, 17 runs. Click to open it.'}</span>
            </button>
          </figure>
        ) : (
        <section className="home-list">
          <h2>{L('Projects', '项目')}</h2>
          {list === null ? (
            <p className="muted">{L('Loading…', '载入中…')}</p>
          ) : (
            <ul className="project-cards">
              {list.map((p) => (
                <li key={p.id} className="project-card">
                  <button type="button" className="project-open" onClick={() => onOpen(p.id)}>
                    <span className="project-name">{p.name}</span>
                    <span className="project-meta">
                      {L(`${p.factors} factors`, `${p.factors} 个因素`)} · {p.runs ? L(`${p.done} of ${p.runs} runs done`, `已完成 ${p.done}/${p.runs} 次试验`) : L('no design yet', '尚未设计')}
                    </span>
                    <span className="project-date">
                      {fmtDate(p.modified, true)}
                    </span>
                  </button>
                  <Menu
                    align="right"
                    trigger={(open) => (
                      <button type="button" className="icon-btn" aria-label={L('More', '更多')} title={L('More', '更多')} onClick={open}>
                        <MoreHorizontal size={15} />
                      </button>
                    )}
                    items={[
                      { label: L('Duplicate', '复制'), run: () => api.duplicate(p.id, getLang()).then(refresh, (e) => toast(errText(e), 'error')) },
                      { label: t('delete'), danger: true, run: () => setDialog({ del: p }) },
                    ]}
                  />
                </li>
              ))}
            </ul>
          )}
          {!ONLINE && (<button type="button" className="link small data-folder" onClick={() => api.openDataFolder()}>
            <FolderOpen size={12} /> {L('Open the projects folder', '打开项目文件夹')}
          </button>)}
        </section>
        )}
      </main>
      <footer className="update-foot">
        <UpdateNote app="DOEsmith" />
      </footer>
      {dialog === 'ai' && <AIDialog onClose={() => setDialog(null)} />}
      {dialog && typeof dialog === 'object' && 'del' in dialog && (
        <Confirm
          title={L(`Delete “${dialog.del.name}”?`, `删除“${dialog.del.name}”？`)}
          body={ONLINE ? L('It is deleted from this browser and cannot be brought back.', '会从这个浏览器里删除，找不回来。') : L('The project moves to the .trash folder inside the projects folder, where it can be recovered.', '项目会移到项目文件夹里的 .trash 文件夹，可以找回。')}
          danger
          onClose={() => setDialog(null)}
          onConfirm={() => api.remove(dialog.del.id).then(refresh, (e) => toast(errText(e), 'error'))}
        />
      )}
    </div>
  );
}

