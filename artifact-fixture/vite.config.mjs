import { defineConfig } from 'vite';
import path from 'node:path';
export default defineConfig({ root: path.resolve('artifact-fixture'), base: '/crystal-developer/',
  build: { outDir: path.resolve('.artifact-dist'), emptyOutDir: true } });
