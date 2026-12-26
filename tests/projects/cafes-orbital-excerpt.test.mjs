import test from 'node:test';
import assert from 'node:assert/strict';
import { listNativeCafesOrbitalLevels } from '../../apps/headless/src/native-cafes-catalogue.mjs';
import { sealResearchPackage } from '../../packages/projects/src/research-package.ts';
import { sha256Text } from '../../packages/chains/src/sha256.ts';
import { createCafesOrbitalExcerpt, encodeCafesOrbitalExcerptZip, inspectCafesOrbitalExcerpt,
  inspectCafesOrbitalExcerptZip } from '../../packages/projects/src/cafes-orbital-excerpt.ts';

const sampleId = 'qm9_000001:frame-000217';
const sourceRecordSHA256 = 'cb2edb79697a07ab0fbacf3184858c472cc3d3dd2d0b93682494477cec6b1ecf';
const hashError = code => error => error?.code === code;

function draftFrom(manifest) {
  return {
    packageId: manifest.packageId, createdAt: manifest.createdAt, producer: manifest.producer,
    completeness: { requestedState: manifest.completeness.requestedState, dependencyInventory: manifest.completeness.dependencyInventory, reasons: manifest.completeness.reasons.filter(reason => ![
      'DECLARED_INCOMPLETE', 'DEPENDENCY_INVENTORY_INCOMPLETE', 'DEPENDENCY_CONTENT_NOT_INCLUDED'
    ].includes(reason)) },
    replayCompatibility: { state: 'not-assessed' },
    entries: manifest.entries.map(entry => ({ id: entry.id, kind: entry.kind, path: entry.path, required: entry.required,
      availability: 'included', data: entry.data })),
    dependencies: manifest.dependencies.map(dep => ({ kind: dep.kind, id: dep.id, version: dep.version,
      availability: 'unavailable', unavailableReason: dep.unavailableReason,
      ...(dep.kind === 'license' ? { rightsStatus: dep.rightsStatus } : {}) }))
  };
}

test('selected RHF excerpt is bounded, source-bound, strict and ZIP round-trips inertly', async () => {
  const source = await listNativeCafesOrbitalLevels(sampleId);
  const request = { sampleId, sourceRecordSHA256, columns: [1, 2, 5] };
  const sealed = await createCafesOrbitalExcerpt(request);
  const inspected = await inspectCafesOrbitalExcerpt(sealed.text);
  assert.deepEqual(inspected.excerpt.rows, request.columns.map(index => source.rows[index - 1]));
  assert.equal(inspected.excerpt.notice.releaseAuthorization, 'not-assessed');
  assert.equal(inspected.manifest.completeness.state, 'incomplete');
  assert.equal(inspected.manifest.replayCompatibility.state, 'not-assessed');
  assert.deepEqual([...inspected.manifest.replayCompatibility.blockers].sort(), ['DATA_DEPENDENCY_NOT_INCLUDED', 'DEPENDENCY_INVENTORY_INCOMPLETE',
    'LICENSE_NOT_INCLUDED', 'PACKAGE_CONTENT_INCOMPLETE', 'RUNTIME_NOT_PINNED'].sort());
  const archive = await encodeCafesOrbitalExcerptZip(sealed.text);
  const decoded = await inspectCafesOrbitalExcerptZip(archive);
  assert.deepEqual(decoded.excerpt, inspected.excerpt);
  assert.equal(decoded.archiveBytes, archive.length);
});

test('identity mismatch, duplicate or unsorted columns, and bounds are rejected', async () => {
  await assert.rejects(() => createCafesOrbitalExcerpt({ sampleId, sourceRecordSHA256: '0'.repeat(64), columns: [1] }), hashError('SOURCE_IDENTITY_MISMATCH'));
  for (const columns of [[2, 2], [2, 1], [0], [35], Array.from({ length: 33 }, (_, i) => i + 1)]) {
    await assert.rejects(() => createCafesOrbitalExcerpt({ sampleId, sourceRecordSHA256, columns }), error =>
      error?.code === 'VALIDATION_FAILED' || error?.code === 'COLUMN_OUT_OF_RANGE');
  }
  await assert.rejects(() => createCafesOrbitalExcerpt({ sampleId, sourceRecordSHA256, columns: [1], privateHistory: ['x'] }), hashError('VALIDATION_FAILED'));
});

test('interrupted export and changed selection cannot return a sealed package', async () => {
  const request = { sampleId, sourceRecordSHA256, columns: [1, 2, 5] };
  let checks = 0;
  await assert.rejects(() => createCafesOrbitalExcerpt(request, undefined, {
    isSelectionCurrent: () => ++checks < 2
  }), hashError('STALE_SELECTION'));
  assert.equal(checks, 2, 'selection is checked again after retained source I/O');

  const controller = new AbortController(); checks = 0;
  await assert.rejects(() => createCafesOrbitalExcerpt(request, undefined, {
    signal: controller.signal,
    isSelectionCurrent: () => { if (++checks === 2) controller.abort(); return true; }
  }), hashError('CANCELLED'));
  assert.equal(checks, 2, 'cancellation is observed at the async source boundary');
});

test('ZIP export withholds bytes when the owning selection changes during async encoding', async () => {
  const sealed = await createCafesOrbitalExcerpt({ sampleId, sourceRecordSHA256, columns: [1, 2, 5] });
  let checks = 0;
  await assert.rejects(() => encodeCafesOrbitalExcerptZip(sealed.text, {
    isSelectionCurrent: () => ++checks < 2
  }), hashError('STALE_SELECTION'));
  assert.equal(checks, 2, 'selection is rechecked after archive construction');
});

test('specialized inspector rejects omitted and smuggled private fields after valid generic resealing', async () => {
  const base = await createCafesOrbitalExcerpt({ sampleId, sourceRecordSHA256, columns: [1, 4] });
  for (const mutate of [
    draft => { delete draft.entries.find(entry => entry.id === 'selected-orbitals').data.notice; },
    draft => { draft.entries.find(entry => entry.id === 'selected-orbitals').data.privateHistory = ['unrelated']; }
  ]) {
    const draft = draftFrom(structuredClone(base.manifest)); mutate(draft);
    const resealed = await sealResearchPackage(draft, sha256Text);
    await assert.rejects(() => inspectCafesOrbitalExcerpt(resealed.text), error =>
      ['EXCERPT_PROFILE_REJECTED', 'VALIDATION_FAILED'].includes(error?.code));
  }
});

test('historical package cannot be rebound to another retained source identity after resealing', async () => {
  const sealed = await createCafesOrbitalExcerpt({ sampleId, sourceRecordSHA256, columns: [1, 2, 5] });
  const draft = draftFrom(structuredClone(sealed.manifest));
  const staleDigest = '0'.repeat(64);
  draft.packageId = `cafes-orbital-excerpt-${staleDigest.slice(0, 16)}`;
  draft.entries.find(entry => entry.id === 'source-notice').data.sourceRecordSHA256 = staleDigest;
  draft.entries.find(entry => entry.id === 'selection').data.sourceRecordSHA256 = staleDigest;
  draft.entries.find(entry => entry.id === 'selected-orbitals').data.sourceRecordSHA256 = staleDigest;
  const resealed = await sealResearchPackage(draft, sha256Text);
  await assert.rejects(() => inspectCafesOrbitalExcerpt(resealed.text), hashError('SOURCE_IDENTITY_MISMATCH'));
});
