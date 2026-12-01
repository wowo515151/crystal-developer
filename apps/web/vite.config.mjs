import { defineConfig } from 'vite';
import path from 'node:path';
export default defineConfig({
  root: path.resolve('apps/web'), base: '/crystal-developer/',
  build: { outDir: path.resolve('dist'), emptyOutDir: true, sourcemap: true },
  worker: { format: 'iife', rollupOptions: { output: { inlineDynamicImports: true } } },
});
