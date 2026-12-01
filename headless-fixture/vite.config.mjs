import { defineConfig } from 'vite';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = process.cwd().replaceAll('\\', '/');
const sourceCommit = process.env.GITHUB_SHA;
const flag = process.env.HEADLESS_FIXTURE_ENABLED;
if (!/^[a-f0-9]{40}$/.test(sourceCommit ?? '') || !['true', 'false'].includes(flag)) throw new Error('Explicit native hosted identity/profile required');
const sdk = JSON.parse(readFileSync('packages/sdk/package.json', 'utf8'));
const workspace = JSON.parse(readFileSync('package.json', 'utf8'));
const sha256 = text => createHash('sha256').update(text).digest('hex');
const inventories = [];
function moduleMetadata([id, information]) {
  const clean = id.replaceAll('\\', '/').split('?')[0];
  const marker = clean.lastIndexOf('/node_modules/');
  const dependency = marker >= 0 ? clean.slice(marker + '/node_modules/'.length) : undefined;
  const parts = dependency?.split('/');
  const packageName = parts ? parts[0].startsWith('@') ? parts.slice(0, 2).join('/') : parts[0] : undefined;
  const relative = clean.startsWith(root + '/') ? clean.slice(root.length + 1) : undefined;
  return { idSHA256: sha256(id), renderedBytes: information.renderedLength ?? 0,
    ...(packageName ? { packageName } : {}),
    ...(relative && /^[A-Za-z0-9_./@+% -]{1,512}$/.test(relative) ? { path: relative } : {}) };
}
function inventory(lane) {
  return {
    name: 'actual-headless-module-inventory-' + lane,
    generateBundle(_options, bundle) {
      for (const item of Object.values(bundle)) {
        if (item.type !== 'chunk') continue;
        const modules = Object.entries(item.modules).map(moduleMetadata);
        inventories.push({ lane, file: item.fileName, codeSHA256: sha256(item.code), isEntry: item.isEntry,
          imports: item.imports, dynamicImports: item.dynamicImports, modules });
      }
    },
    writeBundle(options, bundle) {
      if (lane !== 'main') return;
      // Ordinary user generateBundle hooks precede Vite post-build processing.
      // Read the final OutputBundle's actual module map and bind its code to the
      // file bytes only after output writing has completed.
      const directory = path.resolve(options.dir);
      const expected = path.resolve(flag === 'true' ? '.headless-enabled-dist' : '.headless-disabled-dist');
      if (directory !== expected) throw new Error('Unexpected headless output directory');
      const final = [];
      for (const item of Object.values(bundle)) {
        if (item.type !== 'chunk') continue;
        const provisional = inventories.find(record => record.lane === 'main' && record.file === item.fileName);
        if (!provisional) throw new Error('Final chunk lacks its actual module record');
        const filename = path.resolve(directory, item.fileName);
        if (!filename.startsWith(directory + path.sep)) throw new Error('Unsafe headless chunk path');
        const disk = readFileSync(filename);
        final.push({ ...provisional, stage: 'writeBundle', generateCodeSHA256: provisional.codeSHA256,
          modules: Object.entries(item.modules).map(moduleMetadata),
          codeSHA256: sha256(item.code), writtenSHA256: sha256(disk), writtenBytes: disk.length });
      }
      const metadata = { schema: 2, sourceCommit, r1Enabled: flag === 'true',
        chunks: [...inventories.filter(record => record.lane === 'worker'), ...final],
        finalMainBindings: final.map(item => ({ file: item.file, codeSHA256: item.codeSHA256,
          writtenSHA256: item.writtenSHA256, writtenBytes: item.writtenBytes })) };
      writeFileSync(path.join(directory, 'headless-module-inventory.json'), JSON.stringify(metadata));
      if (final.some(item => item.codeSHA256 !== item.writtenSHA256)) throw new Error('Final chunk code and written bytes differ');
    },
  };
}
export default defineConfig({
  root: path.resolve('apps/web'), base: '/crystal-developer/',
  define: { __CRYSTAL_RELEASE_IDENTITY__: JSON.stringify({ releaseId: 'hosted-headless:' + sourceCommit, sourceCommit,
    sdkVersion: sdk.version, runtimeVersion: workspace.dependencies['quickjs-emscripten-core'] }),
    __CRYSTAL_R1_ENABLED__: flag, __CRYSTAL_ALLOW_LOOPBACK_TEST__: 'true' },
  plugins: [inventory('main')],
  worker: { format: 'iife', plugins: () => [inventory('worker')], rollupOptions: { output: { inlineDynamicImports: true } } },
  build: { outDir: path.resolve(flag === 'true' ? '.headless-enabled-dist' : '.headless-disabled-dist'),
    emptyOutDir: true, target: 'es2022', assetsInlineLimit: 0, sourcemap: false,
    rollupOptions: { input: { workbench: path.resolve('apps/web/index.html'), headless: path.resolve('apps/web/headless/index.html') } } },
});
