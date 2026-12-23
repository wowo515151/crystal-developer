import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { publicCafesPayloadReceipts } from '../scripts/public-cafes-payload-receipts.mjs';

// Exercise the producer's exact source metadata with authored emitted-file
// records. This does not run a solver or acquire any assets.
function fixture() {
  const root = 'electronic-pipeline/fixtures/cafes-qm9/catalogue';
  const read = name => JSON.parse(readFileSync(`${root}/${name}`, 'utf8'));
  const catalogue = read('catalogue.json');
  const report = read('stage-report.json');
  const rows = new Map(report.payloads.map(row => [row.sampleId, row]));
  const datasets = catalogue.samples.filter(sample => sample.status === 'retained').map(sample => {
    const row = rows.get(sample.sample_id);
    const frame = sample.sample_id.split(':')[1];
    return { id: `cafes-${sample.molecule_id}-${frame}`, providerId: 'cafes-qm9-spatial',
      cafesSource: { sampleId: sample.sample_id, sourceSampleRawSHA256: sample.raw_json_sha256,
        shardSHA256: report.shardSHA256 },
      fieldDefaults: { file: `data/cafes-qm9/${sample.artifact.split('/').at(-1)}`, bytes: row.gzipBytes,
        sha256: row.gzipSHA256, geometryFrameSHA256: row.geometryFrameSHA256 } };
  });
  const files = datasets.map(dataset => ({ path: `dataviewer/orbitals/${dataset.fieldDefaults.file}`,
    bytes: dataset.fieldDefaults.bytes, sha256: dataset.fieldDefaults.sha256 }));
  return { manifest: { datasets }, catalogue, report, files };
}

test('all shared CAFES payloads match the exact source and stage receipts', () => {
  const { manifest, catalogue, report, files } = fixture();
  assert.equal(publicCafesPayloadReceipts(manifest, catalogue, report, files).length, 100);
});

test('missing, extra, altered or misbound shared payloads fail closed', () => {
  const { manifest, catalogue, report, files } = fixture();
  const check = (m = manifest, c = catalogue, r = report, f = files) => publicCafesPayloadReceipts(m, c, r, f);
  assert.throws(() => check(undefined, undefined, undefined, files.slice(1)));
  assert.throws(() => check(undefined, undefined, undefined, [...files, { ...files[0], path: `${files[0].path}.extra` }]));
  assert.throws(() => check(undefined, undefined, undefined, [{ ...files[0], sha256: '0'.repeat(64) }, ...files.slice(1)]));
  manifest.datasets[0].fieldDefaults.file = 'data/cafes-qm9/unreviewed.json.gz';
  assert.throws(() => check());
  const fresh = fixture();
  fresh.report.payloads[0].moleculeId = 'qm9_999999';
  assert.throws(() => publicCafesPayloadReceipts(fresh.manifest, fresh.catalogue, fresh.report, fresh.files));
});
