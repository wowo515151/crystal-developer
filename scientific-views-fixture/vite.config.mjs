import { defineConfig } from 'vite';
import path from 'node:path';
import { readFileSync } from 'node:fs';
const sourceCommit = process.env.GITHUB_SHA;
if (!/^[a-f0-9]{40}$/.test(sourceCommit ?? '')) throw new Error('Actual hosted source identity required');
const workspace = JSON.parse(readFileSync('package.json', 'utf8')), sdk = JSON.parse(readFileSync('packages/sdk/package.json', 'utf8'));
export default defineConfig({ root: path.resolve('scientific-views-fixture'), publicDir: path.resolve('apps/web/public'), base: '/crystal-developer/',
  define: { __SCIENTIFIC_IDENTITY__: JSON.stringify({ releaseId: 'hosted-candidate:' + sourceCommit, sourceCommit, sdkVersion: sdk.version, runtimeVersion: workspace.dependencies['quickjs-emscripten-core'] }) },
  worker: { format: 'iife', rollupOptions: { output: { inlineDynamicImports: true } } },
  build: { outDir: path.resolve('.scientific-views-dist'), emptyOutDir: true, target: 'es2022', assetsInlineLimit: 0, sourcemap: true } });
