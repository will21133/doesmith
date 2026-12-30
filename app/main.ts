import { spawn } from 'node:child_process';
import { Store } from './store.ts';
import { makeServer } from './server.ts';

const PORT = Number(process.env.DOESMITH_PORT || 5788);
const store = new Store();
const server = makeServer(store, PORT);
// A calculation can keep the service busy for longer than the usual five seconds; a connection closed in that moment would lose a request
server.keepAliveTimeout = 0;
server.on('error', (e: any) => {
  if (e.code === 'EADDRINUSE') console.error(`Port ${PORT} is in use. DOEsmith may already be running: http://127.0.0.1:${PORT}`);
  else console.error(e);
  process.exit(1);
});
server.listen(PORT, '127.0.0.1', () => {
  console.log(`DOEsmith is running: http://127.0.0.1:${PORT}`);
  console.log(`Projects are saved in: ${store.root}`);
  if (process.argv.includes('--open')) {
    const url = `http://127.0.0.1:${PORT}`;
    const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open';
    spawn(cmd, [url], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  }
});
// Desktop app: quit when the window process exits
const parent = Number(process.env.DOESMITH_PARENT_PID || 0);
if (parent > 0) {
  setInterval(() => {
    try {
      process.kill(parent, 0);
    } catch {
      stop();
    }
  }, 2000).unref();
}
function stop() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
