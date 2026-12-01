import path from 'node:path';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { assertHostedEnvironment } from '../scripts/acquisition.mjs';
import { assertNoRootExtensions } from '../scripts/bootstrap-policy.mjs';

assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
const profile = process.env.CRYSTAL_INTERFACE_FIXTURE_PROFILE;
if (profile !== 'r0' && profile !== 'r1') throw new Error('Explicit interface fixture profile required');
const sourceCommit = process.env.GITHUB_SHA;
if (!/^[a-f0-9]{40}$/.test(sourceCommit ?? '')) throw new Error('Actual hosted source commit required');
const workspace = JSON.parse(readFileSync('package.json', 'utf8'));
const declarations = readFileSync('packages/sdk/generated/crystal.d.ts');
const sdkHash = createHash('sha256').update(declarations).digest('hex');
const identity = { releaseId: `hosted-interface-candidate:${profile}:${sourceCommit}`, sourceCommit,
  sdkVersion: 'protocol1:sha256:' + sdkHash, runtimeVersion: workspace.dependencies['quickjs-emscripten-core'] };

// Build the real UI entry, not a substitute component or native-only probe.
export default {
  root: path.resolve('apps/web'), publicDir: path.resolve('apps/web/public'), base: '/crystal-developer/',
  define: {
    __CRYSTAL_RELEASE_IDENTITY__: JSON.stringify(identity),
    __CRYSTAL_R1_ENABLED__: JSON.stringify(profile === 'r1'),
    __CRYSTAL_ALLOW_LOOPBACK_TEST__: JSON.stringify(profile === 'r1'),
  },
  worker: { format: 'iife', rollupOptions: { output: { inlineDynamicImports: true } } },
  build: { outDir: path.resolve('.interface-dist-' + profile), emptyOutDir: true, target: 'es2022', assetsInlineLimit: 0, sourcemap: false },
};
