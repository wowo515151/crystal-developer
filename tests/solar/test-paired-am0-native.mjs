import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { parseJSON } from '../../packages/imports/src/json.ts';
import { calculateNativeCases, loadPairedInput } from '../../solar-pipeline/run-paired-am0-native.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
async function inputs() {
  const [p, profile, bundle] = await Promise.all([
    readFile(resolve(ROOT, 'solar-pipeline/paired-am0-pins.json')),
    readFile(resolve(ROOT, 'solar-pipeline/paired-am0-profile.json')),
    readFile(resolve(ROOT, 'solar-reference/lasp-am0-v2.bundle.json'))
  ]);
  return loadPairedInput(parseJSON(p.toString('utf8')), profile, bundle);
}

test('paired profile binds exact source bundle and shared binary arrays', async () => {
  const value = await inputs();
  assert.equal(value.profile.referenceSource.sourceSHA256, value.bundle.source.sha256);
  assert.equal(value.wavelengths.length, 2366);
  assert.equal(value.absorption.length, 4000);
  assert.match(value.inputHash, /^[a-f0-9]{64}$/);
  assert.match(value.arraysHash, /^[a-f0-9]{64}$/);
});

test('changing profile bytes, bundle bytes or profile scope rejects before calculation', async () => {
  const [pinsRaw, profileRaw, bundleRaw] = await Promise.all([
    readFile(resolve(ROOT, 'solar-pipeline/paired-am0-pins.json')),
    readFile(resolve(ROOT, 'solar-pipeline/paired-am0-profile.json')),
    readFile(resolve(ROOT, 'solar-reference/lasp-am0-v2.bundle.json'))
  ]);
  const pins = parseJSON(pinsRaw.toString('utf8'));
  assert.throws(() => loadPairedInput(pins, Buffer.concat([profileRaw, Buffer.from(' ')]), bundleRaw), { code: 'PIN_HASH' });
  assert.throws(() => loadPairedInput(pins, profileRaw, Buffer.concat([bundleRaw, Buffer.from(' ')])), { code: 'PIN_HASH' });
});

test('native calls retain four bounded finite-band outcomes and explicit abstention reasons', async () => {
  const result = calculateNativeCases(await inputs());
  assert.equal(result.results.length, 4);
  assert.equal(result.scientificAdmission, false);
  assert.equal(result.publishedMaterialValidation, false);
  assert.equal(result.achievedEfficiency, false);
  assert.equal(result.nativeCaseCount, 4);
  assert.equal(result.nativeCompletedCount + result.nativeAbstentionCount, 4);
  assert.ok(result.results.every(row => row.finiteBandOnly && ['calculated-finite-band', 'unknown'].includes(row.nativeStatus)));
  assert.ok(result.results.filter(row => row.nativeStatus === 'unknown').every(row =>
    typeof row.reason === 'string' && typeof row.component === 'string' && row.work && row.workLimits && row.coverage));
});
