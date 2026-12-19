import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bindSharedMaterialStudy, sealSharedMaterialStudy, resolveSharedMaterialStudyStructure } from '../packages/data/src/shared-material-study.ts';
import { canonicalPackJson } from '../packages/data/src/pack.ts';
import { validatePropertyConditions } from '../packages/core/src/properties.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../packages/projects/src/store.ts';
import { WorkbenchProjectSession } from '../apps/headless/src/project-session.ts';

const hashBytes = bytes => createHash('sha256').update(bytes).digest('hex');
const hash = async text => hashBytes(Buffer.from(text, 'utf8'));
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../apps/web/public/data-packs');
const read = async path => JSON.parse(await readFile(path, 'utf8'));
const index = await read(resolve(root, 'index.json'));
const pointer = index.packs.find(row => row.id === 'crystal:real:curated-v1' && row.content === 'real');
assert.ok(pointer);
const packRoot = resolve(root, pointer.basePath);
const manifestBytes = await readFile(resolve(packRoot, pointer.manifestPath));
assert.equal(hashBytes(manifestBytes), pointer.manifestSHA256);
const manifest = JSON.parse(manifestBytes.toString('utf8'));
const tables = Object.fromEntries(['compositions', 'phases', 'structures', 'properties'].map(kind => [kind, new Map()]));
for (const kind of Object.keys(tables)) {
  const shard = manifest.shards.find(row => row.kind === kind);
  const bytes = await readFile(resolve(packRoot, shard.path));
  assert.equal(bytes.length, shard.bytes); assert.equal(hashBytes(bytes), shard.sha256);
  for (const row of JSON.parse(bytes.toString('utf8'))) tables[kind].set(row.id, row);
}
const snapshot = { manifest, tables, coverage: { packId: manifest.id, version: manifest.version, content: 'real',
  manifestSHA256: pointer.manifestSHA256 }, hash: await hash(canonicalPackJson({ id: manifest.id, version: manifest.version, manifestSHA256: pointer.manifestSHA256 })) };
const prefix = 'jarvis:v11:f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5:JVASP-116';
const phaseId = prefix + ':phase', structureId = prefix + ':structure';
async function bind(requestedConditions, source = snapshot) {
  const core = bindSharedMaterialStudy(source, { phaseId, structureId, requestedConditions });
  return sealSharedMaterialStudy(core, await hash(canonicalPackJson(source.tables.structures.get(structureId))), hash);
}

test('source condition declarations survive project save, reopen and read-only source resolution', async () => {
  const formOnly = await bind({ form: 'computed periodic bulk' });
  assert.ok(formOnly.properties.every(row => row.contextComparison === 'requested_fields_match_only'));
  const study = await bind({ form: 'computed periodic bulk', temperature: { value: 300, unit: 'K' } });
  assert.ok(study.properties.length);
  assert.ok(study.properties.every(row => row.contextComparison === 'unknown_requested_context_mismatch_or_unreported'));
  assert.ok(study.properties.every(row => row.eligibility.status === 'unknown'));
  const inputs = {}, source = 'Inert source declaration';
  const doc = { source: { documentId: 'doc:conditions', revision: 1, source, hash: await hash(source) },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1', schemaHash: ownedProjectSchemaPins.JsonRecord,
      inputs, hash: await hash(JSON.stringify(inputs)) },
    packs: [{ id: manifest.id, version: manifest.version, manifestSHA256: pointer.manifestSHA256 }],
    priceOverrides: {}, authoredRecords: [], preferences: {} };
  const backend = new MemoryProjectBackend();
  const store = createOwnedProjectStore(backend, { hash, timestamp: () => '2026-12-19T00:00:00.000Z' });
  const project = await WorkbenchProjectSession.open(store, 'project:conditions', 'Conditions', doc);
  await project.appendAuthoredRecords(1, [study]);
  const reopened = await WorkbenchProjectSession.open(store, 'project:conditions', 'Conditions', doc);
  const before = await reopened.export(), saved = reopened.document.authoredRecords[0];
  assert.deepEqual(saved, study);
  assert.equal((await resolveSharedMaterialStudyStructure(snapshot, saved, hash)).id, structureId);
  assert.equal(await reopened.export(), before); assert.equal(await backend.get('project:conditions'), before);
});

test('typed quantities use exact source identity and reject invalid units and dimensions', async () => {
  // Synthetic condition overlay tests quantity semantics only. It is not source evidence.
  const properties = new Map(tables.properties);
  const row = [...properties.values()].find(value => value.subject.id === structureId);
  assert.ok(row);
  properties.set(row.id, { ...row, conditions: { ...row.conditions, temperature: { value: 300, unit: 'K' } } });
  const overlay = { ...snapshot, tables: { ...tables, properties } };
  const exact = await bind({ temperature: { value: 300, unit: 'K' } }, overlay);
  assert.equal(exact.properties.find(value => value.sourceRecordId === row.id).contextComparison, 'requested_fields_match_only');
  const different = await bind({ temperature: { value: 26.85, unit: 'degC' } }, overlay);
  assert.equal(different.properties.find(value => value.sourceRecordId === row.id).contextComparison, 'unknown_requested_context_mismatch_or_unreported');
  assert.throws(() => validatePropertyConditions({ temperature: { value: 300 } }));
  assert.throws(() => validatePropertyConditions({ temperature: { value: 300, unit: 'Pa' } }), /dimension/);
  assert.throws(() => validatePropertyConditions({ temperature: { value: 300, unit: 'K' }, extra: 'unknown' }));
  await assert.rejects(() => bind({ temperature: { value: 300, unit: 'Pa' } }, overlay), /dimension/);
});
