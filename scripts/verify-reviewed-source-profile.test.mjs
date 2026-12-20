import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { verifyReviewedInventory, verifyReviewedSourceProfile } from './verify-reviewed-source-profile.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const directory = 'packages/contracts/schemas/v1/';
const schemas = [directory + 'One.schema.json', directory + 'Two.schema.json'];
const inputs = ['scripts/generate-contracts-native.mjs', 'packages/contracts/registry.json',
  'packages/contracts/errors.json', 'packages/contracts/units.json',
  'packages/contracts/src/native-schema-runtime.mjs', 'packages/contracts/generated/manifest.json'];
const generator = "const directory = 'packages/contracts/schemas/v1';\n" +
  "readdirSync(path.join(sourceRoot, directory)); load(directory + '/' + name);\n" +
  inputs.slice(1).map(path => "load('" + path + "')").join('\n');
function fixture() {
  return { version: 1, files: [...inputs, ...schemas].map(path => ({ path })), assets: [{ path: 'docs/example.md' }] };
}
function checkFixture(data, schemaPaths = schemas, consumer = generator) {
  const bytes = Buffer.from(JSON.stringify(data));
  const review = { sha256: sha(bytes), files: data.files.length, assets: data.assets.length, schemas: schemaPaths.length };
  return verifyReviewedInventory(bytes, review, schemaPaths, consumer);
}

test('reviewed bytes and exact schema/consumer membership', () => {
  assert.deepEqual(checkFixture(fixture()), { schemas: 2, consumerInputs: 5 });
  const original = Buffer.from(JSON.stringify(fixture()));
  const review = { sha256: sha(original), files: 8, assets: 1, schemas: 2 };
  const altered = Buffer.from(original.toString().replace('example.md', 'other.md'));
  assert.throws(() => verifyReviewedInventory(altered, review, schemas, generator), /SHA-256/);
  assert.throws(() => verifyReviewedInventory(original, { ...review, schemas: 1 }, schemas, generator), /Schema directory closure/);
  const duplicate = fixture(); duplicate.assets[0].path = schemas[0];
  assert.throws(() => checkFixture(duplicate), /Duplicate/);
  const missing = fixture(); missing.files = missing.files.filter(row => row.path !== schemas[0]);
  assert.throws(() => checkFixture(missing), /Schema directory closure/);
  const extra = fixture(); extra.files.push({ path: directory + 'Extra.schema.json' });
  assert.throws(() => checkFixture(extra), /Schema directory closure/);
  const missingConsumer = fixture(); missingConsumer.files = missingConsumer.files.filter(row => row.path !== inputs[1]);
  assert.throws(() => checkFixture(missingConsumer), /consumer input closure/);
  assert.throws(() => checkFixture(fixture(), schemas, generator.replace('readdirSync', 'other')), /consumer contract/);
});

test('frozen reviewed snapshots verify their Git blobs without executing members', () => {
  for (const [name, files, assets] of [['d-model-failure', 428, 24], ['candidate-proposals', 404, 23]]) {
    const proof = verifyReviewedSourceProfile(process.cwd(), name);
    assert.equal(proof.files, files); assert.equal(proof.assets, assets); assert.equal(proof.schemas, 234);
    assert.equal(proof.entries.length, files + assets);
  }
  assert.throws(() => verifyReviewedSourceProfile(process.cwd(), 'unknown'), /Unknown reviewed profile/);
});