import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { inspectLammpsRuntimeImportClosure } from './lammps-runtime-import-closure.mjs';
import { createLammpsSourcePacket, LAMMPS_SOURCE_PACKET_PINS } from './stage-lammps-source-packet.mjs';
import { assertDataViewerPublisherIdentity } from './solver-publisher-identity.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const PACKAGE_ROOT = path.join(ROOT, 'solver-pipeline/lammps-runtime');
const DIRECTORY = 'lammps-js-1.6.2-c6e5499';
const PACKAGE = Object.freeze({
  name: 'lammps.js',
  version: '1.6.2',
  commit: 'c6e5499716c87ba688d60e9b90edbc49d5fb748c',
  integrity: 'sha512-8VkygwFxcR73Qu0V2C+B32k6H4UwTwrT8ql+nRyy38QqsW6eKFF16V762cN6YvIUcppb9oRCDTLwynSB6B8WxA==',
});
const NATIVE = Object.freeze({ commit: '098ffdefa525cabc82272925de02e9884f58c657', tag: 'stable_30Sep2026_update1' });
const VIEWER = Object.freeze({
  version: '3.0.0',
  integrity: 'sha512-GP7Q9w3zLe+MQh9M5uHWGpz8sTp23g9G0f+bCMGCchzy5/4TgjRMY7du+XWYYSNzu9YCJ1jUFJZYIM6ja0/c0Q==',
});
const MAX_PACKET_REPORT_BYTES = 16 * 1024 * 1024;
const MAX_PACKET_FAILURE_EVIDENCE_BYTES = 24 * 1024;
const SOURCE_PACKET_PHASES = new Set(['hosted-identity', 'project-identity', 'pinned-source-fetch', 'source-selection', 'source-copy', 'archive-and-inventory', 'write-report']);
const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024;
const MAX_NOTICE_BYTES = 1024 * 1024;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function ordinaryFile(filename, maximum) {
  const stat = lstatSync(filename);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1, `expected an ordinary owned file: ${filename}`);
  assert.ok(stat.size > 0 && stat.size <= maximum, `file size outside configured bound: ${filename}`);
  return readFileSync(filename);
}

function copyOwnedFile(source, destination, maximum) {
  const bytes = ordinaryFile(source, maximum);
  mkdirSync(path.dirname(destination), { recursive: true, mode: 0o755 });
  writeFileSync(destination, bytes, { flag: 'wx', mode: 0o644 });
  return { bytes: bytes.length, sha256: sha256(bytes) };
}

function runNpmCi() {
  assert.equal(process.version, 'v24.22.3', 'the public LAMMPS publisher requires the reviewed Node runtime');
  const npm = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['--version'], { encoding: 'utf8', timeout: 30_000, windowsHide: true });
  assert.ok(!npm.error && npm.status === 0, 'could not read the hosted npm version');
  assert.equal(npm.stdout.trim(), '11.19.1');
  const env = { ...process.env, NPM_CONFIG_IGNORE_SCRIPTS: 'true', NPM_CONFIG_REGISTRY: 'https://registry.npmjs.org/' };
  const result = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', [
    'ci', '--prefix', PACKAGE_ROOT, '--ignore-scripts', '--no-audit', '--no-fund',
  ], { cwd: ROOT, encoding: 'utf8', timeout: 180_000, windowsHide: true, env, maxBuffer: 2 * 1024 * 1024 });
  assert.ok(!result.error && result.status === 0, `isolated pinned LAMMPS npm ci failed: ${(result.stderr || '').slice(-1000)}`);
}

function extractArchiveFile(archivePath, report, archiveRelativePath) {
  const item = report.inventory.find(entry => entry.path === archiveRelativePath);
  assert.ok(item, `source packet inventory lacks required notice/source file ${archiveRelativePath}`);
  const bytes = execFileSync('tar', ['-xOzf', archivePath, '--', archiveRelativePath], {
    encoding: 'buffer', timeout: 30_000, maxBuffer: MAX_NOTICE_BYTES,
  });
  assert.equal(bytes.length, item.bytes, `archive member size differs from its source inventory: ${archiveRelativePath}`);
  assert.equal(sha256(bytes), item.sha256, `archive member SHA-256 differs from its source inventory: ${archiveRelativePath}`);
  return bytes;
}

function ensurePagesStage(stagingRoot, runnerTemp) {
  const root = path.resolve(stagingRoot);
  assert.ok(root.startsWith(runnerTemp + path.sep), 'public LAMMPS assets must be staged under unique RUNNER_TEMP ownership');
  const stat = lstatSync(root);
  assert.ok(stat.isDirectory() && !stat.isSymbolicLink(), 'Pages solver stage must be an existing ordinary directory');
  const destination = path.join(root, 'assets/solvers', DIRECTORY);
  assert.equal(existsSync(destination), false, 'LAMMPS public runtime destination must be new');
  mkdirSync(path.join(destination, 'engine'), { recursive: true, mode: 0o755 });
  mkdirSync(path.join(destination, 'source'), { recursive: true, mode: 0o755 });
  mkdirSync(path.join(destination, 'notices'), { recursive: true, mode: 0o755 });
  return { root, destination };
}

export function summarizeLammpsSourcePacketFailure(report) {
  assert.equal(report?.state, 'failed');
  assert.ok(report.context === 'pages' || report.context === 'inspection');
  assert.ok(report.sourceRepository === 'wowo515151/crystal-developer', 'source repository identity mismatch');
  assert.ok(/^[a-f0-9]{40}$/u.test(report.sourceCommit ?? ''), 'source commit identity malformed');
  assert.ok(/^[0-9]{1,32}$/u.test(report.runId ?? ''), 'workflow run id malformed');
  assert.ok(/^[0-9]{1,8}$/u.test(report.runAttempt ?? ''), 'workflow attempt malformed');
  assert.ok(report.package?.name === PACKAGE.name && report.package?.version === PACKAGE.version
    && report.package?.integrity === PACKAGE.integrity, 'pinned package identity mismatch');
  const upstream = ['wrapper', 'native'].map(key => {
    const pin = LAMMPS_SOURCE_PACKET_PINS[key];
    const source = report.upstream?.[key];
    assert.ok(source && source.name === pin.name && source.repository === pin.repository
      && source.commit === pin.commit && source.tree === pin.tree, 'upstream source identity mismatch');
    return { key, name: pin.name, repository: pin.repository, commit: pin.commit, tree: pin.tree };
  });
  const steps = (report.stepTimings ?? []).filter(step => step?.state === 'failed').slice(-4).map(step => {
    assert.ok(/^[A-Za-z0-9._:-]{1,96}$/u.test(step.name ?? ''), 'source step name is malformed');
    return { name: step.name, elapsedMs: Number.isSafeInteger(step.elapsedMs) && step.elapsedMs >= 0 ? step.elapsedMs : null };
  });
  const observed = report.failureObservation ?? {};
  const pinnedSource = observed.pinnedSource
    ? upstream.find(source => source.name === observed.pinnedSource.name
      && source.repository === observed.pinnedSource.repository
      && source.commit === observed.pinnedSource.commit
      && source.tree === observed.pinnedSource.tree)
    : null;
  const observation = {
    phase: SOURCE_PACKET_PHASES.has(observed.phase) ? observed.phase
      : SOURCE_PACKET_PHASES.has(report.failurePhase) ? report.failurePhase : 'unknown',
    failedStep: typeof observed.failedStep === 'string' && /^[A-Za-z0-9._:-]{1,96}$/u.test(observed.failedStep) ? observed.failedStep
      : typeof report.failureSubphase === 'string' && /^[A-Za-z0-9._:-]{1,96}$/u.test(report.failureSubphase) ? report.failureSubphase : null,
    category: ['REQUIRED_SOURCE_OR_TOOL_MISSING', 'HOSTED_STEP_TIMEOUT', 'SOURCE_IDENTITY_OR_BOUND_CHECK_FAILED', 'SOURCE_PACKET_STAGE_FAILED'].includes(report.failureCode)
      ? report.failureCode : 'SOURCE_PACKET_STAGE_FAILED',
    errorClass: ['assertion', 'missing-required-source-or-tool', 'timeout', 'stage-error'].includes(observed.errorClass) ? observed.errorClass : null,
    publicUrlClass: ['github-rest-pinned-git-tree-metadata', 'pinned-public-git-remote'].includes(observed.publicUrlClass)
      ? observed.publicUrlClass : 'not-classified',
  };
  if (pinnedSource) {
    observation.pinnedSource = { name: pinnedSource.name, repository: pinnedSource.repository, commit: pinnedSource.commit, tree: pinnedSource.tree };
    if (observation.publicUrlClass === 'github-rest-pinned-git-tree-metadata') {
      const [owner, repository] = new URL(pinnedSource.repository).pathname.replace(/\.git$/u, '').split('/').filter(Boolean);
      observation.publicEndpoint = `https://api.github.com/repos/${owner}/${repository}/git/trees/${pinnedSource.tree}?recursive=1`;
    } else if (observation.publicUrlClass === 'pinned-public-git-remote') observation.publicEndpoint = pinnedSource.repository;
  }
  if (observed.expectedHttpStatus === 200) observation.expectedHttpStatus = 200;
  if (Number.isInteger(observed.observedHttpStatus) && observed.observedHttpStatus >= 100 && observed.observedHttpStatus <= 599) {
    observation.observedHttpStatus = observed.observedHttpStatus;
  }
  if (pinnedSource && /^[a-f0-9]{40}$/iu.test(observed.treeIdentity?.expectedSha1 ?? '')
    && /^[a-f0-9]{40}$/iu.test(observed.treeIdentity?.observedSha1 ?? '')) {
    observation.treeIdentity = { expectedSha1: observed.treeIdentity.expectedSha1.toLowerCase(), observedSha1: observed.treeIdentity.observedSha1.toLowerCase() };
  }
  const bounds = {};
  for (const key of ['maxFileBytes', 'maxSourceBytes', 'maxFiles', 'maxArchiveBytes', 'maxReportBytes']) {
    if (Number.isSafeInteger(report.bounds?.[key]) && report.bounds[key] >= 0) bounds[key] = report.bounds[key];
  }
  const result = {
    schema: 'crystaldeveloper.lammps-source-packet-failure.v1',
    state: 'failed', context: report.context,
    source: {
      repository: report.sourceRepository, commit: report.sourceCommit,
      runId: report.runId, runAttempt: report.runAttempt,
    },
    package: { name: report.package?.name, version: report.package?.version, integrity: report.package?.integrity },
    upstream,
    bounds,
    observation,
    failedSteps: steps,
  };
  const bytes = Buffer.from(JSON.stringify(result, null, 2) + '\n');
  assert.ok(bytes.length <= MAX_PACKET_FAILURE_EVIDENCE_BYTES, 'source packet failure evidence exceeds bound');
  return bytes;
}

export async function publishLammpsRuntime(stagingRoot) {
  const identity = assertDataViewerPublisherIdentity();
  assert.equal(path.resolve(process.cwd()), ROOT, 'publisher must run from the checked-out project root');
  assertNoRootExtensions(ROOT);
  assert.equal(process.env.NPM_CONFIG_IGNORE_SCRIPTS, 'true');
  assert.equal(process.env.HOSTED_EXECUTION_AUTHORIZED, 'true');
  const runnerTemp = realpathSync(process.env.RUNNER_TEMP);
  const sourcePacketRoot = path.resolve(runnerTemp, `lammps-pages-source-packet-${identity.runId}-${identity.attempt}`);
  assert.ok(sourcePacketRoot.startsWith(runnerTemp + path.sep));
  assert.equal(existsSync(sourcePacketRoot), false, 'refusing to reuse a source packet staging directory');
  const { destination } = ensurePagesStage(stagingRoot, runnerTemp);

  const packageJson = JSON.parse(ordinaryFile(path.join(PACKAGE_ROOT, 'package.json'), 16 * 1024).toString('utf8'));
  const packageLock = JSON.parse(ordinaryFile(path.join(PACKAGE_ROOT, 'package-lock.json'), 32 * 1024).toString('utf8'));
  assert.equal(packageJson.name, '@crystal/lammps-browser-pilot');
  assert.deepEqual(packageJson.dependencies, { 'lammps.js': PACKAGE.version });
  assert.equal(packageJson.scripts, undefined, 'the isolated pinned package must have no lifecycle/build scripts');
  assert.equal(packageLock.lockfileVersion, 3);
  const lockedPackage = packageLock.packages?.['node_modules/lammps.js'];
  assert.equal(lockedPackage?.version, PACKAGE.version);
  assert.equal(lockedPackage?.resolved, 'https://registry.npmjs.org/lammps.js/-/lammps.js-1.6.2.tgz');
  assert.equal(lockedPackage?.integrity, PACKAGE.integrity);
  assert.equal(lockedPackage?.license, 'MIT', 'preserve the package metadata conflict; it does not characterize the GPLv2 engine source');
  assert.deepEqual(Object.keys(packageLock.packages ?? {}).sort(), ['', 'node_modules/lammps.js']);
  runNpmCi();

  const installedRoot = path.join(PACKAGE_ROOT, 'node_modules/lammps.js');
  const installedManifest = JSON.parse(ordinaryFile(path.join(installedRoot, 'package.json'), 1024 * 1024).toString('utf8'));
  assert.equal(installedManifest.name, 'lammps.js');
  assert.equal(installedManifest.version, PACKAGE.version);
  assert.equal(installedManifest.license, 'MIT');
  const runtimeClosure = inspectLammpsRuntimeImportClosure({
    readModule: relative => ordinaryFile(path.join(installedRoot, 'dist', relative), relative === 'cpp/lammps.js' ? 20 * 1024 * 1024 : 4 * 1024 * 1024),
  });

  const packet = await createLammpsSourcePacket({ context: 'pages', outputRoot: sourcePacketRoot, retainPayload: true });
  if (packet.report.state !== 'staged-pages-source-packet') {
    const evidencePath = path.join(ROOT, 'dataviewer-evidence/lammps-source-packet-failure.json');
    mkdirSync(path.dirname(evidencePath), { recursive: true });
    writeFileSync(evidencePath, summarizeLammpsSourcePacketFailure(packet.report), { flag: 'wx', mode: 0o600 });
  }
  assert.equal(packet.report.state, 'staged-pages-source-packet', `pinned source packet failed at ${packet.report.failurePhase ?? 'unknown phase'} (${packet.report.failureCode ?? 'unknown'})`);
  assert.equal(packet.report.context, 'pages');
  assert.equal(packet.report.sourceCompleteness.gitlinkCounts.unresolvedSelected, 0, 'a selected upstream gitlink still needs its separately pinned source snapshot');
  assert.ok(packet.archivePath?.startsWith(sourcePacketRoot + path.sep));
  const sourceManifestBytes = ordinaryFile(packet.reportPath, MAX_PACKET_REPORT_BYTES);
  assert.equal(sha256(sourceManifestBytes), sha256(Buffer.from(JSON.stringify(packet.report, null, 2) + '\n')));
  const archiveBytes = lstatSync(packet.archivePath).size;
  assert.ok(archiveBytes === packet.report.archive.bytes && archiveBytes <= MAX_ARCHIVE_BYTES);
  assert.equal(sha256(ordinaryFile(packet.archivePath, MAX_ARCHIVE_BYTES)), packet.report.archive.sha256);

  const files = [];
  const stageListed = (relative, source, maximum) => {
    const target = path.join(destination, ...relative.split('/'));
    const measured = copyOwnedFile(source, target, maximum);
    files.push({ path: `assets/solvers/${DIRECTORY}/${relative}`, ...measured });
    return target;
  };
  for (const module of runtimeClosure.files) {
    const relative = module.path.slice('engine/'.length);
    const source = path.join(installedRoot, 'dist', ...relative.split('/'));
    const target = path.join(destination, 'engine', ...relative.split('/'));
    const measured = copyOwnedFile(source, target, relative === 'cpp/lammps.js' ? 20 * 1024 * 1024 : 4 * 1024 * 1024);
    assert.equal(measured.bytes, module.bytes); assert.equal(measured.sha256, module.sha256);
    files.push({ path: `assets/solvers/${DIRECTORY}/engine/${relative}`, ...measured, role: 'pinned-serial-runtime-module' });
  }

  const sourceArchivePath = path.join(destination, 'source/lammps-corresponding-source.tar.gz');
  const archiveCopy = copyOwnedFile(packet.archivePath, sourceArchivePath, MAX_ARCHIVE_BYTES);
  assert.equal(archiveCopy.bytes, packet.report.archive.bytes); assert.equal(archiveCopy.sha256, packet.report.archive.sha256);
  files.push({ path: `assets/solvers/${DIRECTORY}/source/lammps-corresponding-source.tar.gz`, ...archiveCopy, role: 'complete-selected-corresponding-source-snapshot' });
  const packetManifestTarget = path.join(destination, 'source/lammps-source-packet-manifest.json');
  writeFileSync(packetManifestTarget, sourceManifestBytes, { flag: 'wx', mode: 0o644 });
  files.push({ path: `assets/solvers/${DIRECTORY}/source/lammps-source-packet-manifest.json`, bytes: sourceManifestBytes.length,
    sha256: sha256(sourceManifestBytes), role: 'source-archive-inventory-and-build-scope' });

  const packageMetadata = extractArchiveFile(packet.archivePath, packet.report, 'source/upstream/lammps.js/package.json');
  const sourcePackageManifest = JSON.parse(packageMetadata.toString('utf8'));
  assert.equal(sourcePackageManifest.name, 'lammps.js'); assert.equal(sourcePackageManifest.version, PACKAGE.version);
  assert.equal(sourcePackageManifest.license, 'MIT');
  const noticeSources = [
    ['notices/lammps.js-GPL-2.0-LICENSE.txt', 'source/upstream/lammps.js/LICENSE', 'pinned wrapper GPL-2.0 license text'],
    ['notices/LAMMPS-GPL-2.0-LICENSE.txt', 'source/upstream/lammps/LICENSE', 'pinned LAMMPS GPL-2.0 license text'],
    ['notices/project-MIT-LICENSE.txt', 'source/project/LICENSE', 'project first-party MIT license text'],
  ];
  for (const [relative, member, role] of noticeSources) {
    const bytes = extractArchiveFile(packet.archivePath, packet.report, member);
    assert.ok(bytes.length <= MAX_NOTICE_BYTES);
    if (relative.includes('GPL-2.0')) assert.match(bytes.toString('utf8'), /GNU GENERAL PUBLIC LICENSE[\s\S]{0,80}Version 2/u);
    if (relative.includes('project-MIT')) assert.match(bytes.toString('utf8'), /MIT License/iu);
    const target = path.join(destination, ...relative.split('/'));
    mkdirSync(path.dirname(target), { recursive: true }); writeFileSync(target, bytes, { flag: 'wx', mode: 0o644 });
    files.push({ path: `assets/solvers/${DIRECTORY}/${relative}`, bytes: bytes.length, sha256: sha256(bytes), role });
  }
  {
    const target = path.join(destination, 'notices/lammps.js-package.json');
    writeFileSync(target, packageMetadata, { flag: 'wx', mode: 0o644 });
    files.push({ path: `assets/solvers/${DIRECTORY}/notices/lammps.js-package.json`, bytes: packageMetadata.length,
      sha256: sha256(packageMetadata), role: 'upstream-npm-metadata-retained-with-MIT-claim-conflict' });
  }

  const rootLock = JSON.parse(ordinaryFile(path.join(ROOT, 'package-lock.json'), 4 * 1024 * 1024).toString('utf8'));
  const viewerLock = rootLock.packages?.['node_modules/3dmol'];
  assert.equal(viewerLock?.version, VIEWER.version); assert.equal(viewerLock?.integrity, VIEWER.integrity);
  assert.equal(viewerLock?.license, 'BSD-3-Clause');
  const viewerManifest = JSON.parse(ordinaryFile(path.join(ROOT, 'node_modules/3dmol/package.json'), 1024 * 1024).toString('utf8'));
  assert.equal(viewerManifest.version, VIEWER.version); assert.equal(viewerManifest.license, 'BSD-3-Clause');
  const viewerLicense = ordinaryFile(path.join(ROOT, 'node_modules/3dmol/LICENSE'), MAX_NOTICE_BYTES);
  assert.match(viewerLicense.toString('utf8'), /BSD-3-Clause/iu);
  assert.match(viewerLicense.toString('utf8'), /redistribution and use in source and binary forms/iu);
  const viewerTarget = path.join(destination, 'notices/3dmol-BSD-3-Clause-LICENSE.txt');
  writeFileSync(viewerTarget, viewerLicense, { flag: 'wx', mode: 0o644 });
  files.push({ path: `assets/solvers/${DIRECTORY}/notices/3dmol-BSD-3-Clause-LICENSE.txt`, bytes: viewerLicense.length,
    sha256: sha256(viewerLicense), role: 'existing-root-lock-pinned-renderer-license' });

  const importInventory = { schema: 1, package: 'lammps.js@1.6.2', sourceCommit: PACKAGE.commit,
    selectedVariant: 'serial', runtimeFiles: runtimeClosure.files, staticEdges: runtimeClosure.staticEdges,
    unselectedDynamicVariants: runtimeClosure.dynamicImports.filter(item => !item.selected), totalBytes: runtimeClosure.totalBytes };
  const importBytes = Buffer.from(JSON.stringify(importInventory, null, 2) + '\n');
  assert.ok(importBytes.length <= 96 * 1024);
  const importsTarget = path.join(destination, 'runtime-import-inventory.json');
  writeFileSync(importsTarget, importBytes, { flag: 'wx', mode: 0o644 });
  files.push({ path: `assets/solvers/${DIRECTORY}/runtime-import-inventory.json`, bytes: importBytes.length,
    sha256: sha256(importBytes), role: 'selected-runtime-module-closure-and-exclusions' });

  const publicBase = `assets/solvers/${DIRECTORY}`;
  const buildRecipeRecord = packet.report.inventory.find(item => item.path === 'source/upstream/lammps.js/cpp/build.py');
  assert.ok(buildRecipeRecord, 'source inventory does not include the pinned LAMMPS.js build recipe');
  const sourceBuildRecipe = [
    'Wrapper: cpp/build.py at pinned lammps.js commit; default release tag stable_30Sep2026_update1.',
    'Selected browser build: serial WebAssembly, LAMMPS MOLECULE package, MPI stubs; KOKKOS and Atomify variants are excluded.',
    'The selected source snapshot contains cpp/build.py, wrapper patches, cpp/lammpsweb, cpp/extra_src, and the pinned native LAMMPS src/lib/cmake areas.',
    'No upstream build script was executed by the source-packet publisher, and no independent rebuild or bit-identical binary claim is made.',
  ].join(' ');
  const noticeText = [
    'This directory contains the pinned lammps.js 1.6.2 serial browser runtime and its selected corresponding-source snapshot.',
    'The pinned wrapper and native LAMMPS LICENSE files state GPL version 2; both complete original texts and the project MIT license are included here.',
    'The npm package manifest separately claims MIT. That metadata is retained verbatim; the engine is distributed as GPL-2.0 based on the pinned wrapper and native source licenses.',
    'The existing root-lock-pinned 3Dmol.js 3.0.0 renderer is BSD-3-Clause; its full license text is included. The renderer bundle itself is supplied by the existing DataViewer release.',
    'The source archive inventory records exact upstream commit/tree identities, selected files, Git blob IDs, SHA-256 hashes, and archive hash.',
    sourceBuildRecipe,
    'Numerical scope: a two-site generic Lennard-Jones pair with an analytic 12/6 energy/minimum reference. Reduced parameters are user-supplied; no physical argon or other species parameterization is asserted.',
  ].join('\n') + '\n';
  const noticeBytes = Buffer.from(noticeText, 'utf8');
  const noticeTarget = path.join(destination, 'notices/THIRD_PARTY_NOTICES.txt');
  writeFileSync(noticeTarget, noticeBytes, { flag: 'wx', mode: 0o644 });
  files.push({ path: `assets/solvers/${DIRECTORY}/notices/THIRD_PARTY_NOTICES.txt`, bytes: noticeBytes.length,
    sha256: sha256(noticeBytes), role: 'first-party-scope-and-attribution-notice' });

  const manifest = {
    schema: 'crystaldeveloper.lammps-public-runtime.v1', source: identity,
    upstream: {
      wrapper: { repository: 'https://github.com/andeplane/lammps.js', commit: PACKAGE.commit,
        tree: '6b23ba047a56ee352efd41529e50c43b3fdf33dd', npmPackage: 'lammps.js@1.6.2', npmIntegrity: PACKAGE.integrity,
        publishedMetadataLicense: 'MIT', sourceLicense: 'GPL-2.0' },
      native: { repository: 'https://github.com/lammps/lammps', commit: NATIVE.commit,
        tree: 'fb46e34ff904f48a3a68191e27f00a091c376d15', releaseTag: NATIVE.tag, sourceLicense: 'GPL-2.0' },
      sourceLinks: [
        `https://github.com/andeplane/lammps.js/tree/${PACKAGE.commit}`,
        `https://github.com/andeplane/lammps.js/blob/${PACKAGE.commit}/cpp/build.py`,
        `https://github.com/lammps/lammps/tree/${NATIVE.commit}`,
      ],
    },
    selectedBuild: { variant: 'serial', lammpsPackage: 'MOLECULE', mpi: 'MPI stubs', excluded: ['KOKKOS', 'Atomify'], recipe: sourceBuildRecipe,
      recipeUrl: `https://github.com/andeplane/lammps.js/blob/${PACKAGE.commit}/cpp/build.py`, recipeSha256: buildRecipeRecord.sha256,
      sourcePacketManifest: `${publicBase}/source/lammps-source-packet-manifest.json`,
      sourceArchive: `${publicBase}/source/lammps-corresponding-source.tar.gz`, sourceArchiveBytes: archiveCopy.bytes,
      sourceArchiveSha256: archiveCopy.sha256, sourceInventorySha256: sha256(sourceManifestBytes),
      completeness: packet.report.sourceCompleteness,
      rebuildLimitation: 'This publisher verifies the pinned source snapshot and the selected serial build recipe but does not execute the upstream build or independently rebuild/attest the shipped npm runtime.' },
    runtime: { package: 'lammps.js@1.6.2', variant: 'serial', entry: `${publicBase}/engine/cpp/lammps.js`,
      moduleInventory: `${publicBase}/runtime-import-inventory.json`, files: runtimeClosure.files,
      method: 'LAMMPS pair_style lj/cut; two generic sites; fixed input template; no arbitrary script execution',
      validation: 'Independent analytic 12/6 pair energy plus analytic minimum energy=-epsilon and separation=2^(1/6)*sigma; positions exported by syncParticles(copy:true) as Float32Array.' },
    notices: { directory: `${publicBase}/notices`, index: `${publicBase}/notices/THIRD_PARTY_NOTICES.txt`,
      renderer: { package: '3dmol@3.0.0', license: 'BSD-3-Clause', integrity: VIEWER.integrity,
        fullLicense: `${publicBase}/notices/3dmol-BSD-3-Clause-LICENSE.txt`, rendererBundle: 'Supplied by the existing root-lock-pinned DataViewer release.' },
      originalLicenses: ['lammps.js GPL-2.0', 'LAMMPS GPL-2.0', 'project MIT', '3dmol BSD-3-Clause'] },
    files,
  };
  const manifestBytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n');
  assert.ok(manifestBytes.length <= 256 * 1024, 'LAMMPS runtime manifest exceeds metadata budget');
  const manifestTarget = path.join(destination, 'runtime-manifest.json');
  writeFileSync(manifestTarget, manifestBytes, { flag: 'wx', mode: 0o644 });
  files.push({ path: `${publicBase}/runtime-manifest.json`, bytes: manifestBytes.length, sha256: sha256(manifestBytes), role: 'runtime-provenance-and-file-integrity-manifest' });
  return { engine: 'lammps-lj-pair', directory: publicBase, manifest: `${publicBase}/runtime-manifest.json`,
    retainedSourcePacket: { location: 'unique RUNNER_TEMP source packet directory', archiveBytes: packet.report.archive.bytes,
      archiveSha256: packet.report.archive.sha256, inventoryBytes: sourceManifestBytes.length, inventorySha256: sha256(sourceManifestBytes) }, files };
}
