import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmodSync, constants, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { OPENMM_PUBLISHER_ASSETS } from './publish-openmm-runtime.mjs';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const LAMMPS_MAX_ARCHIVE_BYTES = 100 * 1024 * 1024;
const LAMMPS_MAX_MODULE_BYTES = 20 * 1024 * 1024;
const LAMMPS_MAX_SOURCE_MANIFEST_BYTES = 16 * 1024 * 1024;
const LAMMPS_MAX_NOTICE_BYTES = 1024 * 1024;

export function maxSolverStageFileBytes(engine, relative) {
  if (engine !== 'lammps') return MAX_FILE_BYTES;
  if (relative === 'source/lammps-corresponding-source.tar.gz') return LAMMPS_MAX_ARCHIVE_BYTES;
  if (relative === 'engine/cpp/lammps.js') return LAMMPS_MAX_MODULE_BYTES;
  if (relative === 'source/lammps-source-packet-manifest.json') return LAMMPS_MAX_SOURCE_MANIFEST_BYTES;
  if (relative.startsWith('notices/')) return LAMMPS_MAX_NOTICE_BYTES;
  return MAX_FILE_BYTES;
}

function walk(directory, engine, relative = '') {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
    assert.ok(!entry.isSymbolicLink(), 'solver staging tree may not contain symbolic links');
    const filename = path.join(directory, entry.name), next = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...walk(filename, engine, next));
    else {
      const stat = lstatSync(filename);
      const maximum = maxSolverStageFileBytes(engine, next);
      assert.ok(stat.isFile() && stat.nlink === 1 && stat.size > 0 && stat.size <= maximum,
        `staged ${engine} solver file violates its regular-file or path-specific size bound: ${next}`);
      const bytes = readFileSync(filename);
      files.push({ path: next, bytes: bytes.length, sha256: sha256(bytes) });
    }
  }
  return files;
}

function verifyRuntimeManifest(engine, directory, sourceCommit, testOnlyMolstarPins = null) {
  const filename = path.join(directory, 'runtime-manifest.json');
  const stat = lstatSync(filename);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.size <= 256 * 1024);
  const manifest = JSON.parse(readFileSync(filename, 'utf8'));
  assert.equal(manifest.source?.commit, sourceCommit, `${engine} stage is bound to current source commit`);
  if (engine === 'nmajs') {
    assert.equal(manifest.schema, 'crystaldeveloper.nmajs-public-runtime.v1');
    assert.equal(manifest.upstream?.commit, 'cb63218e4b611aec61b421d31e6eb1828567b382');
  } else if (engine === 'openmm') {
    assert.equal(manifest.schema, 'crystaldeveloper.openmm-public-runtime.v1');
    assert.equal(manifest.upstream?.version, '1.0.0');
    assert.equal(manifest.upstream?.bridgeSourceMatchesAssetHashes, false);
    assert.equal(manifest.upstream?.publisher, 'Molarium Local Lab');
    assert.equal(manifest.upstream?.retrievalBase, 'https://molarium.org/');
    for (const asset of OPENMM_PUBLISHER_ASSETS) {
      const record = manifest.files?.find(file => file.path === `assets/solvers/openmm-molarium-v1.0.0/${asset.target}`);
      assert.ok(record, `missing exact OpenMM publisher asset ${asset.path}`);
      assert.equal(record.bytes, asset.bytes);
      assert.equal(record.sha256, asset.sha256);
      assert.equal(record.upstreamUrl, `https://molarium.org/${asset.path}`);
    }
  } else if (engine === 'webgpuQ') {
    assert.equal(manifest.schema, 'crystaldeveloper.webgpu-q-public-runtime.v1');
    assert.equal(manifest.upstream?.commit, 'aad6fc7525488242b0665a7e0c5df019a1810b02');
    assert.equal(manifest.build?.executionProfile, 'CPU-only RHF/STO-3G entry point; WebGPU device path not invoked');
    assert.equal(manifest.build?.optionalGpuHelpersScanned, false);
  } else if (engine === 'lammps') {
    assert.equal(manifest.schema, 'crystaldeveloper.lammps-public-runtime.v1');
    assert.equal(manifest.upstream?.wrapper?.commit, 'c6e5499716c87ba688d60e9b90edbc49d5fb748c');
    assert.equal(manifest.upstream?.native?.commit, '098ffdefa525cabc82272925de02e9884f58c657');
    assert.equal(manifest.selectedBuild?.variant, 'serial');
    assert.equal(manifest.selectedBuild?.lammpsPackage, 'MOLECULE');
    assert.equal(manifest.selectedBuild?.mpi, 'MPI stubs');
    assert.equal(manifest.selectedBuild?.completeness?.gitlinkCounts?.unresolvedSelected, 0);
    assert.match(manifest.selectedBuild?.sourceArchiveSha256 || '', /^[a-f0-9]{64}$/u);
    assert.equal(manifest.selectedBuild?.sourceArchive, 'assets/solvers/lammps-js-1.6.2-c6e5499/source/lammps-corresponding-source.tar.gz');
    assert.equal(manifest.selectedBuild?.sourcePacketManifest, 'assets/solvers/lammps-js-1.6.2-c6e5499/source/lammps-source-packet-manifest.json');
    assert.match(manifest.selectedBuild?.recipeSha256 || '', /^[a-f0-9]{64}$/u);
    assert.match(manifest.selectedBuild?.rebuildLimitation || '', /does not execute the upstream build/u);
    assert.equal(manifest.runtime?.variant, 'serial');
    assert.ok(manifest.files?.some(file => file.path.endsWith('/engine/cpp/lammps.js')));
    assert.ok(manifest.files?.some(file => file.path.endsWith('/source/lammps-corresponding-source.tar.gz')));
    assert.ok(manifest.runtime?.files?.some(file => file.path === 'engine/cpp/lammps.js'));
    const archiveFile = manifest.files.find(file => file.path === manifest.selectedBuild.sourceArchive);
    const sourceInventoryFile = manifest.files.find(file => file.path === manifest.selectedBuild.sourcePacketManifest);
    assert.ok(archiveFile && archiveFile.sha256 === manifest.selectedBuild.sourceArchiveSha256);
    assert.ok(sourceInventoryFile && sourceInventoryFile.sha256 === manifest.selectedBuild.sourceInventorySha256);
  } else {
    assert.equal(engine, 'molstar');
    assert.equal(manifest.schema, 'crystaldeveloper.molstar-tmalign-public-runtime.v1');
    assert.equal(manifest.upstream?.name, 'molstar');
    assert.equal(manifest.upstream?.version, '5.13.0');
    assert.equal(manifest.runtime?.entry, 'lib/mol-math/linear-algebra/3d/tm-align.js');
    assert.equal(manifest.runtime?.api, 'TMAlign.compute({a,b})');
    assert.equal(manifest.runtime?.moduleCount, 12);
    assert.equal(manifest.runtime?.moduleBytes, 151043);
    assert.equal(manifest.license?.path, 'LICENSE');
    assert.equal(manifest.license?.fullOriginalTextIncluded, true);
    assert.equal(manifest.license?.packageWideLicenseClosureClaimed, false);
    let pins, pinBytes;
    if (testOnlyMolstarPins === null) {
      pinBytes = readFileSync(path.resolve('scripts/molstar-tmalign-module-pins.json'));
      assert.equal(pinBytes.length, 3131);
      assert.equal(sha256(pinBytes), '10fcf34a06dcd77d2a8c7dbc24924b5d88310d21c83682c1aee13e5d9d3068ed');
      pins = JSON.parse(pinBytes.toString('utf8'));
    } else {
      pins = testOnlyMolstarPins;
      pinBytes = Buffer.from(JSON.stringify(pins));
    }
    assert.equal(manifest.upstream?.archiveBytes, pins.package.archiveBytes);
    assert.equal(manifest.upstream?.archiveSha256, pins.package.archiveSha256);
    assert.equal(manifest.upstream?.archiveSRI, pins.package.expectedSRI);
    assert.equal(manifest.sourcePinManifest?.path, 'scripts/molstar-tmalign-module-pins.json');
    assert.equal(manifest.sourcePinManifest?.bytes, pinBytes.length);
    assert.equal(manifest.sourcePinManifest?.sha256, sha256(pinBytes));
    const expectedFiles = [...pins.modules, pins.license]
      .map(({ path: filePath, bytes, sha256: hash }) => ({ path: filePath, bytes, sha256: hash }))
      .sort((a, b) => a.path.localeCompare(b.path, 'en'));
    const actualFiles = manifest.files?.map(({ path: filePath, bytes, sha256: hash }) => ({ path: filePath, bytes, sha256: hash }))
      .sort((a, b) => a.path.localeCompare(b.path, 'en'));
    assert.deepEqual(actualFiles, expectedFiles, 'Molstar runtime manifest must identify exactly the reviewed 12 modules and original LICENSE');
    assert.equal(expectedFiles.filter(file => file.path.endsWith('.js')).length, 12);
    assert.equal(expectedFiles.find(file => file.path === 'LICENSE')?.bytes, 1088);
  }
  return manifest;
}

function verifyStageFileAllowlist(engine, directoryRelative, declaredFiles, actualFiles) {
  assert.ok(Array.isArray(declaredFiles) && declaredFiles.length > 0, `${engine} stage must declare its complete file allowlist`);
  const prefix = `assets/solvers/${directoryRelative}/`;
  const allowed = declaredFiles.map(record => {
    assert.ok(record && typeof record.path === 'string' && record.path.startsWith(prefix));
    const relative = record.path.slice(prefix.length);
    assert.ok(relative.split('/').every(part => part && part !== '.' && part !== '..'), `${engine} allowlist path is unsafe`);
    assert.ok(Number.isSafeInteger(record.bytes) && record.bytes > 0 && record.bytes <= maxSolverStageFileBytes(engine, relative),
      `${engine} allowlist file exceeds its path-specific byte limit: ${relative}`);
    assert.match(record.sha256 || '', /^[a-f0-9]{64}$/u);
    return { path: record.path.slice(prefix.length), bytes: record.bytes, sha256: record.sha256 };
  }).sort((a, b) => a.path.localeCompare(b.path, 'en'));
  assert.equal(new Set(allowed.map(record => record.path)).size, allowed.length, `${engine} allowlist must not contain duplicate paths`);
  const actual = actualFiles.map(({ path, bytes, sha256 }) => ({ path, bytes, sha256 })).sort((a, b) => a.path.localeCompare(b.path, 'en'));
  assert.deepEqual(actual, allowed, `${engine} staged tree must exactly match its declared file paths, byte lengths, and SHA-256 values`);
}

// The production builder passes no override: the copier reads and verifies the
// fixed Git-LF pin file. The explicit test-only seam accepts synthetic pins so
// copier allowlist tests never need real upstream module bytes.
export function copyPublicSolverRuntimeStages({ runnerTemp, siteRoot, sourceCommit, runId, attempt, omitMolstar = false, testOnlyMolstarPins = null }) {
  assert.ok(path.isAbsolute(runnerTemp)); assert.ok(/^[a-f0-9]{40}$/u.test(sourceCommit || ''));
  assert.match(runId || '', /^\d+$/u); assert.match(attempt || '', /^\d+$/u);
  const stageRoot = path.resolve(runnerTemp, `public-solver-runtimes-${runId}-${attempt}`);
  const relative = path.relative(path.resolve(runnerTemp), stageRoot);
  assert.ok(relative && !relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
  const stageManifestPath = path.join(stageRoot, 'stage-manifest.json');
  const stageManifestBytes = readFileSync(stageManifestPath);
  assert.ok(stageManifestBytes.length <= 256 * 1024);
  const stageManifest = JSON.parse(stageManifestBytes.toString('utf8'));
  assert.equal(stageManifest.schema, 'crystaldeveloper.public-solver-runtime-stage.v1');
  assert.equal(stageManifest.source?.commit, sourceCommit); assert.equal(stageManifest.source?.runId, runId); assert.equal(stageManifest.source?.attempt, attempt);
  assert.equal(stageManifest.stagingRootRelativeToRunnerTemp, relative);
  const site = path.resolve(siteRoot);
  assert.ok(lstatSync(site).isDirectory() && !lstatSync(site).isSymbolicLink());
  const expected = [
    ['nmajs', 'nmajs-cb63218e4b611aec61b421d31e6eb1828567b382'],
    ['openmm', 'openmm-molarium-v1.0.0'],
    ['webgpuQ', 'webgpu-q-v0.12.0/aad6fc7525488242b0665a7e0c5df019a1810b02'],
    ['lammps', 'lammps-js-1.6.2-c6e5499'],
    ['molstar', 'molstar-5.13.0'],
  ];
  assert.equal(typeof omitMolstar, 'boolean');
  if (omitMolstar) {
    assert.equal(stageManifest.publicRightsProfile, 'al-only-v1');
    assert.deepEqual(stageManifest.withheld?.map(item => [item.id, item.engine, item.directory]),
      [['molstar-tmalign', 'molstar', 'assets/solvers/molstar-5.13.0'],
        ['webgpu-q-cpu-h2', 'webgpuQ', 'assets/solvers/webgpu-q-v0.12.0']]);
    assert.equal(stageManifest.engines?.molstar, undefined, 'held Molstar stage must not exist');
    assert.equal(existsSync(path.join(stageRoot, 'assets/solvers/molstar-5.13.0')), false);
    assert.equal(stageManifest.engines?.webgpuQ, undefined);
    assert.equal(existsSync(path.join(stageRoot, 'assets/solvers/webgpu-q-v0.12.0')), false);
    expected.splice(expected.findIndex(([id]) => id === 'webgpuQ'), 1);
    expected.pop();
  } else {
    assert.equal(stageManifest.withheld, undefined, 'historical build requires the complete stage');
  }
  assert.deepEqual(Object.keys(stageManifest.engines).sort(), expected.map(([id]) => id).sort());
  const copied = [];
  for (const [engine, directoryRelative] of expected) {
    const record = stageManifest.engines?.[engine];
    assert.ok(record && record.directory === `assets/solvers/${directoryRelative}`);
    const sourceDirectory = path.join(stageRoot, ...record.directory.split('/'));
    assert.ok(lstatSync(sourceDirectory).isDirectory() && !lstatSync(sourceDirectory).isSymbolicLink());
    const manifest = verifyRuntimeManifest(engine, sourceDirectory, sourceCommit, testOnlyMolstarPins);
    const sourceFiles = walk(sourceDirectory, engine);
    verifyStageFileAllowlist(engine, directoryRelative, record.files, sourceFiles);
    assert.ok(sourceFiles.some(file => file.path === 'runtime-manifest.json'));
    if (engine === 'nmajs') {
      assert.ok(sourceFiles.some(file => file.path === 'runtime/src/diag.wasm'));
      assert.ok(sourceFiles.some(file => file.path === 'notices/GCC-COPYING3.txt'));
      assert.ok(sourceFiles.some(file => file.path === 'notices/GCC-COPYING.RUNTIME.txt'));
      assert.ok(sourceFiles.some(file => file.path === 'notices/Reference-LAPACK-LICENSE.txt'));
      assert.ok(sourceFiles.some(file => file.path === 'notices/LAPACKE-Intel-LICENSE.txt'));
    } else if (engine === 'openmm') {
      assert.ok(sourceFiles.some(file => file.path === 'runtime/molarium-openmm.wasm'));
      assert.ok(sourceFiles.some(file => file.path === 'notices/OPENMM-LICENSE.txt'));
      assert.ok(sourceFiles.some(file => file.path === 'notices/Molarium-THIRD_PARTY_NOTICES.md'));
      assert.ok(sourceFiles.some(file => file.path === 'notices/3dmol-BSD-3-Clause-LICENSE.txt'));
    } else if (engine === 'webgpuQ') {
      assert.ok(sourceFiles.some(file => file.path === 'cpu-rhf-sto3g.js'));
      assert.ok(sourceFiles.some(file => file.path === 'notices/PySCF-Apache-2.0-LICENSE.txt'));
      assert.ok(sourceFiles.some(file => file.path === 'notices/webgpu-q-NOTICE.txt'));
    } else if (engine === 'lammps') {
      assert.ok(sourceFiles.some(file => file.path === 'engine/cpp/lammps.js'));
      assert.ok(sourceFiles.some(file => file.path === 'source/lammps-corresponding-source.tar.gz'));
      assert.ok(sourceFiles.some(file => file.path === 'source/lammps-source-packet-manifest.json'));
      assert.ok(sourceFiles.some(file => file.path === 'notices/lammps.js-GPL-2.0-LICENSE.txt'));
      assert.ok(sourceFiles.some(file => file.path === 'notices/LAMMPS-GPL-2.0-LICENSE.txt'));
      assert.ok(sourceFiles.some(file => file.path === 'notices/project-MIT-LICENSE.txt'));
      assert.ok(sourceFiles.some(file => file.path === 'notices/3dmol-BSD-3-Clause-LICENSE.txt'));
      for (const relative of ['notices/lammps.js-GPL-2.0-LICENSE.txt', 'notices/LAMMPS-GPL-2.0-LICENSE.txt',
        'notices/project-MIT-LICENSE.txt', 'notices/3dmol-BSD-3-Clause-LICENSE.txt']) {
        assert.ok(manifest.files.some(file => file.path.endsWith(`/${relative}`)), `runtime manifest must identify ${relative}`);
      }
    } else {
      assert.ok(sourceFiles.some(file => file.path === 'LICENSE'));
      assert.equal(sourceFiles.filter(file => file.path.endsWith('.js')).length, 12);
      assert.ok(sourceFiles.some(file => file.path === 'runtime-manifest.json'));
      for (const file of sourceFiles.filter(item => item.path.endsWith('.js'))) {
        assert.ok(manifest.files.some(item => item.path === file.path && item.bytes === file.bytes && item.sha256 === file.sha256),
          `Molstar runtime manifest must identify ${file.path}`);
      }
      assert.ok(manifest.files.some(file => file.path === 'LICENSE' && file.sha256 === manifest.license.sha256));
    }
    const destination = path.join(site, ...record.directory.split('/'));
    assert.equal(existsSync(destination), false, `${engine} destination must be new`);
    mkdirSync(destination, { recursive: true });
    for (const file of sourceFiles) {
      const from = path.join(sourceDirectory, ...file.path.split('/'));
      const to = path.join(destination, ...file.path.split('/'));
      mkdirSync(path.dirname(to), { recursive: true }); copyFileSync(from, to, constants.COPYFILE_EXCL); chmodSync(to, 0o644);
      const publishedBytes = readFileSync(to);
      assert.equal(publishedBytes.length, file.bytes); assert.equal(sha256(publishedBytes), file.sha256);
      copied.push({ engine, path: `assets/solvers/${directoryRelative}/${file.path}`, bytes: publishedBytes.length, sha256: file.sha256 });
    }
    const manifestFiles = manifest.files ?? manifest.build?.sourceFiles ?? [];
    assert.ok(manifestFiles.length > 0, `${engine} runtime manifest must record source or acquired file hashes`);
  }
  return { sourceCommit, stageManifestSha256: sha256(stageManifestBytes), engines: expected.map(([id]) => id), files: copied };
}
