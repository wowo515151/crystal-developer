import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, test } from 'node:test';
import { generateNativeContracts } from '../scripts/generate-contracts-native.mjs';
import { canonicalPackJson } from '../packages/data/src/pack.ts';
import { WorkbenchProjectSession } from '../apps/headless/src/project-session.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../packages/projects/src/store.ts';
import { NativeThermoelectricAuthority } from '../packages/thermoelectric/src/curves.ts';
import { calculateMatchedThermoelectric } from '../packages/thermoelectric/src/derive.ts';
import { NativeNistTransportReferenceAuthorityV2, sealNistTransportReferenceV2,
  verifyNistTransportReferenceV2, resolveNistTransportReferencesV2 } from '../packages/thermoelectric/src/nist-seebeck-reference-v2.ts';

const hash = async text => createHash('sha256').update(text, 'utf8').digest('hex');
const id = 'project:nist-v2';
const generated = generateNativeContracts();
const temp = mkdtempSync(path.join(tmpdir(), 'crystal-nist-v2-'));
const file = path.join(temp, 'validators.mjs');
writeFileSync(file, generated['packages/contracts/generated/validators.mjs'], { flag: 'wx' });
after(() => { unlinkSync(file); rmdirSync(temp); });
const { validateNistSeebeckReferenceV2: validate } = await import(pathToFileURL(file).href);

test('generated contract and all printed source rows retain exact SI conversion and flags', async () => {
  const record = await sealNistTransportReferenceV2(id, hash);
  assert.equal(validate(record), true, JSON.stringify(validate.errors));
  assert.equal(record.documentary.material.artifactCount, 10);
  assert.equal(record.documentary.material.measurementDatasetCount, 15);
  assert.equal(record.documentary.material.direction, null);
  assert.equal(record.documentary.certification.expires, '2031-09-01');
  const rows = record.documentary.rows, samples = record.canonical.samples;
  assert.equal(rows.length, 32); assert.equal(samples.length, 32);
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i], s = samples[i];
    assert.equal(r.length, 7); assert.equal(s.temperatureK, Number(r[0]));
    for (const [field, col] of [['seebeckVPerK',1],['typeAVPerK',2],['typeBVPerK',3],['combinedVPerK',4],['expandedVPerK',5]]) {
      assert.ok(Math.abs(s[field] - Number(r[col]) / 1000000) <= 1e-18);
    }
    assert.equal(s.coefficientOfVariation, Number(r[6])); assert.equal(s.coverageFactor, 2);
  }
  assert.deepEqual(samples.find(s => s.temperatureK === 240.52).flags, ['PRINTED_UNCERTAINTY_INCONSISTENCY']);
  assert.deepEqual(samples.at(-1).flags, ['OUTSIDE_NOMINAL_TITLE_RANGE']);
  assert.equal(rows.find(r => r[0] === '240.52')[4], '3.03');
  assert.equal(rows.find(r => r[0] === '240.52')[5], '6.59');
});

test('source, project, units, resealing and token identity fail closed', async () => {
  const record = await sealNistTransportReferenceV2(id, hash);
  assert.equal(await verifyNistTransportReferenceV2(record, 'project:other', hash), false);
  for (const change of [r => r.canonical.unit = 'uV/K', r => r.documentary.material.direction = 'unknown',
    r => r.documentary.source.pdfSHA256 = '0'.repeat(64), r => r.canonical.samples[0].expandedVPerK = 0]) {
    const bad = structuredClone(record); change(bad);
    const { bindingSHA256: _, ...body } = bad; bad.bindingSHA256 = await hash(canonicalPackJson(body));
    assert.equal(await verifyNistTransportReferenceV2(bad, id, hash), false);
  }
  const authority = new NativeNistTransportReferenceAuthorityV2(hash);
  const token = await authority.admit(record, id);
  const read = authority.inspect(token, 240.52); assert.equal(read.status, 'known');
  read.reference.canonical.samples[0].temperatureK = 0;
  assert.equal(authority.inspect(token, 10.09).status, 'known');
  assert.equal(authority.inspect(token, 240.521).status, 'unknown');
  assert.throws(() => authority.inspect({ ...token }, 10.09));
  assert.throws(() => new NativeNistTransportReferenceAuthorityV2(hash).inspect(token, 10.09));
  const v1 = new NativeThermoelectricAuthority([], hash);
  assert.throws(() => calculateMatchedThermoelectric(v1, [token, token], { temperature: { value: 10.09, unit: 'K' } }));
  assert.equal((await resolveNistTransportReferencesV2([record, record], id, hash)).issues.length, 1);
});

test('V2 reference survives actual project export, import and readback', async () => {
  const store = () => createOwnedProjectStore(new MemoryProjectBackend(), { hash, timestamp: () => '2026-12-19T00:00:00.000Z' });
  const source = '// inert test document', inputs = { productSpec: {}, conditions: {}, economics: {}, constraints: {} };
  const document = { source: { documentId: 'document:nist-test', revision: 1, source, hash: await hash(source) },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1', schemaHash: ownedProjectSchemaPins.JsonRecord,
      inputs, hash: await hash(JSON.stringify(inputs)) }, packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const original = store(); const session = await WorkbenchProjectSession.open(original, id, 'NIST V2 test', document);
  const record = await sealNistTransportReferenceV2(id, hash);
  await session.appendAuthoredRecords(session.state.project.revision, [record]);
  const destination = store(); await destination.import(await original.export(id), id);
  const reopened = await WorkbenchProjectSession.open(destination, id, 'Unused', document);
  const resolved = await resolveNistTransportReferencesV2(reopened.document.authoredRecords, id, hash);
  assert.deepEqual(resolved.issues, []); assert.deepEqual(resolved.references, [record]);
  assert.deepEqual(resolved.references[0].documentary.caveats, record.documentary.caveats);
});
