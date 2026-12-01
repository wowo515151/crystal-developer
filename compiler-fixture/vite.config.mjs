import { defineConfig } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.dirname(fileURLToPath(import.meta.url));
// The pinned Monaco public customWorkerPath hook uses importScripts. Its
// compiler and policy extension are bundled classic Workers, without eval.
export default defineConfig({ root, base: '/crystal-developer/', worker: {
  format: 'iife', rolldownOptions: { output: { inlineDynamicImports: true } }
},
  build: { outDir: path.resolve(root, '../.compiler-dist'), emptyOutDir: true,
    target: 'es2022', assetsInlineLimit: 0, sourcemap: true } });
