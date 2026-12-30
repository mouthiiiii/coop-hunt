import { defineConfig } from 'vite';

export default defineConfig({
  root: 'client',
  build: { outDir: '../dist', emptyOutDir: true, chunkSizeWarningLimit: 1200 },
  server: { port: 5281, proxy: { '/ws': { target: 'ws://127.0.0.1:5280', ws: true } } },
});
