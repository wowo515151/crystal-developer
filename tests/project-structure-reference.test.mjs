import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import { createOptimadeClient, optimadeProviders } from '../dataviewer/clients/optimade.mjs';
import { describeExternalDimensionTypes, prepareExternalPeriodicDisplay } from '../apps/web/src/external-crystal-display.ts';
import { createExternalStructureReference, externalStructureCaptureIsCurrent, inspectExternalStructureRecord, resolveExternalStructureReferences, sameExternalStructureRepresentation, verifyExternalStructureReference } from '../packages/data/src/external-periodic-structure.ts';
import { beginStructureOperation, clearStructureSelection, currentStructureSelection, structureOperationIsCurrent } from '../apps/web/src/project-structure-source-state.ts';
import { MemoryProjectBackend, ProjectStore } from '../packages/projects/src/store.ts';
import { WorkbenchProjectSession } from '../apps/headless/src/project-session.ts';

const here = new URL('.', import.meta.url);
const hashText = async value => createHash('sha256').update(value, 'utf8').digest('hex');
const json = value => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
const entryId = '-0PErIpuBxg6lWmUYMB9KfppzNF5', uploadId = 'JhbxQD1lRlKWk6RvU779Lg';
const optimade = { chemical_formula_descriptive: 'ZnO', chemical_formula_reduced: 'OZn', nsites: 2,
  lattice_vectors: [[2.8, 0, 0], [0, 2.8, 0], [0, 0, 3.0]], dimension_types: [1, 0, 1],
  species_at_sites: ['oxygen', 'zinc'], species: [
    { name: 'oxygen', chemical_symbols: ['O'], concentration: [1] }, { name: 'zinc', chemical_symbols: ['Zn'], concentration: [1] },
  ], cartesian_site_positions: [[0, 0, 0], [1.4, 1.4, 1.5]] };
async function retrieveThroughExistingClient(optimadeOverride = {}) {
  const requests = [], client = createOptimadeClient(optimadeProviders['optimade-nomad']);
  const optimadeRecord = { ...optimade, ...optimadeOverride };
  if (Object.hasOwn(optimadeOverride, 'removeDimensionTypes')) delete optimadeRecord.dimension_types;
  const fetchImpl = async (url, init = {}) => {
    const parsed = new URL(String(url)); requests.push({ parsed, init });
    if (parsed.pathname.endsWith('/optimade/v1/structures')) return new Response('temporary source response', { status: 503 });
    if (parsed.pathname.endsWith('/api/v1/entries/query')) return json({ data: [{ entry_id: entryId, upload_id: uploadId,
      mainfile: 'public/example/mainfile.out', results: { material: { chemical_formula_hill: 'ZnO', chemical_formula_reduced: 'OZn', elements: ['O', 'Zn'] } } }] });
    if (parsed.pathname.endsWith('/api/v1/graph/query')) return json({ entries: { [entryId]: { archive: { metadata: {
      entry_id: entryId, upload_id: uploadId, license: 'CC BY 4.0', optimade: optimadeRecord,
    } } } } });
    throw new Error(`unexpected mock request ${parsed.href}`);
  };
  const results = await client.search('ZnO', { fetchImpl });
  assert.equal(results.length, 1); assert.equal(results[0].id, entryId);
  const loaded = await client.load(entryId, { fetchImpl });
  return { loaded, requests };
}

test('existing NOMAD client and parser produce a bounded source-normalized display input without a canonical Structure', async () => {
  const { loaded, requests } = await retrieveThroughExistingClient();
  const inspected = inspectExternalStructureRecord(loaded);
  assert.equal(inspected.id, entryId); assert.equal(inspected.licenseEligible, true);
  assert.equal(loaded.metadata.sourceFormat, 'NOMAD Graph metadata.optimade');
  assert.deepEqual(loaded.metadata.dimensionTypes, [1, 0, 1]);
  assert.equal(loaded.metadata.geometryType, 'source cell vectors supplied');
  assert.match(loaded.data, /O 0\.000000 0\.000000 0\.000000/u);
  assert.match(loaded.sourceUrl, /https:\/\/nomad-lab\.eu\//u);
  assert.equal(requests.length, 3, 'one bounded OPTIMADE, Entries and identity-bound Graph request');
  const display = prepareExternalPeriodicDisplay(loaded);
  assert.equal(display.originalId, entryId); assert.equal(display.points.length, 2);
  assert.deepEqual(display.repeat, [1, 1, 1]);
  assert.equal(Object.hasOwn(display, 'phaseId'), false);
});

test('generic provider warning allows transient inspection but prevents body retention', async () => {
  const { loaded } = await retrieveThroughExistingClient();
  const transient = { ...loaded, license: 'OPTIMADE standardizes API access, not provider data rights. Check the provider record and source terms before reuse.', metadata: { ...loaded.metadata, sourceLicense: null } };
  assert.equal(inspectExternalStructureRecord(transient).licenseEligible, false);
  await assert.rejects(createExternalStructureReference({ projectId: 'project:reference-test', expectedRevision: 1,
    capturedAt: '2026-12-13T23:30:00.000Z', clientRecord: transient, hashText }), error => error.code === 'RIGHTS_UNVERIFIED');
  const nonPublicClaim = { ...loaded, license: 'CC BY 4.0', metadata: { ...loaded.metadata, nativeFallback: false } };
  assert.equal(inspectExternalStructureRecord(nonPublicClaim).licenseEligible, false, 'a license string alone does not establish the public-entry identity path');
  const mismatchedLabel = { ...loaded, license: 'Review entry metadata' };
  assert.equal(inspectExternalStructureRecord(mismatchedLabel).licenseEligible, false);
  await assert.rejects(createExternalStructureReference({ projectId: 'project:reference-test', expectedRevision: 1,
    capturedAt: '2026-12-13T23:30:00.000Z', clientRecord: mismatchedLabel, hashText }), error => error.code === 'RIGHTS_UNVERIFIED');
  const mismatchedSourceLabel = { ...loaded, metadata: { ...loaded.metadata, sourceLicense: ' CC BY 4.0 ' } };
  assert.equal(inspectExternalStructureRecord(mismatchedSourceLabel).licenseEligible, false);
  await assert.rejects(createExternalStructureReference({ projectId: 'project:reference-test', expectedRevision: 1,
    capturedAt: '2026-12-13T23:30:00.000Z', clientRecord: mismatchedSourceLabel, hashText }), error => error.code === 'RIGHTS_UNVERIFIED');
  const mismatchedSourceFormat = { ...loaded, metadata: { ...loaded.metadata, sourceFormat: 'OPTIMADE JSON' } };
  assert.equal(inspectExternalStructureRecord(mismatchedSourceFormat).licenseEligible, false);
  await assert.rejects(createExternalStructureReference({ projectId: 'project:reference-test', expectedRevision: 1,
    capturedAt: '2026-12-13T23:30:00.000Z', clientRecord: mismatchedSourceFormat, hashText }), error => error.code === 'RIGHTS_UNVERIFIED');
});

test('reference readback rejects changes during either digest and returns detached verified bytes', async () => {
  const { loaded } = await retrieveThroughExistingClient();
  const projectId = 'project:readback-race';
  const original = await createExternalStructureReference({ projectId, expectedRevision: 1,
    capturedAt: '2026-12-13T23:30:00.000Z', clientRecord: loaded, hashText });
  for (const phase of [1, 2]) {
    const candidate = structuredClone(original);
    let call = 0;
    const changed = await resolveExternalStructureReferences([candidate], projectId, async text => {
      if (++call === phase) {
        candidate.representation.data = 'unverified coordinates';
        candidate.rights.attribution = 'unverified attribution';
      }
      return hashText(text);
    });
    assert.equal(changed.references.length, 0);
    assert.equal(changed.issues.length, 1);
  }
  for (const phase of [1, 2]) {
    const candidate = structuredClone(original);
    let call = 0;
    assert.equal(await verifyExternalStructureReference(candidate, projectId, async text => {
      if (++call === phase) {
        candidate.representation.data = 'unverified coordinates';
        candidate.rights.attribution = 'unverified attribution';
      }
      return hashText(text);
    }), false);
  }
  const candidate = structuredClone(original);
  const clean = await resolveExternalStructureReferences([candidate], projectId, hashText);
  candidate.representation.metadata.latticeVectors[0][0] = 99;
  assert.deepEqual(clean.references, [original]);
});

test('OPTIMADE dimension_types preserves standard integer flags and keeps absent or nonstandard values unknown', async () => {
  assert.match(describeExternalDimensionTypes({ dimensionTypes: [1, 0, 1] }), /OPTIMADE dimension_types \[1,0,1\]/u);
  for (const flags of [[1, 0, 1], [0, 0, 0]]) {
    const { loaded } = await retrieveThroughExistingClient({ dimension_types: flags });
    assert.deepEqual(loaded.metadata.dimensionTypes, flags);
    const reference = await createExternalStructureReference({ projectId: 'project:dimension-flags', expectedRevision: 1,
      capturedAt: '2026-12-13T23:30:00.000Z', clientRecord: loaded, hashText });
    assert.deepEqual(reference.representation.dimensionTypes, flags);
    assert.equal(await verifyExternalStructureReference(reference, 'project:dimension-flags', hashText), true);
  }
  const absent = await retrieveThroughExistingClient({ removeDimensionTypes: true });
  assert.equal(absent.loaded.metadata.dimensionTypes, null);
  assert.equal(absent.loaded.metadata.dimensionTypesSourcePresence, 'not-supplied');
  assert.equal(Object.hasOwn(absent.loaded.metadata, 'dimensionTypesRaw'), false);
  assert.match(describeExternalDimensionTypes(absent.loaded.metadata), /was not supplied/u);
  const missingMetadataField = { ...absent.loaded, metadata: { ...absent.loaded.metadata } };
  delete missingMetadataField.metadata.dimensionTypes;
  const absentReference = await createExternalStructureReference({ projectId: 'project:dimension-unknown', expectedRevision: 1,
    capturedAt: '2026-12-13T23:30:00.000Z', clientRecord: missingMetadataField, hashText });
  assert.equal(absentReference.representation.dimensionTypes, null);
  assert.equal(await verifyExternalStructureReference(absentReference, 'project:dimension-unknown', hashText), true);
  assert.match(describeExternalDimensionTypes(absentReference.representation.metadata), /was not supplied/u);
  const nullValue = await retrieveThroughExistingClient({ dimension_types: null });
  assert.equal(nullValue.loaded.metadata.dimensionTypes, null);
  assert.equal(Object.hasOwn(nullValue.loaded.metadata, 'dimensionTypesRaw'), true);
  assert.equal(nullValue.loaded.metadata.dimensionTypesRaw, null);
  assert.match(describeExternalDimensionTypes(nullValue.loaded.metadata), /source supplied raw JSON dimension_types value: null/u);
  const nullReference = await createExternalStructureReference({ projectId: 'project:dimension-null', expectedRevision: 1,
    capturedAt: '2026-12-13T23:30:00.000Z', clientRecord: nullValue.loaded, hashText });
  assert.equal(Object.hasOwn(nullReference.representation.metadata, 'dimensionTypesRaw'), true);
  assert.equal(nullReference.representation.metadata.dimensionTypesRaw, null);
  assert.equal(await verifyExternalStructureReference(nullReference, 'project:dimension-null', hashText), true);
  const invalid = await retrieveThroughExistingClient({ dimension_types: [true, false, true] });
  assert.equal(invalid.loaded.metadata.dimensionTypes, null);
  assert.deepEqual(invalid.loaded.metadata.dimensionTypesRaw, [true, false, true]);
  const invalidReference = await createExternalStructureReference({ projectId: 'project:dimension-invalid', expectedRevision: 1,
    capturedAt: '2026-12-13T23:30:00.000Z', clientRecord: invalid.loaded, hashText });
  assert.equal(invalidReference.representation.dimensionTypes, null);
  assert.deepEqual(invalidReference.representation.metadata.dimensionTypesRaw, [true, false, true]);
  assert.equal(await verifyExternalStructureReference(invalidReference, 'project:dimension-invalid', hashText), true);
  assert.match(describeExternalDimensionTypes(invalidReference.representation.metadata), /source supplied raw JSON/u);
  const oversized = await retrieveThroughExistingClient({ dimension_types: 'x'.repeat(16 * 1024 + 1) });
  assert.equal(oversized.loaded.metadata.dimensionTypes, null);
  assert.equal(Object.hasOwn(oversized.loaded.metadata, 'dimensionTypesRaw'), false);
  assert.equal(oversized.loaded.metadata.dimensionTypesRawCaptureStatus.kind, 'crystaldeveloper.dimension-types-raw-omission');
  const oversizedDescription = describeExternalDimensionTypes(oversized.loaded.metadata);
  assert.match(oversizedDescription, /application capture note/u);
  assert.match(oversizedDescription, /exceeded the 16384-byte raw metadata limit/u);
  assert.doesNotMatch(oversizedDescription, /source supplied raw JSON/u);
});

test('scoped selection transitions do not restore prior geometry after failure or project switch', () => {
  const oldContext = { projectId: 'project:old', revision: 4 }, nextContext = { projectId: 'project:new', revision: 1 };
  const preview = { kind: 'preview', context: oldContext, requestId: 7, value: { id: 'capture:old' } };
  assert.deepEqual(currentStructureSelection(preview, oldContext, 7, []), preview.value);
  const resultChoice = beginStructureOperation(7);
  assert.equal(resultChoice.requestId, 8);
  assert.equal(resultChoice.selection.kind, 'none');
  assert.equal(currentStructureSelection(resultChoice.selection, oldContext, resultChoice.requestId, []), undefined, 'changing the result choice invalidates the loaded preview before selecting the next result');
  assert.equal(currentStructureSelection(preview, nextContext, 7, []), undefined, 'context mismatch is hidden synchronously before effect cleanup');
  assert.equal(currentStructureSelection(preview, oldContext, 8, []), undefined, 'a newer operation invalidates the old request');
  const failedLoadState = clearStructureSelection();
  assert.equal(currentStructureSelection(failedLoadState, oldContext, 8, [{ id: 'saved:old' }]), undefined, 'failed/cancelled load does not restore the previous preview or saved[0]');
  const saved = [{ id: 'saved:first' }, { id: 'saved:chosen' }];
  assert.deepEqual(currentStructureSelection({ kind: 'saved', context: oldContext, requestId: 9, id: 'saved:chosen' }, oldContext, 9, saved), saved[1], 'only an explicit saved choice is visible');
  assert.equal(structureOperationIsCurrent(7, 7, oldContext, oldContext), true);
  assert.equal(structureOperationIsCurrent(7, 8, oldContext, oldContext), false);
  assert.equal(structureOperationIsCurrent(7, 7, oldContext, nextContext), false);
});

test('stale captures cannot confirm an existing record; fresh unchanged geometry is idempotent despite new timestamps', async () => {
  const { loaded } = await retrieveThroughExistingClient();
  const first = await createExternalStructureReference({ projectId: 'project:idempotent', expectedRevision: 2,
    capturedAt: '2026-12-13T23:30:00.000Z', clientRecord: loaded, hashText });
  const secondLoaded = { ...loaded, metadata: { ...loaded.metadata, retrievedAt: '2026-12-13T23:31:00.000Z' } };
  const second = await createExternalStructureReference({ projectId: 'project:idempotent', expectedRevision: 3,
    capturedAt: '2026-12-13T23:31:05.000Z', clientRecord: secondLoaded, hashText });
  assert.equal(sameExternalStructureRepresentation(first, second), true);
  assert.equal(externalStructureCaptureIsCurrent({ projectId: 'project:idempotent', revision: 3 }, 'project:idempotent', 2,
    { id: 'project:idempotent', revision: 2 }), false, 'the stale capture check occurs before an idempotent lookup');
  assert.equal(externalStructureCaptureIsCurrent({ projectId: 'project:idempotent', revision: 2 }, 'project:idempotent', 2,
    { id: 'project:idempotent', revision: 2 }), true);
  const changed = await createExternalStructureReference({ projectId: 'project:idempotent', expectedRevision: 3,
    capturedAt: '2026-12-13T23:32:00.000Z', clientRecord: { ...loaded, data: loaded.data.replace('1.400000', '1.500000') }, hashText });
  assert.equal(sameExternalStructureRepresentation(first, changed), false, 'changed normalized geometry is not idempotent');
});

test('record hash binds exact normalized text, attribution, dimension declaration and project; tampering abstains', async () => {
  const { loaded } = await retrieveThroughExistingClient();
  const reference = await createExternalStructureReference({ projectId: 'project:reference-test', expectedRevision: 1,
    capturedAt: '2026-12-13T23:30:00.000Z', clientRecord: loaded, hashText });
  assert.equal(reference.upstreamRawBodySHA256, null);
  assert.equal(reference.representation.kind, 'normalized-optimaDE-xyz');
  assert.equal(reference.representation.utf8Bytes, Buffer.byteLength(loaded.data));
  assert.deepEqual(reference.representation.dimensionTypes, [1, 0, 1]);
  assert.equal(await verifyExternalStructureReference(reference, 'project:reference-test', hashText), true);
  assert.equal(await verifyExternalStructureReference(reference, 'project:other', hashText), false);
  const changed = JSON.parse(JSON.stringify(reference)); changed.representation.data = changed.representation.data.replace('0.000000', '0.125000');
  assert.equal(await verifyExternalStructureReference(changed, 'project:reference-test', hashText), false);
  const readback = await resolveExternalStructureReferences([reference], 'project:reference-test', hashText);
  assert.equal(readback.references.length, 1); assert.equal(readback.issues.length, 0);
  const tamperedReadback = await resolveExternalStructureReferences([changed], 'project:reference-test', hashText);
  assert.equal(tamperedReadback.references.length, 0); assert.equal(tamperedReadback.issues.length, 1);
  const duplicate = await resolveExternalStructureReferences([reference, reference], 'project:reference-test', hashText);
  assert.equal(duplicate.references.length, 0); assert.equal(duplicate.issues.length, 2);
  assert.throws(() => inspectExternalStructureRecord({ ...loaded, source: 'optimade-mp' }), /NOMAD normalized structure record/u);
  assert.throws(() => inspectExternalStructureRecord({ ...loaded, sourceUrl: 'https://evil.example/' }), /NOMAD normalized structure record/u);
});

test('actual project session append uses revision CAS and reopened authored reference resolves only in its owning project', async () => {
  const { loaded } = await retrieveThroughExistingClient();
  const reference = await createExternalStructureReference({ projectId: 'project:reference-cas', expectedRevision: 1,
    capturedAt: '2026-12-13T23:30:00.000Z', clientRecord: loaded, hashText });
  const contracts = {
    validateSourceSnapshot: value => Boolean(value && typeof value.source === 'string' && typeof value.hash === 'string'),
    validateInputSnapshot: value => Boolean(value && value.inputs && typeof value.hash === 'string'),
  };
  const store = new ProjectStore(new MemoryProjectBackend(), { hash: hashText, timestamp: () => '2026-12-13T23:00:00.000Z', contracts });
  const source = 'export default async function main() {}', input = { revision: 1, inputs: {} };
  const initial = { source: { documentId: 'document:test', revision: 1, source, hash: await hashText(source) },
    input: { ...input, hash: await hashText(JSON.stringify(input.inputs)) }, packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const session = await WorkbenchProjectSession.open(store, 'project:reference-cas', 'Private reference test', initial);
  const appended = await session.appendAuthoredRecords(1, [reference]);
  assert.equal(appended.state.project.revision, 2);
  await assert.rejects(session.appendAuthoredRecords(1, [{ id: 'stale', kind: 'test' }]), error => error.code === 'REVISION_CONFLICT');
  const reopened = await WorkbenchProjectSession.open(store, 'project:reference-cas', 'Private reference test', initial);
  const valid = await resolveExternalStructureReferences(reopened.document.authoredRecords, reopened.state.project.id, hashText);
  assert.equal(valid.references.length, 1); assert.equal(valid.issues.length, 0);
  const copied = await resolveExternalStructureReferences(reopened.document.authoredRecords, 'project:clone', hashText);
  assert.equal(copied.references.length, 0); assert.equal(copied.issues.length, 1);
});

test('maintained wiring keeps arbitrary DTOs out of R1 saves and preserves the canonical renderer gate', async () => {
  const r1 = await readFile(new URL('../apps/headless/src/r1-workbench.ts', here), 'utf8');
  const nomad = await readFile(new URL('../apps/headless/src/nomad-structure-session.ts', here), 'utf8');
  const nomadSave = await readFile(new URL('../apps/headless/src/nomad-structure-reference-save.ts', here), 'utf8');
  const session = await readFile(new URL('../apps/headless/src/workbench-session.ts', here), 'utf8');
  const main = await readFile(new URL('../apps/web/src/main.tsx', here), 'utf8');
  const panel = await readFile(new URL('../apps/web/src/project-structure-source.tsx', here), 'utf8');
  const canonicalView = await readFile(new URL('../apps/web/src/crystal-view.tsx', here), 'utf8');
  const scene = await readFile(new URL('../apps/web/src/crystal-scene.tsx', here), 'utf8');
  const externalDisplay = await readFile(new URL('../apps/web/src/external-crystal-display.ts', here), 'utf8');
  const externalView = await readFile(new URL('../apps/web/src/external-periodic-structure-view.tsx', here), 'utf8');
  assert.match(r1, /import \{ NomadStructureSession \} from '\.\/nomad-structure-session\.ts'/u);
  assert.match(r1, /#nomad = new NomadStructureSession\(/u);
  assert.match(r1, /this\.#nomad\.search\(query, projectId, revision, signal\)/u);
  assert.match(r1, /this\.#nomad\.load\(searchId, recordId, projectId, revision, signal\)/u);
  assert.match(r1, /this\.#nomad\.save\(captureId, projectId, revision\)/u);
  assert.match(nomad, /createOptimadeClient\(optimadeProviders\['optimade-nomad'\]\)/u);
  assert.match(nomad, /this\.#client\.searchPublicNomadEntry\(publicEntry, \{ signal \}\)/u);
  assert.match(nomad, /this\.#searchGeneration/u);
  assert.match(nomad, /this\.#captures\.get\(id\)/u);
  assert.match(r1, /append: \(revision, records\) => this\.project\.appendAuthoredRecords\(revision, records\)/u);
  assert.match(session, /searchExternalPeriodicStructures\(query, projectId, expectedRevision, signal\)/u);
  assert.match(main, /<ProjectStructureSource session=\{session\} project=\{snapshot\.project\} busy=\{snapshot\.busy\}\/>/u);
  assert.match(panel, /session\.saveExternalPeriodicStructureReference\(captureId, captured\.projectId, captured\.revision\)/u);
  assert.match(panel, /currentStructureSelection\(selection, context, request\.current, saved\)/u);
  assert.match(panel, /setSelection\(clearStructureSelection<JsonRecord>\(\)\)/u);
  assert.match(panel, /onChange=\{event => selectResult\(event\.currentTarget\.value\)\}/u);
  const resultHandlerStart = panel.indexOf('const selectResult =');
  const resultHandlerEnd = panel.indexOf('};', resultHandlerStart);
  assert.match(panel.slice(resultHandlerStart, resultHandlerEnd), /beginOperation\(\)[\s\S]*setSelectedId\(id\)/u);
  assert.doesNotMatch(panel, /saved\[0\]|savedReference/u);
  assert.match(panel, /structureOperationIsCurrent\(requestId, request\.current, captured, contextRef\.current\)/u);
  const saveStart = nomadSave.indexOf('export async function saveNomadStructureReference');
  const saveMethod = nomadSave.slice(saveStart);
  assert.ok(saveMethod.indexOf('currentCapture();') >= 0 && saveMethod.indexOf('currentCapture();') < saveMethod.indexOf('exactExternalStructureReference('), 'capture freshness must precede the same-record success branch');
  const buildAt = saveMethod.indexOf('const proposed = await createExternalStructureReference');
  assert.ok(buildAt >= 0 && saveMethod.indexOf('currentCapture();', buildAt) > buildAt, 'capture context is rechecked after hashing/building');
  assert.match(saveMethod, /sameExternalStructureRepresentation\(same, proposed\)/u);
  assert.match(saveMethod, /const readback = await resolveExternalStructureReferences[\s\S]*?currentCapture\(\);/u);
  assert.match(saveMethod, /const appended = await port\.appendAuthoredRecords[\s\S]*?await port\.refreshReadback\(\);[\s\S]*?const afterReadback = port\.getState\(\)\.project/u);
  assert.match(session, /saveExternalPeriodicStructureReference\(captureId: string, projectId: string, expectedRevision: number\)/u);
  assert.match(canonicalView, /prepareCrystalDisplay\(structure, repeat/u);
  assert.match(externalDisplay, /parseXYZ\(text, \{ latticeVectors: lattice \}\)/u);
  assert.match(externalView, /describeExternalDimensionTypes\(metadata\)/u);
  assert.doesNotMatch(externalDisplay, /phaseId|validateStructure/u);
  assert.match(scene, /import\('3dmol'\)/u);
});
