// Build of the online version (npm run online): the service is part of the page, see platform.ts.
import type { Plugin, UserConfig } from 'vite';
import { fileURLToPath } from 'node:url';

export interface Page { id: string; title: string; text: string; policy?: string; alias?: { find: string; replacement: string }[] }

const here = (f: string) => fileURLToPath(new URL(f, import.meta.url));

export function onlineConfig(p: Page): UserConfig {
  const url = `https://will21133.github.io/${p.id}/online/`;
  const csp = `default-src 'none'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; script-src 'self' ${p.policy ?? ''}; worker-src 'self' blob:; connect-src 'self'; base-uri 'none'; form-action 'none'`.replace(/ +;/g, ';');
  const page: Plugin = {
    name: 'online-page',
    transformIndexHtml: {
      order: 'pre',
      handler: (html) =>
        html
          .replace(/<title>.*?<\/title>/s, `<title>${p.title}</title>`)
          .replace(/<meta name="description"[^>]*>/, '')
          .replace('</head>', `  <meta name="description" content="${p.text}" />
    <link rel="canonical" href="${url}" />
    <meta property="og:title" content="${p.title}" />
    <meta property="og:description" content="${p.text}" />
    <meta property="og:url" content="${url}" />
    <meta http-equiv="Content-Security-Policy" content="${csp}" />
  </head>`)
          .replace('src="/src/main.tsx"', 'src="../online/start.ts"'),
    },
  };
  return {
    base: './',
    plugins: [page],
    resolve: { alias: [{ find: /^node:(fs|path|os|url|zlib|http|child_process|module)$/, replacement: here('./platform.ts') }, { find: './UpdateNote.tsx', replacement: here('./OnlineNote.tsx') }, ...(p.alias ?? [])] },
    build: { outDir: '../dist-online', emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 4000 },
  };
}
