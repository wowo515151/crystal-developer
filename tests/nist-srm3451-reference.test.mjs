import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { WorkbenchProjectSession } from '../apps/headless/src/project-session.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../packages/projects/src/store.ts';
import { inspectNistSeebeckKnot, planNistSeebeckReferenceAppend, resolveNistSeebeckReferences,
  sealNistSeebeckReference, verifyNistSeebeckReference } from '../packages/data/src/nist-srm3451-reference.ts';
import { canonicalPackJson } from '../packages/data/src/pack.ts';

const hash = async text => createHash('sha256').update(text, 'utf8').digest('hex');
const store = () => createOwnedProjectStore(new MemoryProjectBackend(), { hash, timestamp: () => '2026-12-19T00:00:00.000Z' });

test('certificate knots retain printed uncertainties, limits and anomalies', () => {
  assert.deepEqual(inspectNistSeebeckKnot('240.52'), { status: 'known', temperatureK: '240.52',
    seebeck: '-206.22', typeA: '2.73', typeB: '1.84', combined: '3.03', expanded: '6.59',
    coefficientOfVariation: '0.016', unit: 'uV/K', coverageFactor: 2 });
  assert.equal(inspectNistSeebeckKnot('240.520').status, 'unknown');
  assert.equal(inspectNistSeebeckKnot('390').status, 'unknown');
  assert.equal(inspectNistSeebeckKnot('391').seebeck, '-208.17');
  assert.equal(inspectNistSeebeckKnot('10.09').expanded, '0.85');
});

test('reference rejects changes, foreign projects, duplicates and resealed data', async () => {
  const reference = await sealNistSeebeckReference('project:nist-test', hash);
  assert.equal(reference.rows.length, 32);
  assert.equal(reference.material.individualSpecimenId, null);
  assert.equal(reference.material.direction, null);
  assert.equal(await verifyNistSeebeckReference(reference, 'project:nist-test', hash), true);
  assert.equal(await verifyNistSeebeckReference(reference, 'project:other', hash), false);
  const changed = structuredClone(reference);
  changed.rows[0][1] = '0';
  const { bindingSHA256: _old, ...body } = changed;
  changed.bindingSHA256 = await hash(canonicalPackJson(body));
  assert.equal(await verifyNistSeebeckReference(changed, 'project:nist-test', hash), false);
  assert.equal((await resolveNistSeebeckReferences([reference, reference], 'project:nist-test', hash)).issues.length, 1);
  await assert.rejects(() => planNistSeebeckReferenceAppend([changed], 'project:nist-test', hash));
});

test('documentary reference survives actual project save and portable reopen', async () => {
  const id = 'project:nist-portable', source = '// inert test document', inputs = { productSpec: {}, conditions: {}, economics: {}, constraints: {} };
  const document = { source: { documentId: 'document:nist-test', revision: 1, source, hash: await hash(source) },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
      schemaHash: ownedProjectSchemaPins.JsonRecord, inputs, hash: await hash(JSON.stringify(inputs)) },
    packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const original = store();
  const session = await WorkbenchProjectSession.open(original, id, 'NIST reference test', document);
  const plan = await planNistSeebeckReferenceAppend(session.document.authoredRecords, id, hash);
  assert.equal(plan.created, true);
  await session.appendAuthoredRecords(session.state.project.revision, [plan.reference]);
  assert.equal((await planNistSeebeckReferenceAppend(session.document.authoredRecords, id, hash)).created, false);
  const portable = await original.export(id);
  const destination = store();
  await destination.import(portable, id);
  const reopened = await WorkbenchProjectSession.open(destination, id, 'Unused', document);
  const readback = await resolveNistSeebeckReferences(reopened.document.authoredRecords, id, hash);
  assert.deepEqual(readback.issues, []);
  assert.deepEqual(readback.references, [plan.reference]);
});
