import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateNormalizedRecord, validateStream } from '../../data-pipeline/validate-records.mjs';

// Invoked by the hosted guarded checker with actual generated and native validators; no fake validators.
export async function runNativeValidationChecks(fixture, validators, native) {
  const checks = [];
  const copy = value => JSON.parse(JSON.stringify(value));
  const ref = fixture.structure.provenance.sources[0];
  const pins = { source: { id: ref.id, metadataURL: ref.url, doi: ref.doi, license: ref.license,
    sha256: ref.snapshotHash, origin: 'synthetic_fixture' },
    mapping: { propertyMappings: [{ field: 'optb88vdw_bandgap' }, { field: 'mbj_bandgap' }] } };
  const validate = record => validateNormalizedRecord(record, pins, validators, native);
  const check = (name, fn) => { fn(); checks.push({ name, state: 'passed' }); };
  check('all-record-boundary-valid-synthetic-generated-native-record', () => assert.equal(validate(fixture).properties, 2));
  for (const [name, mutate] of [
    ['snapshot', value => { value.sourceSnapshot = 'other:snapshot'; }],
    ['source-hash', value => { value.structure.provenance.sources[0].snapshotHash = 'f'.repeat(64); }],
    ['source-rights', value => { value.structure.provenance.sources[0].license = 'unknown'; }],
    ['phase-link', value => { value.structure.phaseId = 'guessed:phase'; }],
    ['site-identity', value => { value.structure.sites[0].id = 'guessed:site'; }],
    ['occupancy', value => { value.structure.sites[0].species[0].occupancy = 0.5; }],
    ['geometry-volume', value => { value.volumeAngstrom3 += 1; }],
    ['method', value => { value.properties[0].method.id = 'unreviewed:method'; }],
    ['unit', value => { value.properties[0].unit = 'GPa'; }],
    ['raw-extra-field', value => { value.paragraph = 'must never be accepted'; }],
    ['no-property-outcome', value => { value.properties.pop(); }],
  ]) {
    check('all-record-rejects:' + name, () => { const value = copy(fixture); mutate(value); assert.throws(() => validate(value)); });
  }
  check('all-record-rejects-accessor-without-execution', () => {
    let reads = 0;
    const value = copy(fixture);
    Object.defineProperty(value, 'sourceSnapshot', { enumerable: true, get() { reads++; return fixture.sourceSnapshot; } });
    assert.throws(() => validate(value)); assert.equal(reads, 0);
  });
  const directory = mkdtempSync(path.join(os.tmpdir(), 'cd038-native-fixture-'));
  assert.equal(path.dirname(directory), os.tmpdir());
  const filename = path.join(directory, 'curated.jsonl');
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  const second = JSON.parse(JSON.stringify(fixture).replaceAll('JVASP-1', 'JVASP-2'));
  const text = JSON.stringify(fixture) + '\n' + JSON.stringify(second) + '\n';
  try {
    writeFileSync(filename, text);
    const result = await validateStream(filename, { sha256: hash(text), records: 2 }, pins, validators, native);
    assert.equal(result.records, 2); assert.equal(result.sites, 4); assert.equal(result.properties, 4);
    checks.push({ name: 'stream-validates-every-record-and-hash-count', state: 'passed' });
    await assert.rejects(() => validateStream(filename, { sha256: '0'.repeat(64), records: 2 }, pins, validators, native));
    checks.push({ name: 'stream-wrong-file-digest-denied', state: 'passed' });
    await assert.rejects(() => validateStream(filename, { sha256: hash(text), records: 1 }, pins, validators, native));
    checks.push({ name: 'stream-wrong-count-denied', state: 'passed' });
    const duplicate = JSON.stringify(fixture) + '\n' + JSON.stringify(fixture) + '\n';
    writeFileSync(filename, duplicate);
    await assert.rejects(() => validateStream(filename, { sha256: hash(duplicate), records: 2 }, pins, validators, native));
    checks.push({ name: 'stream-duplicate-original-record-denied', state: 'passed' });
    const malformed = text + '{"unfinished"';
    writeFileSync(filename, malformed);
    await assert.rejects(() => validateStream(filename, { sha256: hash(malformed), records: 3 }, pins, validators, native));
    checks.push({ name: 'stream-unterminated-line-denied', state: 'passed' });
  } finally {
    assert.equal(path.dirname(directory), os.tmpdir()); assert.ok(path.basename(directory).startsWith('cd038-native-fixture-'));
    rmSync(directory, { recursive: true });
  }
  return checks;
}
