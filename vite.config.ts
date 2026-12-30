import { defineConfig, mergeConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { onlineConfig } from './online/vite.online.ts';

const online = onlineConfig({
  id: 'doesmith',
  title: 'DOEsmith online: design of experiments and response surfaces, free',
  text: 'Plan and analyse experiments in the browser: Box-Behnken, central composite, screening and orthogonal arrays, with ANOVA, lack of fit and optimum. 在线试验设计和响应面分析，免费，数据不上传。',
});

export default defineConfig(({ mode }) =>
  mergeConfig(
    {
      root: 'web',
      plugins: [react()],
      build: { outDir: '../dist', emptyOutDir: true, chunkSizeWarningLimit: 1200 },
      server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:5788' } },
    },
    mode === 'online' ? online : {},
  ),
);
