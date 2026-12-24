// One hosted genuine capture, explicit native baseline and explicit fresh replay.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { canonical } from '../packages/imports/src/json.ts';
import { acquirePubChemIdentityCapture } from '../packages/chains/src/pubchem-identity-data.ts';
import { inspectPubChemMMFF94ReplayBaseline, retainPubChemMMFF94VersionedStudy,
  replayPubChemMMFF94VersionedStudy } from '../packages/sdk/src/pubchem-mmff94-replay.mjs';
import { stageSolverPackages } from './stage-solver-packages.mjs';
import { MemoryProjectBackend } from '../packages/projects/src/store.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../packages/projects/src/owned-project-contracts.ts';
import { WorkbenchProjectSession } from '../apps/headless/src/project-session.ts';
import { savePubChemMMFF94ReplayBaseline, readPubChemMMFF94ReplayBaseline, savePubChemMMFF94ReplayResult,
  readPubChemMMFF94ReplayResult } from '../apps/headless/src/pubchem-mmff94-replay-project.mjs';
import { sha256Text } from '../packages/chains/src/sha256.ts';

assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(process.env.RUNNER_OS, 'Linux');
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
assert.equal(process.env.GITHUB_WORKFLOW_REF,
  'wowo515151/crystal-developer/.github/workflows/pubchem-mmff94-replay.yml@refs/heads/main');
assert.equal(process.env.GITHUB_RUN_ATTEMPT, '1');
assert.match(process.env.EXPECTED_SHA || '', /^[a-f0-9]{40}$/);
assert.equal(process.env.GITHUB_SHA, process.env.EXPECTED_SHA);
assert.equal(process.version, 'v24.22.3');
const spec = JSON.parse(readFileSync('solver-pipeline/packages.json', 'utf8')).packages.find(p => p.name === 'openchemlib');
assert.equal(spec.version, '9.26.0'); assert.equal(spec.license, 'BSD-3-Clause');
assert.equal(spec.url, 'https://registry.npmjs.org/openchemlib/-/openchemlib-9.26.0.tgz');
assert.equal(spec.integrity, 'sha512-pbB641c9ykhZC8eRjqQzaaYhMOWiyp2RTsZo/fvgw7fie6fvMkgzsSvK+6/ERSOTZzyZ4X8ukhJG/MxI7aGFMA==');
assert.deepEqual(spec.members, { 'package/dist/openchemlib.js': 'openchemlib.js',
  'package/dist/resources.json': 'resources.json', 'package/LICENSE': 'openchemlib-LICENSE.txt' });
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'ocl-replay-manifest-'));
const hash = value => createHash('sha256').update(canonical(value)).digest('hex');
try {
  const manifest = join(temp, 'manifest.json');
  writeFileSync(manifest, JSON.stringify({ schema: 1, packages: [spec] }));
  const staged = await stageSolverPackages(process.cwd(), manifest);
  assert.equal(staged.packages.length, 1);
  const capture = await acquirePubChemIdentityCapture(['4133'], { signal: AbortSignal.timeout(90000) });
  const baseline = await retainPubChemMMFF94VersionedStudy(capture, '4133');
  assert.equal(baseline.runtime.format, 'mmff94-native-runtime@3');
  const originalHash = baseline.sha256;
  const inspected = await inspectPubChemMMFF94ReplayBaseline(baseline);
  assert.equal(inspected.study.cid, '4133');
  // Format-compatibility fixture only. It is not a historical runtime receipt.
  const legacyFixture = structuredClone(baseline);
  legacyFixture.runtime.format = 'mmff94-native-runtime@1';
  legacyFixture.runtime.scope = 'pinned OCL assets, Node executable and selected first-party sources; OS libraries unbound';
  const legacySourcePaths = [
    'apps/headless/src/native-pubchem-mmff94-worker.mjs', 'dataviewer/solvers/adapters/openchemlib-input.mjs',
    'dataviewer/solvers/adapters/openchemlib-single.mjs', 'dataviewer/solvers/adapters/openchemlib-ensemble-core.mjs',
    'dataviewer/solvers/adapter-contract.mjs', 'dataviewer/solvers/adapters/molstar-view-contract.mjs',
    'packages/sdk/src/pubchem-mmff94-native.mjs', 'packages/sdk/src/pubchem-mmff94-replay.mjs',
    'packages/sdk/src/pubchem-solver-selection.mjs', 'packages/sdk/src/pubchem-identity.mjs',
    'packages/chains/src/pubchem-mmff94-study.ts', 'packages/chains/src/pubchem-mmff94-selection.ts',
    'packages/chains/src/pubchem-identity.ts', 'packages/chains/src/sha256.ts', 'packages/imports/src/json.ts',
    'packages/contracts/src/json.ts', 'dataviewer/solvers/registry.mjs', 'dataviewer/solvers/pubchem-profiles.mjs'
  ];
  legacyFixture.runtime.sources = Object.fromEntries(legacySourcePaths.map(path => [path,
    createHash('sha256').update(readFileSync(path)).digest('hex')]));
  const { sha256: legacyHash, ...legacyBody } = legacyFixture;
  legacyFixture.sha256 = hash(legacyBody);
  assert.equal((await inspectPubChemMMFF94ReplayBaseline(legacyFixture)).sha256, legacyFixture.sha256);
  await assert.rejects(replayPubChemMMFF94VersionedStudy(legacyFixture), { code: 'RUNTIME_MISMATCH' });
  const inputs = {}, initial = {
    source: { documentId: 'document:mmff94-replay', revision: 1, source: '', hash: await sha256Text('') },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
      schemaHash: ownedProjectSchemaPins.JsonRecord, inputs, hash: await sha256Text(JSON.stringify(inputs)) },
    packs: [], priceOverrides: {}, authoredRecords: [], preferences: {}
  };
  const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash: sha256Text, timestamp: () => new Date().toISOString() });
  const session = await WorkbenchProjectSession.open(store, 'project:mmff94-replay', 'MMFF94 replay', initial);
  await savePubChemMMFF94ReplayBaseline(session, session.state.project.revision, baseline);
  const reopened = await WorkbenchProjectSession.open(store, 'project:mmff94-replay', 'Unused', initial);
  const retained = await readPubChemMMFF94ReplayBaseline(reopened, reopened.state.project.revision, baseline.sha256);
  assert.equal(retained.sha256, originalHash);
  const altered = structuredClone(baseline);
  altered.study.input.maxIterations = 999;
  await assert.rejects(inspectPubChemMMFF94ReplayBaseline(altered), { code: 'VALIDATION_FAILED' });
  const changedRuntime = structuredClone(baseline);
  changedRuntime.runtime.node = 'v0.0.0';
  const { sha256: ignored, ...body } = changedRuntime;
  changedRuntime.sha256 = hash(body);
  await assert.rejects(replayPubChemMMFF94VersionedStudy(changedRuntime), { code: 'RUNTIME_MISMATCH' });
  const abort = new AbortController(); abort.abort();
  await assert.rejects(replayPubChemMMFF94VersionedStudy(baseline, { signal: abort.signal }), { code: 'CANCELLED' });
  const fresh = await replayPubChemMMFF94VersionedStudy(retained);
  assert.equal(baseline.sha256, originalHash);
  assert.equal(fresh.originalBaselineSHA256, originalHash);
  assert.ok(['exact-result-identity','engineering-tolerance'].includes(fresh.comparison.grade));
  await savePubChemMMFF94ReplayResult(reopened, reopened.state.project.revision, baseline.sha256, fresh);
  const reloaded = await WorkbenchProjectSession.open(store, 'project:mmff94-replay', 'Unused', initial);
  const receipt = await readPubChemMMFF94ReplayResult(reloaded, reloaded.state.project.revision, baseline.sha256, fresh.sha256);
  assert.equal(receipt.sha256, fresh.sha256);
  assert.equal((await readPubChemMMFF94ReplayBaseline(reloaded, reloaded.state.project.revision, baseline.sha256)).sha256, originalHash);
  await assert.rejects(savePubChemMMFF94ReplayBaseline(reloaded, 1, baseline), { code: 'REVISION_CONFLICT' });
  // Temporarily withhold only the staged hosted resource, then restore it.
  // The replay must reject before worker execution and must never acquire a replacement.
  const resource = 'assets/solvers/resources.json', held = resource + '.replay-check-held';
  renameSync(resource, held);
  try {
    await assert.rejects(replayPubChemMMFF94VersionedStudy(baseline), { code: 'DEPENDENCY_UNAVAILABLE' });
  } finally { renameSync(held, resource); }
  console.log('MMFF94_REPLAY_SUMMARY=' + JSON.stringify({ cid: '4133', sourceCommit: process.env.EXPECTED_SHA,
    baselineSHA256: originalHash, originalStudySHA256: baseline.study.sha256, freshStudySHA256: fresh.freshStudy.sha256,
    captureSHA256: baseline.study.binding.captureSHA256, inputSHA256: baseline.study.binding.inputSHA256,
    propertiesSHA256: baseline.study.binding.propertiesSHA256, runtimeSHA256: hash(baseline.runtime),
    node: baseline.runtime.node, platform: baseline.runtime.platform, arch: baseline.runtime.arch,
    comparison: fresh.comparison, runtimeFormat: baseline.runtime.format,
    legacyFormatFixtureInspectableAndReplayRejected: true, inspectionInert: true, alteredBindingRejected: true,
    runtimeMismatchRejected: true, missingResourceRejected: true, precancelRejected: true, originalPreserved: true,
    projectReopened: true, separateReplayReceipt: true, staleRevisionRejected: true, replaySHA256: fresh.sha256,
    scientificQualification: false, rawBodiesPublished: false, publicDeployment: false }));
} finally { rmSync(temp, { recursive: true, force: true }); }
