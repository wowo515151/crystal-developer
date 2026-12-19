import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, unlinkSync, rmdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { admitSchema, assertNativeRegistryCompatible, generateNativeContracts } from '../scripts/generate-contracts-native.mjs';
import * as runtime from '../packages/contracts/src/native-schema-runtime.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const sha = value => createHash('sha256').update(value).digest('hex');
const files = generateNativeContracts();
const manifest = JSON.parse(files['packages/contracts/generated/manifest.json']);
const temp = mkdtempSync(path.join(tmpdir(), 'crystal-native-contract-test-'));
const modulePath = path.join(temp, 'validators.mjs');
writeFileSync(modulePath, files['packages/contracts/generated/validators.mjs'], { flag: 'wx' });
after(() => { unlinkSync(modulePath); rmdirSync(temp); });
const validators = await import(pathToFileURL(modulePath).href);
const valid = (name, value) => {
  const check = validators['validate' + name];
  assert.equal(check(value), true, name + ': ' + JSON.stringify(check.errors));
  assert.equal(check.errors, null);
};
const invalid = (name, value, keyword) => {
  const check = validators['validate' + name];
  assert.equal(check(value), false, name + ' unexpectedly accepted input');
  assert.ok(check.errors?.length);
  if (keyword) assert.equal(check.errors[0].keyword, keyword);
};

test('isolated outputs are deterministic, complete, and bound to actual source bytes', () => {
  assert.deepEqual(generateNativeContracts(), files);
  assert.equal(manifest.generator, 'crystal-native-schema-subset-v1');
  const names = readdirSync(path.join(root, 'packages/contracts/schemas/v1')).sort();
  assert.equal(manifest.schemaCount, names.length);
  assert.equal(Object.keys(validators).length, names.length);
  for (const name of names) {
    const title = name.replace('.schema.json', '');
    assert.equal(typeof validators['validate' + title], 'function');
    assert.equal(manifest.validatorExports['validate' + title], 'urn:crystal:v1:' + title);
  }
  for (const [name, hash] of Object.entries(manifest.sourceHashes))
    assert.equal(sha(readFileSync(path.join(root, name))), hash, name);
  for (const [name, hash] of Object.entries(manifest.outputHashes)) assert.equal(sha(files[name]), hash, name);
  const sdk = files['packages/sdk/generated/crystal.d.ts'];
  const readonlyJson = 'export type ReadonlyJsonValue = null | boolean | number | string | readonly ReadonlyJsonValue[] | { readonly [key: string]: ReadonlyJsonValue };';
  const snapshot = 'readonly inputsSnapshot: { readonly [key: string]: ReadonlyJsonValue };';
  assert.ok(sdk.includes(readonlyJson) && sdk.includes(snapshot));
  // Historical generator source parity only. Its foreign hosted toolchain is not executed here.
  const historical = readFileSync(path.join(root, 'scripts/generate-contracts.mjs'), 'utf8');
  assert.ok(historical.includes(readonlyJson) && historical.includes(snapshot));
  assert.match(sdk, /readonly studies: \{/);
  assert.match(sdk, /readonly read: \(\.\.\.args: SharedStudyReadArguments\) => Promise<JsonRecord>/);
  assert.match(sdk, /readonly "readSharedMaterialStudy": \(input: SharedStudyReadRequest\) => Promise<JsonRecord>/);
  assert.match(sdk, /TypedResultPage<K>/);
  assert.match(files['packages/contracts/generated/dtos.d.ts'], /export type Vec3 = \[number, number, number\]/);
});

test('references, tuple arity, exact object shapes and numeric boundaries', () => {
  valid('Identifier', 'project:1'); invalid('Identifier', '../escape', 'pattern');
  valid('Hash', 'a'.repeat(64)); invalid('Hash', 'A'.repeat(64), 'pattern');
  valid('Vec3', [0, 1, -2]); invalid('Vec3', [0, 1], 'minItems');
  invalid('Vec3', [0, 1, '2'], 'type'); invalid('Vec3', [0, 1, 2, 3], 'maxItems');
  valid('RandomNumber', 0); valid('RandomNumber', 0.999);
  invalid('RandomNumber', 1, 'exclusiveMaximum'); invalid('RandomNumber', -1, 'minimum');
  const request = { projectId: 'project:1', expectedRevision: 1, bindingSHA256: 'a'.repeat(64) };
  valid('SharedStudyReadRequest', request); valid('SharedStudyReadArguments', [request]);
  invalid('SharedStudyReadRequest', { ...request, expectedRevision: 0 }, 'minimum');
  invalid('SharedStudyReadRequest', { ...request, extra: true }, 'additionalProperties');
  invalid('SharedStudyReadRequest', { projectId: 'project:1' }, 'required');
  invalid('SharedStudyReadArguments', [], 'minItems');
  invalid('SharedStudyReadArguments', [request, request], 'maxItems');
});

test('combinators, property names, unique arrays and recursive JSON', () => {
  valid('ProcessFraction', { status: 'unknown', reasons: ['not measured'] });
  invalid('ProcessFraction', { status: 'unknown', reasons: [] }, 'oneOf');
  invalid('ProcessFraction', { status: 'unknown', reasons: ['x'], value: '0.5' }, 'oneOf');
  valid('JsonValue', { a: [null, false, 1, 'é😀'] });
  invalid('JsonRecord', JSON.parse('{"__proto__":1}'), 'wireOrWorkLimit');
  const search = { catalog: { id: 'catalog:1', runId: 'run:1', version: 'v1', hash: 'a'.repeat(64) },
    evidencePolicy: 'reviewed-source', unknown: 'separate', limit: 10, elements: ['Fe', 'Ni'], composition: { Fe: 2, Ni: 1 } };
  valid('MaterialsSearchArguments', [search]);
  invalid('MaterialsSearchArguments', [{ ...search, elements: ['Fe', 'Fe'] }], 'uniqueItems');
  invalid('MaterialsSearchArguments', [{ ...search, composition: { Fe: 0 } }], 'minimum');
  invalid('MaterialsSearchArguments', [{ ...search, composition: { iron: 1 } }], 'pattern');
  const overlapping = runtime.createNativeValidators([{ $id: 'test', title: 'Overlap', oneOf: [{ type: 'number' }, { type: 'integer' }] }]).validateOverlap;
  assert.equal(overlapping(1), false); assert.equal(overlapping.errors[0].keyword, 'oneOf');
  assert.equal(overlapping(1.5), true);
});

test('wire guard rejects non-JSON data without invoking getters', () => {
  let calls = 0;
  const getter = Object.defineProperty({}, 'x', { enumerable: true, get() { calls++; return 1; } });
  const cycle = {}; cycle.self = cycle;
  for (const value of [getter, cycle, [ , 1], NaN, Infinity, '\ud800', new Date(), { x: undefined }, 1n])
    invalid('JsonValue', value, 'wireOrWorkLimit');
  assert.equal(calls, 0);
  valid('JsonValue', Object.assign(Object.create(null), { value: 2 }));
  let deep = null; for (let i = 0; i < 70; i++) deep = [deep];
  invalid('JsonValue', deep, 'resourceLimit');
});

test('schema admission fails closed and historical compatibility is transitive', () => {
  const ids = new Map([['urn:crystal:v1:Known', {}]]);
  assert.throws(() => admitSchema({ type: 'string', format: 'email' }, ids), /unsupported schema keyword/);
  assert.throws(() => admitSchema({ $ref: 'https://example.invalid/schema' }, ids), /unresolved/);
  assert.throws(() => admitSchema({ $ref: 'urn:crystal:v1:Known', type: 'string' }, ids), /siblings/);
  const before = JSON.parse(readFileSync(path.join(root, 'packages/contracts/generated/manifest.json'))).registrySnapshot;
  assert.doesNotThrow(() => assertNativeRegistryCompatible(before, manifest.registrySnapshot));
  const changed = structuredClone(manifest.registrySnapshot);
  const method = changed.methods.find(m => m.contractStatus === 'defined');
  method.requestHash = '0'.repeat(64);
  assert.throws(() => assertNativeRegistryCompatible(before, changed), /incompatible requestHash/);
  changed.protocolVersion++;
  assert.doesNotThrow(() => assertNativeRegistryCompatible(before, changed));
});
