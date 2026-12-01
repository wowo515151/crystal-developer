import { defineConfig } from 'vite';
import path from 'node:path';
export default defineConfig({ root: path.resolve('data-packs-fixture'), base: '/crystal-developer/', build: { outDir: path.resolve('.data-packs-dist'), emptyOutDir: true } });
