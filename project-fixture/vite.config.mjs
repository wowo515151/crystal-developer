import { defineConfig } from 'vite';
import path from 'node:path';
export default defineConfig({ root: path.resolve('project-fixture'), base: '/crystal-developer/', build: { outDir: path.resolve('.project-dist'), emptyOutDir: true } });
