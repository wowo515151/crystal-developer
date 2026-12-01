import path from 'node:path';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { assertHostedEnvironment } from '../scripts/acquisition.mjs';
import { assertNoRootExtensions } from '../scripts/bootstrap-policy.mjs';
assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
const sourceCommit = process.env.GITHUB_SHA;
if (!/^[a-f0-9]{40}$/.test(sourceCommit ?? '')) throw new Error('Actual hosted source identity required');
const workspace = JSON.parse(readFileSync('package.json', 'utf8'));
const declarations = readFileSync('packages/sdk/generated/crystal.d.ts');
const identity = { releaseId: 'hosted-real-r1:' + sourceCommit, sourceCommit,
  sdkVersion: 'protocol1:sha256:' + createHash('sha256').update(declarations).digest('hex'), runtimeVersion: workspace.dependencies['quickjs-emscripten-core'] };
// The actual public workbench, compiler, native core and Worker are exercised.
export default {
  root: path.resolve('apps/web'), publicDir: path.resolve('apps/web/public'), base: '/crystal-developer/',
  define: { __CRYSTAL_RELEASE_IDENTITY__: JSON.stringify(identity), __CRYSTAL_R1_ENABLED__: 'true', __CRYSTAL_ALLOW_LOOPBACK_TEST__: 'true' },
  worker: { format: 'iife', rollupOptions: { output: { inlineDynamicImports: true } } },
  build: { outDir: path.resolve('.real-workflow-dist'), emptyOutDir: true, target: 'es2022', assetsInlineLimit: 0, sourcemap: false },
};
