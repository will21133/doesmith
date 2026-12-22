import { useCallback, useEffect, useState } from 'react';
import { Home } from './Home.tsx';
import { Workspace } from './Workspace.tsx';
import { Toasts } from './ui.tsx';
import { runSelftest } from './selftest.ts';

/** The open project lives in the URL hash so a reload keeps it. */
function readHash() {
  const m = location.hash.match(/^#\/p\/([A-Za-z0-9_-]{1,64})$/);
  return m ? m[1] : null;
}

export function App() {
  const [id, setId] = useState<string | null>(readHash());
  useEffect(() => {
    const f = () => setId(readHash());
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, []);
  const open = useCallback((pid: string | null) => {
    location.hash = pid ? `#/p/${pid}` : '';
    setId(pid);
  }, []);

  // Commands from the native menu of the desktop app
  useEffect(() => {
    (window as any).__doesmith = {
      command: (cmd: string) => {
        // Undo inside a text field undoes the typing, not the coding
        const el = document.activeElement as HTMLElement | null;
        if ((cmd === 'undo' || cmd === 'redo') && el && (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT')) {
          document.execCommand(cmd);
          return;
        }
        if (cmd === 'home') return open(null);
        (window as any).__doesmithEditor?.(cmd);
      },
    };
    if (new URLSearchParams(location.search).get('selftest') === '1') runSelftest();
  }, [open]);

  return (
    <>
      {id ? <Workspace key={id} id={id} onClose={() => open(null)} /> : <Home onOpen={open} />}
      <Toasts />
    </>
  );
}
