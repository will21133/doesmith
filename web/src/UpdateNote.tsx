// Version of the app and, when the user asks, whether there is a newer one.
import { useEffect, useState } from 'react';
import { getLang, useLang } from './i18n.ts';

interface UpdateState {
  version: string;
  auto: boolean;
  latest: string | null;
  newer: boolean;
  failed: boolean;
}

const call = async (path: string, body?: object): Promise<UpdateState> => {
  const r = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
};

export function UpdateNote({ app }: { app: string }) {
  useLang();
  const L = (en: string, zh: string) => (getLang() === 'zh' ? zh : en);
  const [s, setS] = useState<UpdateState | null>(null);
  const [asked, setAsked] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    call('/api/update').then(setS, () => {});
  }, []);
  if (!s) return null;
  const ask = (body: object) => {
    setBusy(true);
    call('/api/update', body)
      .then((x) => (setS(x), setAsked(true)), () => setS({ ...s, failed: true }))
      .finally(() => setBusy(false));
  };
  return (
    <span className="update-note">
      <span>
        {app} {s.version}
      </span>
      {s.newer ? (
        <button type="button" className="update-new" onClick={() => void call('/api/update', { open: true }).catch(() => {})}>
          {L(`Version ${s.latest} is out. Open the download page`, `有新版本 ${s.latest}，打开下载页`)}
        </button>
      ) : (
        <button type="button" className="update-link" disabled={busy} onClick={() => ask({ check: true })}>
          {busy ? L('Checking…', '正在检查…') : L('Check for a new version', '检查新版本')}
        </button>
      )}
      {asked && !busy && !s.newer && <span role="status">{s.failed ? L('No answer from GitHub. Try again later.', '没有连上 GitHub，请稍后再试。') : L('This is the newest version.', '已是最新版本。')}</span>}
      {(asked || s.auto || s.newer) && (
        <label title={L('Asks GitHub for the newest version number. Nothing about you or your files is sent.', '只向 GitHub 询问最新的版本号，不会发送你的任何信息或文件。')}>
          <input type="checkbox" checked={s.auto} disabled={busy} onChange={(e) => ask({ auto: e.target.checked })} />
          {L('Check once a day', '每天自动检查一次')}
        </label>
      )}
    </span>
  );
}
