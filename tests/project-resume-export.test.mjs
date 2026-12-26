import test from 'node:test';
import assert from 'node:assert/strict';
import { sealProjectResumeInspection as seal } from '../packages/projects/src/project-resume-export.ts';
import { inspectResearchPackageResume as inspect } from '../packages/projects/src/research-package-resume.ts';
import { validateResearchPackageJSON } from '../packages/projects/src/research-package.ts';
import { ProjectStore, validatePortableProject } from '../packages/projects/src/store.ts';
import { createOwnedProjectContracts } from '../packages/projects/src/owned-project-contracts.ts';
import { canonical } from '../packages/imports/src/json.ts';
import { sha256Text as hash } from '../packages/chains/src/sha256.ts';

const digest = value => hash(canonical(value));
const budget = { sourceBytes: 262144, inputBytes: 2097152, rpcBytes: 1048576,
  guestHeapBytes: 1048576, guestStackBytes: 65536, pendingCalls: 1, logEvents: 1, logBytes: 1,
  wallTimeMs: 10, compileTimeMs: 10, artifactBytes: 2097152, nativeWorkers: 1 };
const runId = 'inert', source = { documentId: 'sample', revision: 1, source: 'unexecuted fixture', hash: await hash('unexecuted fixture') };
const inputs = { definition: { schemaVersion: 2, id: 'Example', outputs: ['A'], limits: {},
  nodes: [{ id: 'A', operator: 'Mark', parameters: { mode: 'one' }, bindings: [{ port: 'data', input: 'sample' }] }] },
  inputs: { sample: { value: 'μ' } } };
const input = { revision: 1, schemaId: 'example', schemaVersion: '1', schemaHash: await hash('schema'), inputs,
  hash: await hash(JSON.stringify(inputs)) };
const document = { source, input, packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
const provenance = { origin: 'synthetic_fixture', extraction: 'derived', review: 'unreviewed', phaseMatch: 'unresolved',
  sources: [{ id: 'local', originalRecord: 'fixture', snapshotVersion: '1', snapshotHash: await digest(inputs.inputs.sample),
    license: 'unresolved', retrievedAt: '2026-12-25T20:00:00-06:00' }],
  methodId: 'Mark', methodVersion: '2', inputIds: ['sample'], limitations: ['synthetic'] };
const result = { format: 'json', kind: 'json', value: { label: 'λ' }, rowType: 'generic', source, provenance };
const summary = { id: 'A', runId, kind: 'json', name: 'sample', status: 'complete', hash: await digest(result),
  bytes: new TextEncoder().encode(canonical(result.value)).length, mediaType: 'application/json', provenance };
const capture = { runId, artifacts: [{ ...result, summary, artifactId: 'A', status: 'retained', durability: 'memory' }],
  events: { status: 'retained', value: { schema: 'chain-completed@1', completed: [{ nodeId: 'A', resultSHA256: summary.hash }] } } };
const manifest = { schema: 1, runId, state: 'succeeded', sourceHash: source.hash, inputHash: input.hash,
  emittedHash: await hash(''), releaseId: 'fixture', versions: { sdk: '1', compiler: '1', runtime: '1', algorithms: [{ id: 'Mark', version: '2' }] },
  seed: 5, budget, packs: [], models: [], scenarios: [{ id: 'sample', inputPath: ['inputs', 'sample'],
    inputHash: await hash(JSON.stringify(inputs.inputs.sample)), normalizedHash: null }],
  coverage: { profile: 'chain-study-bindings@1', runtimeSHA256: await hash('fixture') }, diagnostics: [],
  artifacts: [{ id: 'A', hash: summary.hash, bytes: summary.bytes, status: 'complete' }] };
const run = { runId, projectRevision: 1, source, input, packs: [], state: 'succeeded', emittedJavaScript: '', manifest, artifacts: [summary] };
const project = { schema: 1, id: 'project', title: 'Study', revision: 2,
  revisions: [{ revision: 1, savedAt: '2026-12-25T20:00:00-06:00', document, hash: await hash(JSON.stringify(document)) }],
  runs: [{ ...run, hash: await hash(JSON.stringify(run)) }] };
const store = new ProjectStore({ durability: 'memory', get: async () => JSON.stringify(project),
  compareAndSwap: async () => assert.fail('Export must remain read-only') },
  { contracts: createOwnedProjectContracts(), hash, timestamp: () => assert.fail('No clock read') });
const projectText = await store.export(project.id), retained = JSON.stringify(capture);

test('portable run and retained payload round-trip as inert history with independent digests', async () => {
  const snapshot = structuredClone(capture);
  const pending = seal(projectText, JSON.stringify(snapshot));
  snapshot.artifacts[0].value.label = 'changed';
  const output = await pending;
  assert.deepEqual(output, await seal(projectText, retained));
  assert.equal(output.custody.archiveSHA256, await hash(output.archiveText));
  assert.equal(output.custody.projectSHA256, await hash(projectText));
  assert.ok(!output.archiveText.includes('retainSeparately'));
  assert.equal(output.report.resumeAllowed, false);
  assert.ok(output.report.global.includes('unresolved-package-replay'));
  assert.ok(output.report.rows.every(row => row.status === 'stale'));
  const reopened = await validateResearchPackageJSON(output.archiveText, hash);
  const evidence = reopened.manifest.entries.find(item => item.kind === 'evidence').data;
  const study = JSON.parse(output.currentText).study;
  assert.equal(study.permissions, await digest(evidence.permissions));
  assert.equal(study.environment, await digest(evidence.environment));
  assert.equal(study.runtime, manifest.coverage.runtimeSHA256);
  assert.deepEqual(study.definition.nodes[0].parameters, inputs.definition.nodes[0].parameters);
  assert.deepEqual(evidence.environment.versions.algorithms, manifest.versions.algorithms);
  assert.equal(evidence.permissions.status, 'unresolved');
  assert.deepEqual(evidence.permissions.references, provenance.sources);
  assert.equal(evidence.bindings[0].summary.hash, summary.hash);
  assert.ok(Object.isFrozen(output.custody) && !output.custody.rightsGranted);
  assert.equal(reopened.manifest.entries.find(item => item.id === 'A').data.result.value.label, 'λ');
  const changed = JSON.parse(output.currentText);
  changed.study.inputs.sample.value = 100;
  const report = await inspect(output.archiveText, output.custody.manifestSHA256, JSON.stringify(changed));
  assert.deepEqual(report.rows[0].changedInputs, ['sample']);
  await assert.rejects(inspect(output.archiveText, 'f'.repeat(64), output.currentText), { code: 'ARCHIVE_SUBSTITUTION' });
});

test('missing, substituted, stale or forged retained data cannot be sealed', async () => {
  for (const change of [x => x.artifacts.pop(), x => x.artifacts.push(x.artifacts[0]),
    x => x.artifacts[0].value.label = 'x', x => x.artifacts[0].provenance.methodVersion = 'other',
    x => x.events.value.completed[0].resultSHA256 = '0'.repeat(64), x => x.events.status = 'unavailable',
    x => x.artifacts[0].rightsGranted = true, x => x.permissions = 'granted']) {
    const copy = structuredClone(capture);
    change(copy);
    await assert.rejects(seal(projectText, JSON.stringify(copy)));
  }
  await assert.rejects(seal(projectText, retained.replace('"runId"', '"runId":"other","runId"')));
});

test('validate immutable run and operator declarations before sealing', async () => {
  await assert.rejects(seal(projectText.replace('unexecuted fixture', 'changed'), retained));
  for (const change of [r => r.manifest.versions.algorithms[0].version = 'other',
    r => r.manifest.versions.algorithms.push(r.manifest.versions.algorithms[0]), r => r.manifest.scenarios = [],
    r => r.manifest.coverage.rightsStatus = 'granted']) {
    const copy = structuredClone(project);
    const { hash: original, ...row } = copy.runs[0];
    change(row);
    copy.runs[0] = { ...row, hash: await hash(JSON.stringify(row)) };
    await assert.rejects(seal(JSON.stringify(copy), retained));
  }
});

test('bounded UTF-8 and immutable text boundary', async () => {
  await assert.rejects(seal(projectText, 'μ'.repeat(1048576)), { code: 'INVALID_CAPTURE_BUDGET' });
  await assert.rejects(seal(projectText, 'a'.repeat(2097153)), { code: 'INVALID_CAPTURE_BUDGET' });
  await assert.rejects(seal(projectText, capture), { code: 'INVALID_CAPTURE_BUDGET' });
});

test('saved document after completion invalidates the selected run', async () => {
  const newer = structuredClone(project);
  newer.revision = 3;
  newer.revisions.push({ ...newer.revisions[0], revision: 3 });
  await assert.rejects(seal(JSON.stringify(newer), retained), { code: 'UNSUPPORTED_RUN' });
});

test('a plain exported project remains readable but cannot supply missing evidence', async () => {
  const plain = JSON.stringify({ ...project, revision: 1, runs: [] });
  assert.equal((await validatePortableProject(plain, { contracts: createOwnedProjectContracts(), hash })).revision, 1);
  await assert.rejects(seal(plain, retained));
});
