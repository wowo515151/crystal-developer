import { defineConfig } from 'vite';
import path from 'node:path';
export default defineConfig({ root: path.resolve('data-packs-fixture'), publicDir: path.resolve('apps/web/public'), base: '/crystal-developer/', build: { outDir: path.resolve('.data-packs-dist'), emptyOutDir: true } });
