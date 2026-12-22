import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { ResearchPackageError, sealResearchPackage, validateResearchPackageJSON } from '../../packages/projects/src/research-package.ts';
import { canonical } from '../../packages/imports/src/json.ts';

const sha256 = async text => createHash('sha256').update(text, 'utf8').digest('hex');
const entry = (id, kind, path, data, extra = {}) => ({ id, kind, path, required: ['source', 'inputs', 'events'].includes(kind), availability: 'included', data, ...extra });
function completeDraft() {
  return {
    packageId: 'research:fixture-1', createdAt: '2026-12-01T00:00:00.000Z', producer: { id: 'crystal-workbench', version: 'fixture-1' },
    completeness: { requestedState: 'complete', dependencyInventory: 'complete', reasons: [] },
    replayCompatibility: { state: 'declared-compatible', runtime: { id: 'fixture-runtime', version: '1', sha256: 'c'.repeat(64) } },
    entries: [
      entry('source:1', 'source', 'source/source.json', 'const fixtureOnly = "not executed"; 🧪'),
      entry('inputs:1', 'inputs', 'inputs/inputs.json', { value: '0.00000000000000000001' }),
      entry('events:1', 'events', 'events/events.json', []),
      entry('artifact:1', 'artifact-data', 'artifacts/result.json', { state: 'synthetic' }, { required: true }),
      entry('evidence:1', 'evidence', 'evidence/reference.json', { descriptor: 'synthetic-only' }),
      entry('model:fixture', 'dependency', 'dependencies/models/fixture.json', { descriptor: 'synthetic-only' }, { dependencyKind: 'model' }),
      entry('license:fixture', 'dependency', 'dependencies/licenses/fixture.json', { descriptor: 'synthetic-notice-text' }, { dependencyKind: 'license' }),
      entry('rights:fixture', 'evidence', 'evidence/rights-review.json', { status: 'synthetic-evidence' })
    ],
    dependencies: [
      { kind: 'model', id: 'model:fixture', version: 'fixture-1', availability: 'included', entryId: 'model:fixture' },
      { kind: 'license', id: 'license:fixture', version: 'fixture-1', availability: 'included', entryId: 'license:fixture',
        rightsStatus: 'evidence-recorded', rightsEvidenceEntryId: 'rights:fixture' }
    ]
  };
}
async function rejectsCode(promise, code) {
  await assert.rejects(promise, error => error instanceof ResearchPackageError && error.code === code);
}

test('seals UTF-8 JSON identities for source, inputs, events, artifacts and evidence', async () => {
  const sealed = await sealResearchPackage(completeDraft(), sha256);
  const checked = await validateResearchPackageJSON(sealed.text, sha256);
  const source = checked.manifest.entries.find(row => row.kind === 'source');
  assert.equal(source.bytes, new TextEncoder().encode(JSON.stringify('const fixtureOnly = "not executed"; 🧪')).length);
  assert.match(source.sha256, /^[a-f0-9]{64}$/);
  assert.equal(checked.manifest.completeness.state, 'complete');
  assert.equal(checked.manifest.replayCompatibility.state, 'declared-compatible');
  assert.deepEqual(checked.validation.stages, ['raw-json', 'schema-and-paths', 'payload-integrity', 'reference-closure', 'manifest-integrity']);
  assert.equal('restore' in checked, false);
  assert.equal(Object.isFrozen(checked), true);
  assert.equal(Object.isFrozen(checked.manifest.entries[0].data), true);
  assert.equal(Object.isFrozen(sealed), true);
});

test('snapshots caller data before asynchronous hashing and freezes the sealed result', async () => {
  const draft = completeDraft();
  let started;
  const hashStarted = new Promise(resolve => { started = resolve; });
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let first = true;
  const delayedHash = async text => {
    if (first) { first = false; started(); await gate; }
    return sha256(text);
  };
  const pending = sealResearchPackage(draft, delayedHash);
  await hashStarted;
  draft.entries[0].data = 'changed after the first hash began';
  draft.entries.push(entry('late:mutation', 'artifact-data', 'artifacts/late.json', { changed: true }));
  release();
  const sealed = await pending;
  assert.equal(sealed.manifest.entries.find(row => row.kind === 'source').data, 'const fixtureOnly = "not executed"; 🧪');
  assert.equal(sealed.manifest.entries.some(row => row.id === 'late:mutation'), false);
  assert.equal(Object.isFrozen(sealed.manifest.entries), true);
});

test('keeps incomplete and abstained packages explicit without upgrading them', async () => {
  const incomplete = completeDraft();
  incomplete.completeness.dependencyInventory = 'unknown';
  incomplete.replayCompatibility = { state: 'requires-dependencies' };
  const incompleteResult = await sealResearchPackage(incomplete, sha256);
  assert.equal(incompleteResult.manifest.completeness.state, 'incomplete');
  assert.equal(incompleteResult.manifest.replayCompatibility.state, 'requires-dependencies');
  assert.ok(incompleteResult.manifest.replayCompatibility.blockers.includes('DEPENDENCY_INVENTORY_INCOMPLETE'));

  const abstained = completeDraft();
  abstained.completeness.requestedState = 'abstained';
  abstained.completeness.reasons = ['DOMAIN_NOT_ASSESSED'];
  abstained.replayCompatibility = { state: 'not-assessed' };
  const abstainedResult = await sealResearchPackage(abstained, sha256);
  assert.equal(abstainedResult.manifest.completeness.state, 'abstained');
  assert.equal(abstainedResult.manifest.replayCompatibility.state, 'not-assessed');
});

test('missing models and unresolved rights cannot claim declared replay compatibility', async () => {
  const missingModel = completeDraft();
  missingModel.entries = missingModel.entries.filter(row => row.id !== 'model:fixture');
  missingModel.dependencies[0] = { kind: 'model', id: 'model:fixture', version: 'fixture-1', availability: 'reference-only', sha256: 'a'.repeat(64), bytes: 10 };
  await rejectsCode(sealResearchPackage(missingModel, sha256), 'VALIDATION_FAILED');

  const unresolvedRights = completeDraft();
  unresolvedRights.dependencies[1] = { kind: 'license', id: 'license:fixture', version: 'fixture-1', availability: 'included', entryId: 'license:fixture', rightsStatus: 'unresolved' };
  await rejectsCode(sealResearchPackage(unresolvedRights, sha256), 'VALIDATION_FAILED');
});

test('preserves caller-declared nonredistributable dependency identities without embedding or rights admission', async () => {
  const draft = completeDraft();
  draft.entries = draft.entries.filter(row => row.kind !== 'dependency');
  draft.dependencies = [
    { kind: 'data', id: 'data:restricted', version: '1', availability: 'unavailable', unavailableReason: 'not-redistributable' },
    { kind: 'model', id: 'model:restricted', version: '1', availability: 'unavailable', unavailableReason: 'not-redistributable' },
    { kind: 'license', id: 'license:restricted', version: '1', availability: 'unavailable',
      unavailableReason: 'not-redistributable', rightsStatus: 'unresolved' }
  ];
  draft.completeness.requestedState = 'incomplete';
  draft.replayCompatibility = { state: 'requires-dependencies' };
  const sealed = await sealResearchPackage(draft, sha256);
  const checked = await validateResearchPackageJSON(sealed.text, sha256);
  assert.equal(checked.manifest.formatCapability, 'unavailable-reason:not-redistributable@1');
  assert.deepEqual(checked.manifest.dependencies.map(({ kind, id, availability, unavailableReason, sha256, bytes }) =>
    ({ kind, id, availability, unavailableReason, sha256, bytes })), draft.dependencies.map(({ kind, id }) =>
    ({ kind, id, availability: 'unavailable', unavailableReason: 'not-redistributable', sha256: null, bytes: null })));
  assert.equal(checked.manifest.dependencies[2].rightsStatus, 'unresolved');
  assert.equal(checked.manifest.replayCompatibility.state, 'requires-dependencies');
  assert.ok(checked.manifest.replayCompatibility.blockers.includes('LICENSE_NOT_INCLUDED'));
  draft.dependencies[0].unavailableReason = 'unrecognized-rights-claim';
  await rejectsCode(sealResearchPackage(draft, sha256), 'VALIDATION_FAILED');
});

test('rejects path traversal and duplicate package paths', async () => {
  const traversal = completeDraft(); traversal.entries[0].path = '../source.json';
  await rejectsCode(sealResearchPackage(traversal, sha256), 'VALIDATION_FAILED');
  const duplicate = completeDraft(); duplicate.entries[1].path = duplicate.entries[0].path;
  await rejectsCode(sealResearchPackage(duplicate, sha256), 'VALIDATION_FAILED');
});

test('rejects payload hash mismatch and raw duplicate-key or underflow JSON', async () => {
  const sealed = await sealResearchPackage(completeDraft(), sha256);
  const tampered = JSON.parse(sealed.text); tampered.entries[0].sha256 = '0'.repeat(64);
  await rejectsCode(validateResearchPackageJSON(JSON.stringify(tampered), sha256), 'INTEGRITY_MISMATCH');
  await rejectsCode(validateResearchPackageJSON('{"schema":1,"schema":1}', sha256), 'VALIDATION_FAILED');
  await rejectsCode(validateResearchPackageJSON('{"schema":1,"n":1e-999}', sha256), 'VALIDATION_FAILED');
});

test('rejects non-string enum values even when serialized manifest integrity is recomputed', async () => {
  const cases = [
    draft => { draft.completeness.requestedState = ['complete']; },
    draft => { draft.completeness.dependencyInventory = { value: 'complete' }; },
    draft => { draft.entries[0].kind = ['source']; },
    draft => { draft.entries[0].availability = ['included']; },
    draft => { draft.entries.find(row => row.kind === 'dependency').dependencyKind = ['model']; },
    draft => {
      const source = draft.entries[0]; source.availability = 'unavailable'; delete source.data; source.unavailableReason = ['not-retained'];
      draft.completeness.requestedState = 'incomplete'; draft.replayCompatibility = { state: 'not-assessed' };
    },
    draft => { draft.dependencies[1].rightsStatus = ['evidence-recorded']; },
    draft => { draft.replayCompatibility.state = ['declared-compatible']; }
  ];
  for (const corrupt of cases) await rejectsCode(sealResearchPackage((() => { const draft = completeDraft(); corrupt(draft); return draft; })(), sha256), 'VALIDATION_FAILED');

  const parsed = JSON.parse((await sealResearchPackage(completeDraft(), sha256)).text);
  parsed.completeness.requestedState = ['complete'];
  const body = { ...parsed }; delete body.integrity;
  const bodyText = canonical(body);
  parsed.integrity = { sha256: await sha256(bodyText), bytes: new TextEncoder().encode(bodyText).length };
  await rejectsCode(validateResearchPackageJSON(canonical(parsed), sha256), 'VALIDATION_FAILED');
});

test('reference-only descriptors require an exact dependency closure', async () => {
  const draft = completeDraft();
  draft.entries[0] = { id: 'source:1', kind: 'source', path: 'source/source.json', required: true, availability: 'reference-only',
    reference: { dependencyKind: 'data', id: 'source-ref', version: '1', sha256: 'b'.repeat(64), bytes: 24 } };
  draft.dependencies.push({ kind: 'data', id: 'source-ref', version: '1', availability: 'reference-only', sha256: 'b'.repeat(64), bytes: 24 });
  draft.replayCompatibility = { state: 'requires-dependencies' };
  const sealed = await sealResearchPackage(draft, sha256);
  assert.equal(sealed.manifest.completeness.state, 'incomplete');
  assert.equal(sealed.manifest.entries.filter(row => row.availability === 'reference-only').length, 1);

  draft.dependencies.pop();
  await rejectsCode(sealResearchPackage(draft, sha256), 'REFERENCE_UNRESOLVED');
});

test('keeps multiple pinned versions of one logical model as distinct included entries', async () => {
  const draft = completeDraft();
  draft.entries.push(entry('model:fixture-v2', 'dependency', 'dependencies/models/fixture-v2.json', { descriptor: 'synthetic-v2' }, { dependencyKind: 'model' }));
  draft.dependencies.push({ kind: 'model', id: 'model:fixture', version: 'fixture-2', availability: 'included', entryId: 'model:fixture-v2' });
  const sealed = await sealResearchPackage(draft, sha256);
  assert.deepEqual(sealed.manifest.dependencies.filter(row => row.kind === 'model').map(row => row.version), ['fixture-1', 'fixture-2']);
  assert.notEqual(sealed.manifest.dependencies[0].entryId, sealed.manifest.dependencies[1].entryId);
});
