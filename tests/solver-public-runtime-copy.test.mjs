import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { copyPublicSolverRuntimeStages, maxSolverStageFileBytes } from '../scripts/copy-public-solver-runtimes.mjs';
import { OPENMM_PUBLISHER_ASSETS } from '../scripts/publish-openmm-runtime.mjs';
import { assertPublisherHeadCommit } from '../scripts/solver-publisher-identity.mjs';

const sha256 = value => createHash('sha256').update(value).digest('hex');
const SOURCE_COMMIT = 'a'.repeat(40);
const liveMolstarPins = JSON.parse(readFileSync(new URL('../scripts/molstar-tmalign-module-pins.json', import.meta.url), 'utf8'));
const testModules = liveMolstarPins.modules.map((item, index) => {
  const content = Buffer.alloc(item.bytes, 65 + index);
  return { path: item.path, bytes: content.length, sha256: sha256(content), content };
});
const testLicense = Buffer.alloc(1088, 76);
const TEST_PINS = {
  package: { archiveBytes: 1, archiveSha256: 'e'.repeat(64), expectedSRI: 'sha512-test-fixture' },
  modules: testModules.map(({ path, bytes, sha256: hash }) => ({ path, bytes, sha256: hash })),
  license: { path: 'LICENSE', bytes: testLicense.length, sha256: sha256(testLicense) },
};
const TEST_PIN_BYTES = Buffer.from(JSON.stringify(TEST_PINS));
const EXPECTED = [
  { engine: 'nmajs', relative: 'nmajs-cb63218e4b611aec61b421d31e6eb1828567b382', files: [
    ['runtime/src/diag.wasm', 'inert-wasm-fixture'], ['notices/GCC-COPYING3.txt', 'license text'],
    ['notices/GCC-COPYING.RUNTIME.txt', 'runtime exception'], ['notices/Reference-LAPACK-LICENSE.txt', 'lapack notice'],
    ['notices/LAPACKE-Intel-LICENSE.txt', 'intel lapacke terms'],
  ], runtime: { schema: 'crystaldeveloper.nmajs-public-runtime.v1', upstream: { commit: 'cb63218e4b611aec61b421d31e6eb1828567b382' }, files: [{ path: 'recorded-source' }] } },
  { engine: 'openmm', relative: 'openmm-molarium-v1.0.0', files: [
    ['runtime/molarium-openmm.wasm', 'inert-wasm-fixture'], ['notices/OPENMM-LICENSE.txt', 'openmm notice'],
    ['notices/Molarium-THIRD_PARTY_NOTICES.md', 'molarium notice'], ['notices/3dmol-BSD-3-Clause-LICENSE.txt', 'renderer notice'],
  ], runtime: { schema: 'crystaldeveloper.openmm-public-runtime.v1', upstream: { publisher: 'Molarium Local Lab', retrievalBase: 'https://molarium.org/', version: '1.0.0', bridgeSourceMatchesAssetHashes: false },
    files: OPENMM_PUBLISHER_ASSETS.map(asset => ({ path: 'assets/solvers/openmm-molarium-v1.0.0/' + asset.target,
      bytes: asset.bytes, sha256: asset.sha256, upstreamUrl: 'https://molarium.org/' + asset.path })) } },
  { engine: 'webgpuQ', relative: 'webgpu-q-v0.12.0/aad6fc7525488242b0665a7e0c5df019a1810b02', files: [
    ['cpu-rhf-sto3g.js', 'inert-js-text-fixture'], ['notices/PySCF-Apache-2.0-LICENSE.txt', 'apache notice'],
    ['notices/webgpu-q-NOTICE.txt', 'basis attribution'],
  ], runtime: { schema: 'crystaldeveloper.webgpu-q-public-runtime.v1', upstream: { commit: 'aad6fc7525488242b0665a7e0c5df019a1810b02' },
    build: { executionProfile: 'CPU-only RHF/STO-3G entry point; WebGPU device path not invoked', optionalGpuHelpersScanned: false, sourceFiles: [{ path: 'recorded-source' }] } } },
  { engine: 'lammps', relative: 'lammps-js-1.6.2-c6e5499', files: [
    ['engine/client.js', 'module'], ['engine/cpp/lammps.js', 'runtime module'],
    ['source/lammps-corresponding-source.tar.gz', 'bounded archive fixture'], ['source/lammps-source-packet-manifest.json', 'source inventory'],
    ['notices/lammps.js-GPL-2.0-LICENSE.txt', 'wrapper GPL-2.0'], ['notices/LAMMPS-GPL-2.0-LICENSE.txt', 'native GPL-2.0'],
    ['notices/project-MIT-LICENSE.txt', 'project MIT'], ['notices/lammps.js-package.json', 'MIT metadata claim'],
    ['notices/3dmol-BSD-3-Clause-LICENSE.txt', 'renderer BSD-3-Clause'], ['notices/THIRD_PARTY_NOTICES.txt', 'notice index'],
  ], runtime: { schema: 'crystaldeveloper.lammps-public-runtime.v1',
    upstream: { wrapper: { commit: 'c6e5499716c87ba688d60e9b90edbc49d5fb748c' }, native: { commit: '098ffdefa525cabc82272925de02e9884f58c657' } },
    selectedBuild: { variant: 'serial', lammpsPackage: 'MOLECULE', mpi: 'MPI stubs',
      completeness: { gitlinkCounts: { unresolvedSelected: 0 } },
      sourceArchive: 'assets/solvers/lammps-js-1.6.2-c6e5499/source/lammps-corresponding-source.tar.gz',
      sourceArchiveSha256: 'b'.repeat(64), sourcePacketManifest: 'assets/solvers/lammps-js-1.6.2-c6e5499/source/lammps-source-packet-manifest.json',
      sourceInventorySha256: 'c'.repeat(64), recipeSha256: 'd'.repeat(64), rebuildLimitation: 'does not execute the upstream build' },
    runtime: { variant: 'serial', files: [{ path: 'engine/cpp/lammps.js' }] }, files: [
      { path: 'assets/solvers/lammps-js-1.6.2-c6e5499/source/lammps-corresponding-source.tar.gz', sha256: 'b'.repeat(64) },
      { path: 'assets/solvers/lammps-js-1.6.2-c6e5499/source/lammps-source-packet-manifest.json', sha256: 'c'.repeat(64) },
      { path: 'assets/solvers/lammps-js-1.6.2-c6e5499/engine/cpp/lammps.js' },
      { path: 'assets/solvers/lammps-js-1.6.2-c6e5499/notices/lammps.js-GPL-2.0-LICENSE.txt' },
      { path: 'assets/solvers/lammps-js-1.6.2-c6e5499/notices/LAMMPS-GPL-2.0-LICENSE.txt' },
      { path: 'assets/solvers/lammps-js-1.6.2-c6e5499/notices/project-MIT-LICENSE.txt' },
      { path: 'assets/solvers/lammps-js-1.6.2-c6e5499/notices/3dmol-BSD-3-Clause-LICENSE.txt' },
    ] } },
  { engine: 'molstar', relative: 'molstar-5.13.0', files: [
    ...testModules.map(item => [item.path, item.content]), ['LICENSE', testLicense],
  ], runtime: { schema: 'crystaldeveloper.molstar-tmalign-public-runtime.v1',
    upstream: { name: 'molstar', version: '5.13.0', archiveBytes: 1, archiveSha256: 'e'.repeat(64), archiveSRI: 'sha512-test-fixture' },
    runtime: { entry: 'lib/mol-math/linear-algebra/3d/tm-align.js', api: 'TMAlign.compute({a,b})', moduleCount: 12, moduleBytes: 151043 },
    license: { path: 'LICENSE', fullOriginalTextIncluded: true, packageWideLicenseClosureClaimed: false, sha256: sha256(testLicense) },
    sourcePinManifest: { path: 'scripts/molstar-tmalign-module-pins.json', bytes: TEST_PIN_BYTES.length, sha256: sha256(TEST_PIN_BYTES) } } },
];

function createStage(runnerTemp, runId, extra = false, mutate = false) {
  const stageRoot = path.join(runnerTemp, `public-solver-runtimes-${runId}-1`);
  mkdirSync(stageRoot);
  const engines = {};
  for (const item of EXPECTED) {
    const directory = `assets/solvers/${item.relative}`;
    const sourceDirectory = path.join(stageRoot, ...directory.split('/'));
    mkdirSync(sourceDirectory, { recursive: true });
    const content = [...item.files];
    if (extra && item.engine === 'nmajs') content.push(['unexpected.txt', 'extra']);
    for (const [relative, text] of content) {
      const filename = path.join(sourceDirectory, ...relative.split('/'));
      mkdirSync(path.dirname(filename), { recursive: true });
      writeFileSync(filename, text);
    }
    const runtimeManifest = item.engine === 'molstar'
      ? { ...item.runtime, source: { commit: SOURCE_COMMIT }, files: content.map(([relative, value]) => {
        const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value);
        return { path: relative, bytes: bytes.length, sha256: sha256(bytes) };
      }) }
      : { ...item.runtime, source: { commit: SOURCE_COMMIT } };
    const manifestBytes = Buffer.from(JSON.stringify(runtimeManifest));
    writeFileSync(path.join(sourceDirectory, 'runtime-manifest.json'), manifestBytes);
    const walk = (base, current = base, prefix = '') => {
      const records = [];
      for (const entry of readdirSync(current).sort()) {
        const relative = prefix ? `${prefix}/${entry}` : entry;
        const filename = path.join(current, entry);
        const stat = statSync(filename);
        if (stat.isDirectory()) records.push(...walk(base, filename, relative));
        else {
          const bytes = readFileSync(filename);
          records.push({ path: relative, bytes: bytes.length, sha256: sha256(bytes) });
        }
      }
      return records;
    };
    const files = walk(sourceDirectory).map(file => ({ ...file, path: `${directory}/${file.path}` }));
    const declaredFiles = extra && item.engine === 'nmajs' ? files.filter(file => !file.path.endsWith('/unexpected.txt')) : files;
    engines[item.engine] = { directory, files: declaredFiles };
    if (mutate && item.engine === 'nmajs') writeFileSync(path.join(sourceDirectory, 'runtime/src/diag.wasm'), 'changed after manifest');
  }
  const relativeToTemp = path.relative(runnerTemp, stageRoot);
  writeFileSync(path.join(stageRoot, 'stage-manifest.json'), JSON.stringify({
    schema: 'crystaldeveloper.public-solver-runtime-stage.v1',
    source: { commit: SOURCE_COMMIT, runId: String(runId), attempt: '1' },
    stagingRootRelativeToRunnerTemp: relativeToTemp,
    engines,
  }));
  return stageRoot;
}

test('runtime copier copies only the complete hash-listed source file set', () => {
  const tempRoot = path.resolve(os.tmpdir());
  const temporary = mkdtempSync(path.join(tempRoot, 'solver-copy-fixture-'));
  assert.ok(temporary.startsWith(tempRoot + path.sep), 'temporary fixture must remain inside the OS temp directory');
  try {
    const runnerTemp = path.join(temporary, 'runner-temp'), siteRoot = path.join(temporary, 'site');
    mkdirSync(runnerTemp); mkdirSync(siteRoot);
    createStage(runnerTemp, '101');
    const copied = copyPublicSolverRuntimeStages({ runnerTemp, siteRoot, sourceCommit: SOURCE_COMMIT, runId: '101', attempt: '1', testOnlyMolstarPins: TEST_PINS });
    assert.equal(copied.engines.length, 5);
    assert.equal(readFileSync(path.join(siteRoot, 'assets/solvers/nmajs-cb63218e4b611aec61b421d31e6eb1828567b382/notices/GCC-COPYING3.txt'), 'utf8'), 'license text');
    assert.equal(readFileSync(path.join(siteRoot, 'assets/solvers/lammps-js-1.6.2-c6e5499/source/lammps-corresponding-source.tar.gz'), 'utf8'), 'bounded archive fixture');

    createStage(runnerTemp, '102', true, false);
    const site102 = path.join(temporary, 'site-102'); mkdirSync(site102);
    assert.throws(() => copyPublicSolverRuntimeStages({ runnerTemp, siteRoot: site102, sourceCommit: SOURCE_COMMIT, runId: '102', attempt: '1', testOnlyMolstarPins: TEST_PINS }), /exactly match its declared file paths/u);

    createStage(runnerTemp, '103', false, true);
    const site103 = path.join(temporary, 'site-103'); mkdirSync(site103);
    assert.throws(() => copyPublicSolverRuntimeStages({ runnerTemp, siteRoot: site103, sourceCommit: SOURCE_COMMIT, runId: '103', attempt: '1', testOnlyMolstarPins: TEST_PINS }), /exactly match its declared file paths/u);

    const site104 = path.join(temporary, 'site-104'); mkdirSync(site104);
    const missingStage = createStage(runnerTemp, '104');
    const missingModule = path.join(missingStage, 'assets/solvers/molstar-5.13.0', ...TEST_PINS.modules[0].path.split('/'));
    rmSync(missingModule);
    assert.throws(() => copyPublicSolverRuntimeStages({ runnerTemp, siteRoot: site104, sourceCommit: SOURCE_COMMIT,
      runId: '104', attempt: '1', testOnlyMolstarPins: TEST_PINS }), /exactly match its declared file paths/u);

    const site105 = path.join(temporary, 'site-105'); mkdirSync(site105);
    const tamperedStage = createStage(runnerTemp, '105');
    const tamperedModule = path.join(tamperedStage, 'assets/solvers/molstar-5.13.0', ...TEST_PINS.modules[0].path.split('/'));
    writeFileSync(tamperedModule, 'tampered after the stage manifest');
    assert.throws(() => copyPublicSolverRuntimeStages({ runnerTemp, siteRoot: site105, sourceCommit: SOURCE_COMMIT,
      runId: '105', attempt: '1', testOnlyMolstarPins: TEST_PINS }), /exactly match its declared file paths/u);
  } finally {
    const resolved = path.resolve(temporary);
    assert.ok(resolved.startsWith(tempRoot + path.sep), 'cleanup target must remain inside the OS temp directory');
    rmSync(resolved, { recursive: true, force: true });
  }
});

test('publisher source identity compares the actual first-party checkout HEAD', () => {
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().toLowerCase();
  assert.equal(assertPublisherHeadCommit(head, head), head);
  assert.throws(() => assertPublisherHeadCommit('b'.repeat(40), head), /must match the workflow source commit/u);
});

test('nmaJS public notice closure includes the separately tagged Intel LAPACKE license', () => {
  const publisher = readFileSync(new URL('../scripts/publish-nmajs-runtime.mjs', import.meta.url), 'utf8');
  const copier = readFileSync(new URL('../scripts/copy-public-solver-runtimes.mjs', import.meta.url), 'utf8');
  assert.match(publisher, /https:\/\/raw\.githubusercontent\.com\/Reference-LAPACK\/lapack\/v3\.12\.1\/LAPACKE\/LICENSE/u);
  assert.match(publisher, /LAPACKE-Intel-LICENSE\.txt/u);
  assert.match(publisher, /Copyright \\\(c\\\) 2012, Intel Corp/u);
  assert.match(publisher, /Redistribution and use in source and binary forms/u);
  assert.match(publisher, /endorse or promote/u);
  assert.match(copier, /notices\/LAPACKE-Intel-LICENSE\.txt/u);
});

test('LAMMPS public copier grants only named archive, source-manifest, and serial-module caps', () => {
  assert.equal(maxSolverStageFileBytes('lammps', 'source/lammps-corresponding-source.tar.gz'), 100 * 1024 * 1024);
  assert.equal(maxSolverStageFileBytes('lammps', 'engine/cpp/lammps.js'), 20 * 1024 * 1024);
  assert.equal(maxSolverStageFileBytes('lammps', 'source/lammps-source-packet-manifest.json'), 16 * 1024 * 1024);
  assert.equal(maxSolverStageFileBytes('lammps', 'notices/LAMMPS-GPL-2.0-LICENSE.txt'), 1024 * 1024);
  assert.equal(maxSolverStageFileBytes('lammps', 'engine/worker.js'), 4 * 1024 * 1024);
  assert.equal(maxSolverStageFileBytes('openmm', 'runtime/anything.wasm'), 4 * 1024 * 1024);
});
