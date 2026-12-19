import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { generateNativeContracts } from '../scripts/generate-contracts-native.mjs';

const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const sha = value => createHash('sha256').update(value).digest('hex');
const hash = async value => sha(value);
const generated = generateNativeContracts()['packages/contracts/generated/validators.mjs'];
const temporary = mkdtempSync(path.join(tmpdir(), 'crystal-import-restore-'));
const validator = path.join(temporary, 'validators.mjs');
writeFileSync(validator, generated, { flag: 'wx' });
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('node:')) return next(specifier, context);
    if (!specifier.startsWith('.') && !specifier.startsWith('file:')) throw Error('Foreign import held');
    const target = path.resolve(fileURLToPath(new URL(specifier, context.parentURL)));
    if (target === path.join(root, 'packages/contracts/generated/validators.mjs'))
      return { url: pathToFileURL(validator).href, shortCircuit: true };
    if (!target.startsWith(root + path.sep) || target.split(path.sep).includes('node_modules')) throw Error('Outside owned graph');
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url === pathToFileURL(validator).href) assert.equal(sha(readFileSync(validator)), sha(generated));
    return next(url, context);
  },
});
after(() => { hook.deregister(); unlinkSync(validator); rmdirSync(temporary); });
const local = p => import(pathToFileURL(path.join(root, p)).href);

test('failed normalized restore cannot reserve a scientific identity', async () => {
  const [{ R1Imports }, { WorkbenchProjectSession }, { createOwnedProjectStore, ownedProjectSchemaPins, ownedCatalogueContracts },
    { MemoryProjectBackend }, { RationalArithmetic }, { EconomicsEngine }, { densityFixture }, { canonical }] = await Promise.all([
    local('apps/headless/src/r1-imports.ts'), local('apps/headless/src/project-session.ts'),
    local('packages/projects/src/owned-project-contracts.ts'), local('packages/projects/src/store.ts'),
    local('packages/core/src/rational.ts'), local('packages/economics/src/evaluate.ts'),
    local('tests/properties/cases.ts'), local('packages/imports/src/json.ts'),
  ]);
  const services = { contracts: ownedCatalogueContracts, hashText: hash, createRational: () => new RationalArithmetic(),
    createEconomics: () => new EconomicsEngine(ownedCatalogueContracts) };
  const environment = { services, packs: [] };
  const source = { documentId: 'doc:restore', revision: 1, source: '', hash: await hash('') };
  const input = { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
    schemaHash: ownedProjectSchemaPins.JsonRecord, inputs: {}, hash: await hash('{}') };
  const document = { source, input, packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const open = async doc => {
    const backend = new MemoryProjectBackend();
    const store = createOwnedProjectStore(backend, { hash, timestamp: () => '2026-12-19T00:00:00.000Z' });
    const project = await WorkbenchProjectSession.open(store, 'project:restore', 'Import fixture', doc);
    const hooks = { state: () => project.state, appendAuthoredRecords: (revision, rows) => project.appendAuthoredRecords(revision, rows),
      readArtifact: () => { throw Error('Unexpected artifact read'); } };
    return { project, native: await R1Imports.open(environment, hooks, new AbortController().signal) };
  };
  const property = densityFixture();
  const text = JSON.stringify({ schema: 1, kind: 'property', id: property.id, version: '1', record: property });
  const original = await open(document);
  await original.native.importScientificRecord(text, original.project.state.project.revision);
  const stored = structuredClone(original.project.document.authoredRecords[0]);
  const corrupt = structuredClone(stored);
  corrupt.entry.envelope.record.value.value.value = 999;
  const recordHash = await hash(canonical(corrupt.entry.envelope));
  const receiptId = 'import:' + await hash(canonical({ recordHash, sourceHash: corrupt.source.hash }));
  corrupt.entry.recordHash = recordHash; corrupt.entry.receiptIds = [receiptId];
  corrupt.receipt.id = receiptId; corrupt.receipt.recordHash = recordHash;
  const reopened = await open({ ...document, authoredRecords: [corrupt] });
  const listing = await reopened.native.listImportedEvidence();
  assert.equal(listing.total, 0); assert.equal(listing.unavailableCount, 1);
  const revision = reopened.project.state.project.revision;
  const imported = await reopened.native.importScientificRecord(text, revision);
  assert.equal(imported.deduplicated, false);
  const afterImport = await reopened.native.listImportedEvidence();
  assert.equal(afterImport.total, 1); assert.equal(afterImport.rows[0].recordHash, stored.entry.recordHash);
  const repeated = await reopened.native.importScientificRecord(text, reopened.project.state.project.revision);
  assert.equal(repeated.deduplicated, true);
  const restored = await open({ ...document, authoredRecords: [stored] });
  assert.equal((await restored.native.listImportedEvidence()).rows[0].state, 'restored');
  assert.equal((await restored.native.importScientificRecord(text, restored.project.state.project.revision)).deduplicated, true);
  assert.equal(restored.project.document.authoredRecords[0].source.text, text);
  assert.deepEqual(restored.project.document.authoredRecords[0].entry.envelope.record.conditions, property.conditions);
});
