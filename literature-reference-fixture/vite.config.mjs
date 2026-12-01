import path from 'node:path';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { assertHostedEnvironment } from '../scripts/acquisition.mjs';
import { assertNoRootExtensions } from '../scripts/bootstrap-policy.mjs';
assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
const sourceCommit = process.env.GITHUB_SHA;
if (!/^[a-f0-9]{40}$/.test(sourceCommit ?? '')) throw new Error('Actual hosted source identity required');
const workspace = JSON.parse(readFileSync('package.json', 'utf8'));
const sdk = createHash('sha256').update(readFileSync('packages/sdk/generated/crystal.d.ts')).digest('hex');
const identity = { releaseId: 'hosted-literature-reference:' + sourceCommit, sourceCommit, sdkVersion: 'protocol1:sha256:' + sdk,
  runtimeVersion: workspace.dependencies['quickjs-emscripten-core'] };
const redirectedImports = new Set();
export default {
  root: path.resolve('apps/web'), publicDir: path.resolve('.literature-reference-public'), base: '/crystal-developer/',
  define: { __CRYSTAL_RELEASE_IDENTITY__: JSON.stringify(identity), __CRYSTAL_R1_ENABLED__: 'true', __CRYSTAL_ALLOW_LOOPBACK_TEST__: 'true' },
  plugins: [{ name: 'exact-reviewed-literature-candidate-pointer-only', enforce: 'pre', resolveId(source, importer) {
    if (source === '../../../packages/data/published-packs.json' && importer?.replaceAll('\\', '/').split('?')[0].endsWith('/apps/headless/src/r1-bootstrap.ts')) {
      redirectedImports.add(importer.replaceAll('\\', '/').split('?')[0]);
      return path.resolve('literature-pack-proposal/published-packs.json');
    }
    return null;
  }, generateBundle() {
    if (redirectedImports.size !== 1) throw Object.assign(new Error(), { code: 'LITERATURE_POINTER_ALIAS_NOT_APPLIED' });
  } }],
  worker: { format: 'iife', rollupOptions: { output: { inlineDynamicImports: true } } },
  build: { outDir: path.resolve('.literature-reference-dist'), emptyOutDir: true, target: 'es2022', assetsInlineLimit: 0, sourcemap: false },
};
