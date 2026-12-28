import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { publicInventoryFailureAnnotation } from '../scripts/public-inventory-diagnostics.mjs';
import { checkPublicDataViewerSource } from '../scripts/check-public-dataviewer-source-origin.mjs';
import { versionDataViewerText } from '../scripts/version-dataviewer-assets.mjs';

test('inventory annotations expose only fixed stage names', () => {
  assert.equal(publicInventoryFailureAnnotation('source-transform'), '::error title=Public inventory failure::stage=source-transform');
  assert.equal(publicInventoryFailureAnnotation('private\n::error::text'), '::error title=Public inventory failure::stage=unknown');
});

test('authored DataViewer source projections match expected transforms without executing adapters', () => {
  const commit = 'a'.repeat(40);
  const tracked = execFileSync('git', ['ls-files', '-z', '--', 'dataviewer'], { encoding: 'utf8' }).split('\0').filter(Boolean);
  const consumers = new Set(['gansu-rhf-host.mjs', 'gpujs-matmul-host.mjs', 'gpujs-qh9-orbital-host.mjs', 'highs-lp-host.mjs',
    'gmsh-mesh-host.mjs', 'jax-webgpu-host.mjs', 'ort-matrix-host.mjs']);
  const files = [];
  for (const path of tracked) {
    if (['dataviewer/solvers/catalogue.json', 'dataviewer/solvers/public-runtime-availability.mjs'].includes(path)) continue;
    let bytes = readFileSync(path);
    const name = path.split('/').at(-1);
    if (path.startsWith('dataviewer/solvers/adapters/') && consumers.has(name)) {
      const source = bytes.toString('utf8');
      assert.equal(source.split('../../../packages/runner/src/scheduler.ts').length, 2);
      bytes = Buffer.from(source.replace('../../../packages/runner/src/scheduler.ts', './native-scheduler.mjs'));
    }
    if (name.endsWith('.mjs') || name.endsWith('.html')) bytes = Buffer.from(versionDataViewerText(bytes.toString('utf8'), name, commit));
    files.push({ path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
  }
  assert.equal(checkPublicDataViewerSource(files, { commit, trackedPaths: tracked }).length, files.length);
});

test('new CAFES GPU host is projected only through the existing first-party scheduler transform', () => {
  const commit='b'.repeat(40), path='dataviewer/solvers/adapters/gpujs-qh9-orbital-host.mjs';
  const source=readFileSync(path,'utf8');
  assert.equal(source.split('../../../packages/runner/src/scheduler.ts').length,2);
  const transformed=Buffer.from(versionDataViewerText(source.replace('../../../packages/runner/src/scheduler.ts','./native-scheduler.mjs'),
    'gpujs-qh9-orbital-host.mjs',commit));
  const files=[{path,bytes:transformed.length,sha256:createHash('sha256').update(transformed).digest('hex')}];
  assert.deepEqual(checkPublicDataViewerSource(files,{commit,trackedPaths:[path]}),[
    {path,origin:'tracked-project-source',source:path,sha256:files[0].sha256}
  ]);
});
