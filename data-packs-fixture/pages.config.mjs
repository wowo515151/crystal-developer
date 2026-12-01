import { defineConfig } from 'vite';
import path from 'node:path';
export default defineConfig({ publicDir: false, build: { outDir: path.resolve('.catalogue-pages-probe'), emptyOutDir: true, sourcemap: false,
  lib: { entry: path.resolve('data-packs-fixture/pages-entry.ts'), name: 'CatalogueBrowserEvidence', formats: ['iife'], fileName: () => 'catalogue-probe.js' } } });
