import path from 'node:path';
import { defineConfig } from 'vite';
export default defineConfig({ root: path.resolve('tests/models-rbf'), base: '/crystal-developer/', publicDir: false,
  build: { target: 'es2022', outDir: path.resolve('dist-model-rbf-native'), emptyOutDir: true, sourcemap: false } });
