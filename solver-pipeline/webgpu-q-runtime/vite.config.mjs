import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const siteRoot = path.join(here, 'site');
const stageRoot = path.resolve(process.env.WEBGPUQ_STAGE_ROOT || '.runtime/webgpu-q-runtime');
const upstreamRoot = path.join(stageRoot, 'upstream', 'src');

const sourceExtensionBridge = {
  name: 'webgpu-q-pinned-js-extension-bridge',
  enforce: 'pre',
  resolveId(source, importer) {
    if (!importer || !source.startsWith('.') || !source.endsWith('.js')) return null;
    const importerFile = importer.split('?')[0];
    if (!importerFile.startsWith(upstreamRoot + path.sep)) return null;
    const candidate = path.resolve(path.dirname(importerFile), `${source.slice(0, -3)}.ts`);
    if (!candidate.startsWith(upstreamRoot + path.sep) || !existsSync(candidate)) return null;
    return candidate;
  }
};

export default defineConfig({
  root: siteRoot,
  publicDir: path.join(stageRoot, 'render-public'),
  base: './',
  plugins: [sourceExtensionBridge],
  resolve: {
    alias: [{ find: '@webgpuq/', replacement: `${upstreamRoot}${path.sep}` }]
  },
  assetsInclude: ['**/*.wgsl'],
  worker: { format: 'es' },
  build: {
    outDir: path.join(stageRoot, 'dist'),
    emptyOutDir: true,
    sourcemap: false,
    target: 'esnext',
    rollupOptions: { input: path.join(siteRoot, 'index.html') }
  }
});
