import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  expectedArchiveEntries, gitBlobSha1, parseBatchObjects, parseLsTree,
  selectNativePath, selectWrapperPath, validateGitPath, verifyArchiveListing,
} from './stage-lammps-source-packet.mjs';

const text = relative => readFileSync(new URL(relative, import.meta.url), 'utf8');

test('source selection keeps the pinned wrapper build closure and excludes generated/demo payloads', () => {
  for (const path of ['LICENSE', 'package.json', 'client.ts', 'worker-client.ts', 'cpp/build.py', 'cpp/patches/fix.patch', 'cpp/lammpsweb/fix_js_async.cpp', 'cpp/extra_src/pair_lj_remix.cpp', 'scripts/verify-pack.mjs']) {
    assert.equal(selectWrapperPath(path), true, path);
  }
  for (const path of ['dist/cpp/lammps.js', 'examples/notebook/lj.in', 'tests/lammps.spec.ts', 'node_modules/pkg/index.js', 'potential.data']) {
    assert.equal(selectWrapperPath(path), false, path);
  }
});

test('native selection keeps source/build/license areas and omits models, potentials and binary outputs', () => {
  for (const path of ['LICENSE', 'README.md', 'CMakeLists.txt', 'cmake/Modules/FindMPI.cmake', 'src/MOLECULE/fix.cpp', 'src/STUBS/mpi.cpp', 'lib/voronoi/README', 'lib/voronoi/voro++.cpp']) {
    assert.equal(selectNativePath(path), true, path);
  }
  for (const path of ['potentials/ffield.data', 'src/potentials/ffield.data', 'examples/in.lj', 'doc/Manual.pdf', 'src/foo.wasm', 'src/structures/sample.pdb']) {
    assert.equal(selectNativePath(path), false, path);
  }
});

test('Git tree metadata parser rejects traversal and preserves exact object metadata', () => {
  const oid = 'a'.repeat(40);
  const record = Buffer.from(`100644 blob ${oid} 12\tcpp/build.py\0`);
  assert.deepEqual(parseLsTree(record), [{ mode: '100644', type: 'blob', oid, size: 12, path: 'cpp/build.py' }]);
  const submodule = Buffer.from(`160000 commit ${'b'.repeat(40)} -\tcpp/dependency\0`);
  assert.equal(parseLsTree(submodule)[0].size, null, 'gitlink size is explicitly unavailable');
  assert.throws(() => validateGitPath('../escape'), /traversal/u);
  assert.throws(() => validateGitPath('C:/escape'), /unsafe source path/u);
  assert.throws(() => parseLsTree(Buffer.from(`100644 blob ${oid} 1\t../escape\0`)), /traversal/u);
  assert.throws(() => parseLsTree(Buffer.from(`100644 blob ${oid} -\tcpp/build.py\0`)), /nonnegative integer/u);
});

test('Git blob identity checks bytes, batch framing and exact archive inventory', () => {
  const content = Buffer.from('source fixture\n');
  const oid = gitBlobSha1(content);
  const item = { oid, size: content.length };
  const batch = Buffer.concat([Buffer.from(`${oid} blob ${content.length}\n`), content, Buffer.from('\n')]);
  assert.deepEqual(parseBatchObjects(batch, [item]).map(bytes => bytes.toString('utf8')), ['source fixture\n']);
  const inventory = [{ path: 'source/upstream/lammps/LICENSE' }, { path: 'source/project/position-transport.mjs' }];
  const expected = expectedArchiveEntries(inventory);
  assert.deepEqual(expected, ['source', 'source/project', 'source/project/position-transport.mjs', 'source/upstream', 'source/upstream/lammps', 'source/upstream/lammps/LICENSE']);
  assert.equal(verifyArchiveListing(expected.map(path => path === 'source' ? 'source/' : path), inventory), true);
  assert.throws(() => verifyArchiveListing(['source/', 'source/extra'], inventory), /inventory/u);
  assert.throws(() => parseBatchObjects(Buffer.from(`${'b'.repeat(40)} blob ${content.length}\n`), [item]), /identity mismatch/u);
});

test('private manual workflow is hosted, exact-ref gated, no-execution and JSON-only', () => {
  const workflow = text('../.github/workflows/lammps-source-packet-inspection.yml');
  const script = text('./stage-lammps-source-packet.mjs');
  assert.match(workflow, /workflow_dispatch/u);
  assert.match(workflow, /github\.event\.repository\.default_branch/u);
  assert.match(workflow, /vars\.HOSTED_EXECUTION_AUTHORIZED == 'true'/u);
  assert.match(workflow, /runs-on: ubuntu-24\.04/u);
  assert.match(workflow, /permissions:\s+contents: read/u);
  assert.match(workflow, /node scripts\/stage-lammps-source-packet\.mjs --inspect/u);
  assert.match(workflow, /lammps-source-packet-manifest\.json/u);
  assert.doesNotMatch(workflow, /path:.*(?:\.tar\.gz|\.zip)/u);
  assert.match(script, /c6e5499716c87ba688d60e9b90edbc49d5fb748c/u);
  assert.match(script, /098ffdefa525cabc82272925de02e9884f58c657/u);
  assert.match(script, /'fetch'/u);
  assert.match(script, /'cat-file'/u);
  assert.match(script, /tarArchive/u);
  assert.match(script, /retainPayload: false/u);
  assert.doesNotMatch(script, /npm run|python .*build\.py|cmake --build|make -j/u);
});
