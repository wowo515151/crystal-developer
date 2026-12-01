import { defineConfig } from 'vite';
import path from 'node:path';
import { releaseHTMLInputs } from '../../scripts/release-entries.mjs';
export default defineConfig({
  root: path.resolve('apps/web'), base: '/crystal-developer/',
  build: { outDir: path.resolve('dist'), emptyOutDir: true, sourcemap: true,
    rollupOptions: { input: Object.fromEntries(Object.entries(releaseHTMLInputs).map(([name, file]) => [name, path.resolve(file)])) } },
  worker: { format: 'iife', rollupOptions: { output: { inlineDynamicImports: true } } },
});
