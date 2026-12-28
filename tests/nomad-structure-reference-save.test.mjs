import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createOptimadeClient, optimadeProviders } from '../dataviewer/clients/optimade.mjs';
import { cloneFrozenExternalStructureRecord, createExternalStructureReference, inspectExternalStructureRecord, resolveExternalStructureReferences, verifyExternalStructureReference } from '../packages/data/src/external-periodic-structure.ts';
import { saveNomadStructureReference } from '../apps/headless/src/nomad-structure-reference-save.ts';
import { WorkbenchProjectSession } from '../apps/headless/src/project-session.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../packages/projects/src/store.ts';

// Synthetic provider responses exercise the real selected-entry decoder and save port.
const entryId = '-0PErIpuBxg6lWmUYMB9KfppzNF5', uploadId = 'JhbxQD1lRlKWk6RvU779Lg';
const hashText = async text => createHash('sha256').update(text, 'utf8').digest('hex');
const json = value => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
async function fixture(position = [1.4, 1.4, 1.5], fractional = undefined) {
  const client = createOptimadeClient(optimadeProviders['optimade-nomad']);
  return client.loadSelectedNomadEntry(entryId, 'ZnO', { expectedUploadId: uploadId, fetchImpl: async url => {
    const path = new URL(url).pathname;
    if (path.endsWith('/api/v1/entries/query')) return json({ data: [{ entry_id: entryId, upload_id: uploadId,
      results: { material: { chemical_formula_hill: 'ZnO', chemical_formula_reduced: 'OZn' } } }] });
    if (path.endsWith('/api/v1/graph/query')) return json({ entries: { [entryId]: { archive: { metadata: {
      entry_id: entryId, upload_id: uploadId, license: 'CC BY 4.0', optimade: {
        chemical_formula_descriptive: 'ZnO', chemical_formula_reduced: 'OZn', nsites: 2,
        lattice_vectors: [[2.8, 0, 0], [0, 2.8, 0], [0, 0, 3]], dimension_types: [1, 0, 1],
        species_at_sites: ['oxygen', 'zinc'], species: [
          { name: 'oxygen', chemical_symbols: ['O'], concentration: [1] },
          { name: 'zinc', chemical_symbols: ['Zn'], concentration: [1] }],
        cartesian_site_positions: [[0, 0, 0], position], ...(fractional ? { fractional_site_positions: [[0, 0, 0], fractional] } : {}) } } } } } });
    throw new Error('Unexpected fixture request');
  } });
}

test('optional fractional source precision is retained as a bounded parsed-value binding across the shared reader', async () => {
  const first = await fixture([1.4, 1.4, 1.5], [0.5000001, 0.5, 0.5]);
  const second = await fixture([1.4, 1.4, 1.5], [0.5000002, 0.5, 0.5]);
  assert.equal(first.data, second.data, 'both source variants intentionally produce identical rounded XYZ');
  assert.notDeepEqual(first.metadata.sourceGeometryBinding.fractionalPositions, second.metadata.sourceGeometryBinding.fractionalPositions);
  assert.equal(first.metadata.sourceGeometryBinding.parsedNumberPrecision,
    'finite IEEE-754 numbers parsed from JSON; original decimal tokens and response bytes were not retained');
  assert.deepEqual(first.metadata.sourceGeometryBinding.periodicAxes, [true, false, true]);
  assert.deepEqual(first.metadata.sourceGeometryBinding.sourceOrigin, { status: 'not-supplied-by-OPTIMADE-attributes' });
  assert.equal(first.metadata.sourceGeometryBinding.dualRepresentationCheck.status, 'consistent-within-tolerance');
  assert.equal(first.metadata.sourceGeometryBinding.dualRepresentationCheck.purpose, 'intake-consistency-check-only');
  assert.deepEqual(first.metadata.sourceGeometryBinding.translationHandling,
    { status: 'no-periodic-wrapping-or-translation-equivalence-applied', sourceImagesPreserved: true });
  const translatedImage = await fixture([4.2, 1.4, 1.5], [1.5, 0.5, 0.5]);
  assert.equal(translatedImage.metadata.sourceGeometryBinding.fractionalPositions[1][0], 1.5);
  assert.equal(Number(translatedImage.data.split('\n')[3].split(' ')[1]), 4.2);
  const inspected = inspectExternalStructureRecord(first);
  assert.match(inspected.sourceGeometryBindingStatus, /parsed-source-values-captured/u);
  const legacy = structuredClone(first);
  delete legacy.metadata.sourceGeometryBinding;
  delete legacy.metadata.sourceGeometryBindingStatus;
  assert.match(inspectExternalStructureRecord(legacy).sourceGeometryBindingStatus, /legacy-or-unavailable-normalized-XYZ-only/u);
  const referenceA = await createExternalStructureReference({ projectId: 'project:precision-a', expectedRevision: 1,
    capturedAt: '2026-12-28T00:00:00.000Z', clientRecord: first, hashText });
  const referenceB = await createExternalStructureReference({ projectId: 'project:precision-b', expectedRevision: 1,
    capturedAt: '2026-12-28T00:00:00.000Z', clientRecord: second, hashText });
  assert.notEqual(referenceA.recordSHA256, referenceB.recordSHA256);
  assert.equal(await verifyExternalStructureReference(referenceA, 'project:precision-a', hashText), true);
  const tampered = structuredClone(referenceA);
  tampered.representation.metadata.sourceGeometryBinding.sourceLatticeVectors[0][0] = 2.7;
  assert.equal(await verifyExternalStructureReference(tampered, 'project:precision-a', hashText), false);
});

test('malformed and contradictory optional fractional claims fail closed', async () => {
  await assert.rejects(fixture([1.4, 1.4, 1.5], [0.6, 0.5, 0.5]), /contradict beyond the documented tolerance/u);
  const malformed = await fixture();
  malformed.metadata.sourceGeometryBinding.fractionalPositions = [[0, 0, 0]];
  assert.throws(() => inspectExternalStructureRecord(malformed), /binding is malformed or conflicts/u);
});
async function setup() {
  const source = '// inert test source', inputs = { productSpec: { form: 'fixture' } };
  const doc = { source: { documentId: 'document:nomad-test', revision: 1, source, hash: await hashText(source) },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
      schemaHash: ownedProjectSchemaPins.JsonRecord, inputs, hash: await hashText(JSON.stringify(inputs)) },
    packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash: hashText, timestamp: () => '2026-12-18T00:00:00.000Z' });
  const projectId = 'project:nomad-test';
  const session = await WorkbenchProjectSession.open(store, projectId, 'NOMAD test', doc);
  const captures = new Map();
  let nextCapture = 0;
  const capture = (loaded, revision = session.state.project.revision) => {
    const inspected = inspectExternalStructureRecord(loaded), id = 'capture:' + ++nextCapture;
    captures.set(id, { projectId, revision, recordId: inspected.id, capturedAt: '2026-12-18T00:00:00.000Z',
      record: cloneFrozenExternalStructureRecord(loaded), licenseEligible: inspected.licenseEligible });
    return id;
  };
  const port = (captureId, expectedRevision = session.state.project.revision) => ({
    captureId, projectId, expectedRevision, getCapture: id => captures.get(id),
    consumeCapture: id => { captures.delete(id); }, getState: () => session.state,
    getAuthoredRecords: () => session.document.authoredRecords,
    appendAuthoredRecords: (revision, records) => session.appendAuthoredRecords(revision, records),
    refreshReadback: async () => (await resolveExternalStructureReferences(session.document.authoredRecords, projectId, hashText)).references,
    hashText,
  });
  return { store, doc, projectId, session, captures, capture, port };
}

test('selected source is sealed, read back, and repeated without a second append', async () => {
  const s = await setup(), loaded = await fixture(), id = s.capture(loaded);
  const saved = await saveNomadStructureReference(s.port(id));
  assert.equal(saved.created, true);
  assert.equal(s.captures.has(id), false);
  assert.equal(saved.record.providerRecordId, entryId);
  assert.equal(saved.record.representation.metadata.nativeUploadId, uploadId);
  const duplicate = await saveNomadStructureReference(s.port(s.capture(loaded)));
  assert.equal(duplicate.created, false);
  assert.equal(duplicate.record.recordSHA256, saved.record.recordSHA256);
  const reopened = await WorkbenchProjectSession.open(s.store, s.projectId, 'Unused', s.doc);
  assert.equal(reopened.state.project.revision, 2);
  const readback = await resolveExternalStructureReferences(reopened.document.authoredRecords, s.projectId, hashText);
  assert.equal(readback.references.length, 1);
  const changed = await fixture([1.3, 1.4, 1.5]);
  await assert.rejects(saveNomadStructureReference(s.port(s.capture(changed))), /conflicts with the captured source representation/u);
  assert.equal(s.session.state.project.revision, 2);
});

test('unlicensed and stale captures cannot append, including a change during hashing', async () => {
  const s = await setup(), loaded = await fixture();
  const noRights = { ...loaded, license: 'Review entry metadata' };
  await assert.rejects(saveNomadStructureReference(s.port(s.capture(noRights))), /CC BY 4.0/u);
  const stale = s.capture(loaded);
  await assert.rejects(saveNomadStructureReference(s.port(stale, 2)), /stale/u);
  const id = s.capture(loaded), changing = s.port(id);
  changing.hashText = async text => { s.captures.delete(id); return hashText(text); };
  await assert.rejects(saveNomadStructureReference(changing), /stale/u);
  assert.equal(s.session.state.project.revision, 1);
  assert.equal(s.session.document.authoredRecords.length, 0);
});

test('post-append readback failure leaves committed bytes available for inspection', async () => {
  const s = await setup(), id = s.capture(await fixture()), port = s.port(id);
  port.refreshReadback = async () => [];
  await assert.rejects(saveNomadStructureReference(port), /readback validation/u);
  assert.equal(s.session.state.project.revision, 2);
  assert.equal(s.session.document.authoredRecords.length, 1);
  assert.equal(s.captures.has(id), true);
});
