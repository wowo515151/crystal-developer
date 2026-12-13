import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import excerpt from '../packages/data/src/documentary-evidence/nist-jv25-transport-observation-v2.json' with { type: 'json' };
import { canonicalPackJson } from '../packages/data/src/pack.ts';
import { buildTransportSourceObservationReference, getTransportSourceObservationExcerpt,
  planTransportSourceObservationAppend, resolveTransportSourceObservationReferences,
  transportSourceObservationPayloadBytes, transportSourceObservationPayloadSHA256 } from '../packages/data/src/transport-source-observation.ts';
import { MemoryProjectBackend, ProjectStore } from '../packages/projects/src/store.ts';
import { WorkbenchProjectSession } from '../apps/headless/src/project-session.ts';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const hashText = async value => createHash('sha256').update(value, 'utf8').digest('hex');
const hashBytes = value => createHash('sha256').update(value).digest('hex');
const projectId = 'transport-observation-project';

test('bundled excerpt retains its exact approved bytes, hash, value and qualifiers', async () => {
  const artifactPath = resolve(root, 'packages/data/src/documentary-evidence/nist-jv25-transport-observation-v2.json');
  const raw = await readFile(artifactPath);
  assert.equal(raw.length, 2966);
  assert.equal(hashBytes(raw), 'ab6e9a0606e82f84ed64d749b2d76f70fe0c9ed3d4f841db29708fb591dba10c');
  assert.equal(hashBytes(raw), transportSourceObservationPayloadSHA256);
  assert.equal(raw.length, transportSourceObservationPayloadBytes);
  assert.equal(raw.toString('utf8'), canonicalPackJson(excerpt));
  assert.equal(excerpt.record.jarvisId, 'JVASP-25');
  assert.equal(excerpt.record.chemicalFormula, 'Bi2Te3');
  assert.equal(excerpt.value.sourceDecimal, '-164.16');
  assert.equal(excerpt.value.sourceColumn, 'zz');
  assert.equal(excerpt.conditions.temperatureK, 600);
  assert.equal(excerpt.conditions.carrierType, 'n-type');
  assert.equal(excerpt.conditions.dopingCmMinus3, '1e20');
  assert.equal(excerpt.webReaderMetadata.originHTTPFreshness, 'unverified');
  assert.ok(excerpt.unknowns.includes('mapping of source-table zz to a Miller direction, specimen axis, or tensor basis'));
  assert.ok(excerpt.unknowns.includes('physical specimen and product form'));
  assert.equal(excerpt.useBounds.notFor.includes('ZT, power factor, conductivity, or thermal-conductivity inference'), true);
});

test('template copies are recursively frozen and callers cannot mutate the fixed artifact', () => {
  const first = getTransportSourceObservationExcerpt();
  assert.ok(Object.isFrozen(first));
  assert.ok(Object.isFrozen(first.value));
  assert.throws(() => { first.value.sourceDecimal = '12'; }, TypeError);
  const second = getTransportSourceObservationExcerpt();
  assert.equal(second.value.sourceDecimal, '-164.16');
  assert.equal(second.value.sourceColumn, 'zz');
});

test('references are project-bound and reject tampered or scientific-property-shaped records', async () => {
  const reference = await buildTransportSourceObservationReference(projectId, hashText);
  assert.equal(reference.kind, 'transport-source-observation-reference');
  assert.equal(reference.scientificPropertyAdmitted, false);
  assert.equal(Object.hasOwn(reference, 'value'), false);
  assert.equal((await resolveTransportSourceObservationReferences([reference], projectId, hashText)).observations.length, 1);
  const copied = await resolveTransportSourceObservationReferences([reference], 'copied-project', hashText);
  assert.equal(copied.observations.length, 0);
  assert.match(copied.issues[0].reason, /another project/);

  for (const mutation of [
    value => { value.artifact.sha256 = '0'.repeat(64); },
    value => { value.value = '-164.16'; },
  ]) {
    const forged = structuredClone(reference);
    mutation(forged);
    delete forged.bindingSHA256;
    forged.bindingSHA256 = await hashText(canonicalPackJson(forged));
    const result = await resolveTransportSourceObservationReferences([forged], projectId, hashText);
    assert.equal(result.observations.length, 0);
    assert.match(result.issues[0].reason, /integrity validation/);
  }
});

test('authoredRecords persist and reopen through the existing ProjectStore session with idempotent planning', async () => {
  const services = { hash: hashText, timestamp: () => '2026-12-13T00:00:00.000Z', contracts: {
    validateSourceSnapshot: () => true, validateInputSnapshot: () => true,
  } };
  const backend = new MemoryProjectBackend();
  const store = new ProjectStore(backend, services);
  const sourceText = '';
  const inputValues = {};
  const input = { revision: 0, schemaId: 'empty-input', schemaVersion: '1', schemaHash: 'a'.repeat(64),
    inputs: inputValues, hash: await hashText(JSON.stringify(inputValues)) };
  const initial = { source: { documentId: 'doc:research', revision: 1, source: sourceText, hash: await hashText(sourceText) },
    input, packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const session = await WorkbenchProjectSession.open(store, projectId, 'Documentary observation fixture', initial);
  const first = await planTransportSourceObservationAppend(session.document.authoredRecords, projectId, hashText);
  assert.equal(first.created, true);
  const appended = await session.appendAuthoredRecords(session.state.project.revision, [first.record]);
  assert.equal(appended.state.project.revision, 2);

  const second = await planTransportSourceObservationAppend(session.document.authoredRecords, projectId, hashText);
  assert.equal(second.created, false);
  assert.deepEqual(second.record, first.record);
  await assert.rejects(session.appendAuthoredRecords(1, [second.record]), { code: 'REVISION_CONFLICT' });
  assert.equal(session.state.project.revision, 2);
  const noOp = await session.appendAuthoredRecords(session.state.project.revision, []);
  assert.equal(noOp.state.project.revision, 2);

  const reopened = await store.open(projectId);
  const savedBytes = canonicalPackJson(reopened.project.revisions.at(-1).document.authoredRecords[0]);
  const readback = await resolveTransportSourceObservationReferences(reopened.project.revisions.at(-1).document.authoredRecords, projectId, hashText);
  assert.equal(readback.observations.length, 1);
  assert.equal(canonicalPackJson(readback.observations[0].record), savedBytes);
  assert.equal(readback.observations[0].excerpt.value.sourceDecimal, '-164.16');

  const portable = await store.export(projectId);
  const cloneStore = new ProjectStore(new MemoryProjectBackend(), services);
  const copiedState = await cloneStore.import(portable, 'transport-observation-copy');
  const copiedRecords = copiedState.project.revisions.at(-1).document.authoredRecords;
  const copiedReadback = await resolveTransportSourceObservationReferences(copiedRecords, 'transport-observation-copy', hashText);
  assert.equal(copiedReadback.observations.length, 0);
  assert.match(copiedReadback.issues[0].reason, /another project/);
  assert.equal(canonicalPackJson(copiedRecords[0]), savedBytes);
});

test('R1 and UI use saved readback without external fetch or scientific-property admission', async () => {
  const [workbench, session, main, panel] = await Promise.all([
    readFile(resolve(root, 'apps/headless/src/r1-workbench.ts'), 'utf8'),
    readFile(resolve(root, 'apps/headless/src/workbench-session.ts'), 'utf8'),
    readFile(resolve(root, 'apps/web/src/main.tsx'), 'utf8'),
    readFile(resolve(root, 'apps/web/src/transport-source-observation.tsx'), 'utf8'),
  ]);
  assert.match(workbench, /planTransportSourceObservationAppend/);
  assert.match(workbench, /appendAuthoredRecords\(expectedProjectRevision, plan\.created \? \[plan\.record\] : \[\]\)/);
  assert.match(workbench, /refreshTransportSourceObservationReadback/);
  assert.match(session, /saveTransportSourceObservation/);
  assert.match(main, /TransportSourceObservation session=\{session\}/);
  assert.match(panel, /Upstream computed source fact/);
  assert.match(panel, /not a measurement and not a CrystalDeveloper prediction/);
  assert.match(panel, /Source column basis.*Unmapped/);
  assert.match(panel, /CRTA/);
  assert.match(panel, /not verified as the row-level Seebeck assumption/);
  assert.match(panel, /origin HTTP freshness/);
  assert.match(panel, /policyURL/);
  assert.doesNotMatch(workbench + session + main + panel, /fetch\(|PropertyRecord|registerProperty|\bZT\s*=/);
});
