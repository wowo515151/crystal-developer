import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { rename } from 'node:fs/promises';
import { canonical } from '../packages/imports/src/json.ts';
import { sha256Text } from '../packages/chains/src/sha256.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../packages/projects/src/store.ts';
import { WorkbenchProjectSession } from '../apps/headless/src/project-session.ts';
import { readRetainedPlaneBaseline, saveRetainedPlaneBaseline, replayRetainedPlaneProject,
  saveRetainedPlaneReplay, readRetainedPlaneReplay } from '../apps/headless/src/retained-plane-replay-project.ts';
import { retainRetainedPlaneVersionedStudy, inspectRetainedPlaneBaseline, inspectRetainedPlaneReplayResult,
  preflightRetainedPlaneReplay } from '../packages/sdk/src/retained-plane-replay.mjs';

const check = (condition, code) => { if (!condition) throw Error(code); };
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  /^[a-f0-9]{40}$/.test(process.env.EXPECTED_SHA ?? '') && process.env.GITHUB_SHA === process.env.EXPECTED_SHA &&
  process.env.GITHUB_RUN_ATTEMPT === '1' && process.versions.node === '24.22.3' &&
  process.env.ImageVersion === '20261129.29.1', 'IDENTITY');
const hash = value => createHash('sha256').update(canonical(value)).digest('hex');
const clone = value => JSON.parse(JSON.stringify(value));
const selection = { structureId: 'jarvis:v11:f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5:JVASP-104:structure',
  millerIndices: [0,1,0] };
const baseline = await retainRetainedPlaneVersionedStudy(selection);
const preflight = await preflightRetainedPlaneReplay(baseline);
assert.equal(preflight.executed, false);
assert.equal(preflight.projectionSHA256, baseline.observation.result.inputs.projection.bindingSHA256);
await inspectRetainedPlaneBaseline(baseline);
const legacy = { kind: 'retained-jarvis-plane-study@1', observation: baseline.observation };
await assert.rejects(inspectRetainedPlaneBaseline(legacy));
const changed = clone(baseline);
changed.runtime.sources['packages/chains/src/retained-reciprocal-plane.ts'] = '0'.repeat(64);
{ const { sha256: _old, ...body } = changed; changed.sha256 = hash(body); }
await assert.rejects(preflightRetainedPlaneReplay(changed), e => e.code === 'RUNTIME_MISMATCH');
const wrongSelection = clone(baseline);
wrongSelection.selection.millerIndices = [1,0,0];
{ const { sha256: _old, ...body } = wrongSelection; wrongSelection.sha256 = hash(body); }
await assert.rejects(preflightRetainedPlaneReplay(wrongSelection));
const abort = new AbortController(); abort.abort();
await assert.rejects(preflightRetainedPlaneReplay(baseline, { signal: abort.signal }), e => e.code === 'CANCELLED');
const shard = 'apps/web/public/data-packs/packs/real_v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955/structures/structures_000_bb9b5e88b383c3fc.json';
const original = new URL('../' + shard, import.meta.url), held = new URL('../' + shard + '.fixture-held', import.meta.url);
await rename(original, held);
try {
  await assert.rejects(preflightRetainedPlaneReplay(baseline), e => e.code === 'DEPENDENCY_UNAVAILABLE');
} finally { await rename(held, original); }

const source = '// authored retained-plane project fixture';
const inputs = {};
const doc = { source: { documentId: 'document:plane-fixture', revision: 1, source, hash: await sha256Text(source) },
  input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
    schemaHash: ownedProjectSchemaPins.JsonRecord, inputs, hash: await sha256Text(JSON.stringify(inputs)) },
  packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash: sha256Text, timestamp: () => new Date().toISOString() });
const session = await WorkbenchProjectSession.open(store, 'project:plane-replay-fixture', 'Plane replay fixture', doc);
const current = () => true;
await assert.rejects(saveRetainedPlaneBaseline(session, 1, clone(baseline), current));
await saveRetainedPlaneBaseline(session, 1, baseline, current);
const reopened = await WorkbenchProjectSession.open(store, 'project:plane-replay-fixture', 'Unused', doc);
const read = await readRetainedPlaneBaseline(reopened, 2, baseline.sha256);
assert.deepEqual(read, baseline);
await assert.rejects(replayRetainedPlaneProject(reopened, 2, baseline.sha256, () => false), e => e.code === 'REVISION_CONFLICT');
const stale = await WorkbenchProjectSession.open(store, 'project:plane-replay-fixture', 'Unused', doc);
const result = await replayRetainedPlaneProject(reopened, 2, baseline.sha256, current);
assert.equal(result.comparison.grade, 'exact-result-identity');
assert.equal(result.comparison.maxScaledDelta, 0);
await inspectRetainedPlaneReplayResult(result, read);
await assert.rejects(saveRetainedPlaneReplay(reopened, 2, baseline.sha256, clone(result), current));
await saveRetainedPlaneReplay(reopened, 2, baseline.sha256, result, current);
await assert.rejects(replayRetainedPlaneProject(stale, 2, baseline.sha256, current), e => e.code === 'REVISION_CONFLICT');
const final = await WorkbenchProjectSession.open(store, 'project:plane-replay-fixture', 'Unused', doc);
const retained = await readRetainedPlaneReplay(final, 3, baseline.sha256, result.sha256);
assert.deepEqual(retained, result);
console.log('RETAINED_PLANE_REPLAY_RESULT=' + JSON.stringify({ commit: process.env.EXPECTED_SHA, runId: process.env.GITHUB_RUN_ID,
  selected: 'JVASP-104', millerIndices: [0,1,0], baselineSHA256: baseline.sha256, replaySHA256: result.sha256,
  sourceBindingSHA256: baseline.observation.result.inputs.projection.bindingSHA256,
  inputsSHA256: baseline.observation.result.inputsSHA256, definitionSHA256: baseline.observation.result.definitionSHA256,
  artifactSHA256: result.comparison.freshArtifactSHA256, grade: result.comparison.grade, maxScaledDelta: result.comparison.maxScaledDelta,
  runtimeSHA256: hash(baseline.runtime), reopened: true, rejected: ['legacy','changed-runtime','changed-selection','missing-shard',
    'cancelled','stale-selection','stale-revision','unissued-save'], scientificQualification: false,
  scope: 'one native retained-source geometry; OS libraries and loaded-byte attestation unbound' }));
