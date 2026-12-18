import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createOwnedProjectStore, ownedProjectSchemaPins, validateOwnedSourceRef, validateOwnedProvenance } from '../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../packages/projects/src/store.ts';
import { WorkbenchProjectSession } from '../apps/headless/src/project-session.ts';
import { evidence } from '../packages/economics/src/scenario.ts';
import { buildMgoEiaIndustrialPriceReference, mgoEiaMassachusettsPriceReferenceId, planMgoEiaIndustrialPriceReferenceAppend,
  resolveMgoEiaIndustrialPriceReferences, sealMgoEiaIndustrialPriceReference, verifyMgoEiaIndustrialPriceReference } from '../packages/data/src/mgo-process-reference.ts';
import { canonicalPackJson } from '../packages/data/src/pack.ts';
import { costDocument, economicContracts, prepareCostProject, readCostProject } from './cost-provenance/case.mjs';

const hashText = async text => createHash('sha256').update(text, 'utf8').digest('hex');
const source = buildMgoEiaIndustrialPriceReference('project:cost-test', economicContracts).source;
const provenance = source.provenance, ref = provenance.sources[0];

test('owned v1 schema pins match the four reviewed LF schema texts', async () => {
  for (const name of ['Provenance', 'SourceRef', 'Identifier', 'Hash']) {
    const text = (await readFile(new URL('../packages/contracts/schemas/v1/' + name + '.schema.json', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
    assert.equal(await hashText(text), ownedProjectSchemaPins[name], name);
    assert.equal(JSON.parse(text).$id, 'urn:crystal:v1:' + name);
  }
});

test('bounded provenance accepts schema alternatives and rejects invalid fields', () => {
  assert.equal(validateOwnedSourceRef(ref), true);
  assert.equal(validateOwnedProvenance(provenance), true);
  for (const [field, values] of Object.entries({
    origin: ['experimental', 'first_principles', 'fitted_model', 'heuristic', 'user_input', 'synthetic_fixture'],
    extraction: ['direct_record', 'text_mined', 'manually_transcribed', 'derived'],
    review: ['unreviewed', 'validated_schema', 'reviewed_source', 'independently_tested'],
    phaseMatch: ['exact', 'composition_only', 'unresolved', 'incompatible'],
  })) {
    for (const value of values) assert.equal(validateOwnedProvenance({ ...provenance, [field]: value }), true, field);
    assert.equal(validateOwnedProvenance({ ...provenance, [field]: 'unsupported' }), false, field);
  }
  for (const field of ['origin', 'extraction', 'review', 'phaseMatch', 'sources', 'methodId', 'methodVersion', 'inputIds', 'limitations']) {
    const missing = { ...provenance }; delete missing[field];
    assert.equal(validateOwnedProvenance(missing), false, field);
  }
  assert.equal(validateOwnedProvenance({ ...provenance, extra: true }), false);
  assert.equal(validateOwnedProvenance({ ...provenance, methodId: 'invalid/id' }), false);
  assert.equal(validateOwnedProvenance({ ...provenance, inputIds: Array(10001).fill('x') }), false);
  assert.equal(validateOwnedProvenance({ ...provenance, limitations: Array(129).fill('x') }), false);
  assert.equal(validateOwnedProvenance({ ...provenance, sources: Array(257).fill(ref) }), false);
  assert.equal(validateOwnedProvenance({ ...provenance, methodVersion: '😀'.repeat(128) }), true);
  assert.equal(validateOwnedProvenance({ ...provenance, methodVersion: '😀'.repeat(129) }), false);
  assert.equal(validateOwnedProvenance({ ...provenance, sources: [{ ...ref, snapshotHash: 'f'.repeat(63) }] }), false);
});

test('source references enforce their own shape and economic evidence resolves the reference', () => {
  const optionalAbsent = { ...ref }; delete optionalAbsent.url; delete optionalAbsent.doi;
  assert.equal(validateOwnedSourceRef(optionalAbsent), true);
  assert.equal(validateOwnedSourceRef({ ...ref, url: null, doi: null }), true);
  for (const change of [{ id: '' }, { url: 'file:///tmp/x' }, { doi: '' }, { snapshotHash: 'A'.repeat(64) },
    { originalRecord: 'x'.repeat(513) }, { license: '' }, { retrievedAt: '' }, { extra: 1 }]) {
    assert.equal(validateOwnedSourceRef({ ...ref, ...change }), false);
  }
  const missing = { ...ref }; delete missing.snapshotVersion;
  assert.equal(validateOwnedSourceRef(missing), false);
  assert.throws(() => evidence({ ...source, reference: 'unresolved:source' }, economicContracts));
  assert.throws(() => evidence({ ...source, provenance: { ...provenance, review: 'invented' } }, economicContracts));
  assert.doesNotThrow(() => evidence(source, economicContracts));
});

test('real owned provenance and native arithmetic bind conditional EIA comparison in project storage', async () => {
  const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash: hashText, timestamp: () => '2026-12-18T00:00:00.000Z' });
  const doc = await costDocument(hashText, ownedProjectSchemaPins.JsonRecord), id = 'project:cost-test';
  const session = await WorkbenchProjectSession.open(store, id, 'Cost test', doc);
  const prepared = await prepareCostProject(session, hashText);
  const reopened = await WorkbenchProjectSession.open(store, id, 'Unused', doc);
  assert.deepEqual(await readCostProject(reopened, hashText), prepared);
  assert.deepEqual(prepared.amounts, ['85.1', '190.4']);
  assert.equal(prepared.financiallyRankable, false);
  assert.equal(prepared.nativeAccounting, true);
});

test('legacy state v1 remains invalid and untouched while the corrected v2 is independently bound', async () => {
  const projectId = 'project:legacy-cost-test';
  const national = await sealMgoEiaIndustrialPriceReference(projectId, economicContracts, hashText);
  const state = await sealMgoEiaIndustrialPriceReference(projectId, economicContracts, hashText, mgoEiaMassachusettsPriceReferenceId);
  assert.equal(national.version, 1);
  assert.equal(state.version, 2);
  assert.equal(state.source.provenance.sources[0].snapshotHash, 'd29954ea7c8e80e5aa78b5808706c7351f282e200a3d7a1170d781eddf491bec');
  assert.equal(await verifyMgoEiaIndustrialPriceReference(state, economicContracts, hashText), true);
  const legacy = structuredClone(state);
  legacy.version = 1;
  legacy.source.provenance.sources[0].snapshotVersion = '2025 annual data released 2026-10-21; factual subset observed 2026-12-17; SHA256 of UTF-8 JSON.stringify of publisher, publication, table, period, geography, sector, value, unit, releaseDate in that order';
  assert.equal(legacy.source.provenance.limitations.pop(), 'Snapshot SHA256 is of UTF-8 JSON.stringify of publisher, publication, table, period, geography, sector, value, unit, releaseDate in that order.');
  const reseal = async value => {
    const { bindingSHA256: _old, ...body } = value;
    return { ...body, bindingSHA256: await hashText(canonicalPackJson(body)) };
  };
  const original = await reseal(legacy);
  assert.equal(validateOwnedProvenance(original.source.provenance), false);
  assert.equal(await verifyMgoEiaIndustrialPriceReference(original, economicContracts, hashText), false);
  const unsupported = await reseal({ ...state, version: 3 });
  const changed = await reseal({ ...state, value: '19.05' });
  assert.equal(await verifyMgoEiaIndustrialPriceReference(unsupported, economicContracts, hashText), false);
  assert.equal(await verifyMgoEiaIndustrialPriceReference(changed, economicContracts, hashText), false);
  const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash: hashText, timestamp: () => '2026-12-18T00:00:00.000Z' });
  const doc = await costDocument(hashText, ownedProjectSchemaPins.JsonRecord);
  const session = await WorkbenchProjectSession.open(store, projectId, 'Legacy cost test', doc);
  await session.appendAuthoredRecords(1, [national, original]);
  const before = JSON.stringify(session.document.authoredRecords);
  const readback = await resolveMgoEiaIndustrialPriceReferences(session.document.authoredRecords, projectId, economicContracts, hashText);
  assert.equal(readback.references.length, 0);
  assert.ok(readback.issues.some(issue => issue.status === 'invalid'));
  await assert.rejects(() => planMgoEiaIndustrialPriceReferenceAppend(session.document.authoredRecords, projectId,
    economicContracts, hashText, mgoEiaMassachusettsPriceReferenceId));
  const reopened = await WorkbenchProjectSession.open(store, projectId, 'Unused', doc);
  assert.equal(JSON.stringify(reopened.document.authoredRecords), before);
  assert.equal(reopened.state.project.revision, 2);
});
