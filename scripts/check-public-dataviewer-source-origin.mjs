import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { versionDataViewerText } from './version-dataviewer-assets.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const schedulerConsumers = new Set(['gansu-rhf-host.mjs', 'gpujs-matmul-host.mjs', 'gpujs-qh9-orbital-host.mjs', 'highs-lp-host.mjs',
  'gmsh-mesh-host.mjs', 'jax-webgpu-host.mjs', 'ort-matrix-host.mjs']);

// Classify copied DataViewer source only. Generated, projected and external
// assets must be accounted for separately by their own receipts.
export function checkPublicDataViewerSource(files, { root = process.cwd(), commit, trackedPaths } = {}) {
  const tracked = new Set(trackedPaths ?? execFileSync('git', ['ls-files', '-z', '--', 'dataviewer'],
    { cwd: root, encoding: 'utf8', maxBuffer: 1024 * 1024 }).split('\0').filter(Boolean));
  const matched = [];
  for (const file of files) {
    if (!file.path.startsWith('dataviewer/') || !tracked.has(file.path)) continue;
    if (['dataviewer/solvers/catalogue.json', 'dataviewer/solvers/public-runtime-availability.mjs'].includes(file.path)) continue;
    let bytes = readFileSync(path.join(root, ...file.path.split('/')));
    const basename = path.posix.basename(file.path);
    if (file.path.startsWith('dataviewer/solvers/adapters/') && schedulerConsumers.has(basename)) {
      const original = bytes.toString('utf8');
      const from = '../../../packages/runner/src/scheduler.ts';
      assert.equal(original.split(from).length, 2);
      bytes = Buffer.from(original.replace(from, './native-scheduler.mjs'));
    }
    if (basename.endsWith('.mjs') || basename.endsWith('.html')) {
      bytes = Buffer.from(versionDataViewerText(bytes.toString('utf8'), basename, commit));
    }
    assert.equal(file.bytes, bytes.length, `source length mismatch: ${file.path}`);
    assert.equal(file.sha256, sha(bytes), `source identity mismatch: ${file.path}`);
    matched.push({ path: file.path, origin: 'tracked-project-source', source: file.path, sha256: file.sha256 });
  }
  return matched;
}
