import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const root = 'electronic-pipeline/fixtures/cafes-qm9/catalogue/';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const fixed = [
  { sampleId: 'qm9_000003:frame-000322', artifact: 'samples/qm9_000003__frame-000322.json.gz',
    gzipBytes: 16220, gzipSHA256: '6742cde36dcc61e07235db4d1a2262c9a97790e5992a0da9d47cca9c794bb102',
    rawBytes: 44149, rawSHA256: 'b28537c2aead2547f2b79caa680b05bfa3f545a356bddbb9078604264e346117', nmo: 24 },
  { sampleId: 'qm9_000230:frame-000209', artifact: 'samples/qm9_000230__frame-000209.json.gz',
    gzipBytes: 556385, gzipSHA256: '7343b1f052a704c364c4ee4208e713ccaf6c0b695b22be9de8a5d6cd0b501ac2',
    rawBytes: 1346458, rawSHA256: 'e49bec6445c4b8b743fcba91d814baf33a20adb9c6a6ab819827b9017c66dcf4', nmo: 144 }
];

test('hosted orbital table consumers have exact sparse, identity-matched source inputs', () => {
  const workflow = readFileSync('.github/workflows/cafes-catalogue-workbench-browser.yml', 'utf8');
  const verifier = readFileSync('scripts/verify-cafes-catalogue-workbench-browser.mjs', 'utf8');
  const report = JSON.parse(readFileSync(root + 'stage-report.json', 'utf8'));
  const catalogue = JSON.parse(readFileSync(root + 'catalogue.json', 'utf8'));
  assert.match(workflow, /cafes-catalogue-workbench-browser-closure\.test\.mjs/);
  assert.match(workflow, /--test tests\/cafes-catalogue-workbench-browser-closure\.test\.mjs/);
  assert.match(verifier, /nativeLevels\.rows\.map\(row=>/);
  assert.match(verifier, /isDeepStrictEqual\(nativeRows, expectedRows\)/);

  for (const pin of fixed) {
    assert.ok(workflow.includes(pin.artifact));
    assert.ok(workflow.includes(pin.gzipSHA256));
    assert.ok(workflow.includes(pin.rawSHA256));
    const matches = catalogue.samples.filter(row => row.sample_id === pin.sampleId);
    assert.equal(matches.length, 1);
    const row = matches[0];
    assert.equal(row.status, 'retained');
    assert.equal(row.artifact, pin.artifact);
    assert.equal(row.gzip_bytes, pin.gzipBytes);
    assert.equal(row.gzip_sha256, pin.gzipSHA256);
    assert.equal(row.raw_json_bytes, pin.rawBytes);
    assert.equal(row.raw_json_sha256, pin.rawSHA256);
    assert.equal(row.nmo, pin.nmo);

    const bytes = readFileSync(root + pin.artifact);
    assert.equal(bytes.length, pin.gzipBytes);
    assert.equal(sha(bytes), pin.gzipSHA256);
    const rawBytes = gunzipSync(bytes, { maxOutputLength: 6 * 1024 * 1024 });
    assert.equal(rawBytes.length, pin.rawBytes);
    assert.equal(sha(rawBytes), pin.rawSHA256);
    const source = JSON.parse(rawBytes);
    assert.equal(source.sample_id, pin.sampleId);
    assert.equal(source.nmo, pin.nmo);

    const browser = report.payloads.find(item => item.sampleId === pin.sampleId);
    assert.ok(browser);
    const browserBytes = gunzipSync(readFileSync(root + browser.artifact), { maxOutputLength: 6 * 1024 * 1024 });
    const expectedRows = JSON.parse(browserBytes).molecularOrbitals.map(item =>
      [item.sourceIndex, item.energyHartree ?? 'unknown', item.sourceOccupation ?? 'unknown'].join(' · '));
    const sourceRows = source.epsilon_HF_Hartree.map((energyHartree, index) =>
      [index + 1, energyHartree ?? 'unknown', source.mo_occ_source_values[index] ?? 'unknown'].join(' · '));
    assert.deepEqual(sourceRows, expectedRows);
  }
});
