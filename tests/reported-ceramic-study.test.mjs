import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { catalogueSnapshot } from '../packages/data/src/catalogue.ts';
import { bindSharedMaterialStudy, sealSharedMaterialStudy, revalidateSharedMaterialStudy, resolveSharedMaterialStudyStructure } from '../packages/data/src/shared-material-study.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../packages/projects/src/owned-project-contracts.ts';
import { ceramicPack as pack, openCeramicCatalogue as openCatalogue } from './fixtures/real-study-catalogue.mjs';
import { MemoryProjectBackend } from '../packages/projects/src/store.ts';
import { WorkbenchProjectSession } from '../apps/headless/src/project-session.ts';
import { SharedMaterialStudySession } from '../apps/headless/src/shared-material-study-session.ts';
import { replayPortableSourceStudy } from '../apps/headless/src/portable-source-study-replay.ts';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const hash = async text => digest(Buffer.from(text, 'utf8'));
const phase = n => `literature:ma14247674:phase:hp${n}-spinel`;
const specimen = n => `literature:ma14247674:specimen:hp${n}`;

test('reported ceramic identities survive native project save, reopen and portable read-only replay', async () => {
  const catalogue = await openCatalogue(), snapshot = catalogueSnapshot(catalogue);
  assert.equal(snapshot.tables.specimens.size, 2);
  const inputs = {}, source = '';
  const doc = { source: { documentId: 'doc:ceramic', revision: 1, source, hash: await hash(source) },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1', schemaHash: ownedProjectSchemaPins.JsonRecord,
      inputs, hash: await hash(JSON.stringify(inputs)) }, packs: [pack], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const backend = new MemoryProjectBackend(), store = createOwnedProjectStore(backend, { hash, timestamp: () => '2026-12-19T00:00:00.000Z' });
  const project = await WorkbenchProjectSession.open(store, 'project:ceramic', 'Ceramic study', doc);
  const session = new SharedMaterialStudySession(project, async () => catalogue, hash, () => {});
  for (const n of [1, 2]) {
    const result = await session.saveSharedMaterialStudy({ phaseId: phase(n), specimenId: specimen(n), requestedConditions: { temperature: { value: 300, unit: 'K' } } }, project.state.project.revision);
    assert.equal(result.record.version, 2); assert.equal(result.record.material.structureId, null);
    assert.equal(result.record.material.atomicStructure.status, 'unknown');
    assert.equal(result.record.material.physicalProductForm.value, 'ceramic-body');
    assert.equal(result.record.material.measuredSpecimen.conditions.chemicalPurity.status, 'unknown');
    assert.equal(result.record.material.measuredSpecimen.conditions.measurementTemperature.status, 'unknown');
    assert.equal(result.record.material.measuredSpecimen.conditions.measurementPressure.status, 'unknown');
    assert.equal(result.record.properties.length, 1);
    assert.equal(result.record.properties[0].sourceRecordId, `literature:ma14247674:density:hp${n}`);
    assert.equal(result.record.properties[0].sources[0].doi, '10.3390/ma14247674');
    assert.equal(result.record.properties[0].sources[0].license, 'CC BY 4.0');
    assert.ok(result.record.properties.every(row => row.subject.kind === 'specimen' && row.subject.id === specimen(n) && row.eligibility.status === 'unknown'));
    await revalidateSharedMaterialStudy(snapshot, result.record, hash);
    assert.deepEqual(await session.readSharedMaterialStudy('project:ceramic', project.state.project.revision, result.record.bindingSHA256), result.record);
    await assert.rejects(session.readSharedMaterialStudy('project:other', project.state.project.revision, result.record.bindingSHA256));
    await assert.rejects(session.readSharedMaterialStudy('project:ceramic', project.state.project.revision - 1, result.record.bindingSHA256));
    await assert.rejects(session.readSharedMaterialStudy('project:ceramic', project.state.project.revision, '0'.repeat(64)));
    await assert.rejects(session.readSharedMaterialStudyStructure('project:ceramic', project.state.project.revision, result.record.bindingSHA256), { code: 'UNAVAILABLE' });
  }
  const reopened = await WorkbenchProjectSession.open(store, 'project:ceramic', 'Ceramic study', doc);
  const before = await reopened.export(), replay = await replayPortableSourceStudy(before, catalogue, hash);
  assert.equal(replay.studies.length, 2); assert.notEqual(replay.studies[0].bindingSHA256, replay.studies[1].bindingSHA256);
  assert.equal(await reopened.export(), before); assert.equal(await backend.get('project:ceramic'), before);
  const computedPrefix = 'jarvis:v11:f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5:JVASP-116';
  const computed = await session.saveSharedMaterialStudy({ phaseId: computedPrefix + ':phase', structureId: computedPrefix + ':structure' }, project.state.project.revision);
  const beforeRead = await project.export();
  assert.deepEqual(await session.readSharedMaterialStudy('project:ceramic', project.state.project.revision, computed.record.bindingSHA256), computed.record);
  assert.equal(await project.export(), beforeRead); assert.equal(await backend.get('project:ceramic'), beforeRead);
  assert.throws(() => bindSharedMaterialStudy(snapshot, { phaseId: phase(1), specimenId: specimen(2) }), /exact structure-free phase/);
  assert.throws(() => bindSharedMaterialStudy(snapshot, { phaseId: phase(1), specimenId: specimen(1), requestedConditions: { temperature: { value: 300, unit: 'Pa' } } }), /dimension/);
  const original = replay.studies[0], body = JSON.parse(JSON.stringify(original)); delete body.bindingSHA256;
  body.material.physicalProductForm.value = 'powder';
  const tampered = await sealSharedMaterialStudy(body, null, hash);
  await assert.rejects(revalidateSharedMaterialStudy(snapshot, tampered, hash), /exact current source rows/);
  await assert.rejects(resolveSharedMaterialStudyStructure(snapshot, tampered, hash), { code: 'VALIDATION_FAILED' });
  await assert.rejects(resolveSharedMaterialStudyStructure(snapshot, { version: 2 }, hash), { code: 'VALIDATION_FAILED' });
  await assert.rejects(resolveSharedMaterialStudyStructure(undefined, original, hash), { code: 'VALIDATION_FAILED' });
  await assert.rejects(resolveSharedMaterialStudyStructure(snapshot, original, hash), { code: 'UNAVAILABLE' });
});
