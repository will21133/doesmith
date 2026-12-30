// Starts the online version: opens the browser's database, starts the service inside the page, then shows the interface.
import { existsSync, openDisk, request } from './platform.ts';
import { before, home, serve } from './program.ts';

const { kept, settled } = await openDisk(home);
serve();
(globalThis as any).__kept = kept;

const net = window.fetch.bind(window);
window.fetch = async (input: any, init: any = {}) => {
  const path = typeof input === 'string' ? input : String(input?.url ?? input);
  if (!path.startsWith('/api/')) return net(input, init);
  const method = (init.method ?? 'GET').toUpperCase();
  const ready = before?.(method, path, init.body);
  if (ready) await ready;
  const r = await request(method, path, init.body);
  if (method === 'GET' || !r.ok) return r;
  try {
    await settled();
    return r;
  } catch (e: any) {
    const [en, zh] = String(e.message).split(/(?=浏览器)/);
    return new Response(JSON.stringify({ error: en.trim(), zh }), { status: 507 });
  }
};

// The programs are made for a computer's screen. A phone shows the whole window, to be zoomed into
if (Math.min(screen.width, innerWidth) < 760) document.querySelector('meta[name=viewport]')?.setAttribute('content', 'width=1100');

void existsSync;
await import('../web/src/main.tsx');
