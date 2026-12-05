import { defineConfig } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  root: path.dirname(fileURLToPath(import.meta.url)),
  base: './',
  optimizeDeps: { exclude: ['@peterspackman/occjs', 'xtb-wasm'] },
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    outDir: path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist'),
    emptyOutDir: true,
    sourcemap: false,
  },
});
