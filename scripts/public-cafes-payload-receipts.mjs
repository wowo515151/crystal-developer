import assert from 'node:assert/strict';

// CAFES orbitals share a compressed payload per dataset, rather than one file
// per field. Bind each emitted file to the retained source sample and stage row.
export function publicCafesPayloadReceipts(manifest, catalogue, report, files) {
  const record = 'https://zenodo.org/records/23068308';
  const doi = '10.5281/zenodo.23068308';
  for (const source of [catalogue, report]) {
    assert.equal(source.record, record);
    assert.equal(source.doi, doi);
    assert.equal(source.license, 'CC BY 4.0');
  }
  assert.equal(catalogue.shardSHA256, report.shardSHA256);
  assert.equal(report.shardSHA256, '235936b82a65f8b7f6ae3baa9f563b9e1e7100f59bdbbd47171be5e40f844bb8');
  const samples = catalogue.samples.filter(sample => sample.status === 'retained');
  const datasets = manifest.datasets.filter(dataset => dataset.providerId === 'cafes-qm9-spatial');
  assert.equal(samples.length, 100);
  assert.equal(report.payloads.length, 100);
  assert.equal(datasets.length, 100);
  const rows = new Map(report.payloads.map(row => [row.sampleId, row]));
  const datasetById = new Map(datasets.map(dataset => [dataset.id, dataset]));
  const fileByPath = new Map(files.map(file => [file.path, file]));
  assert.equal(rows.size, 100);
  assert.equal(datasetById.size, 100);
  assert.equal(fileByPath.size, files.length);
  const receipts = [];
  const seen = new Set();
  for (const sample of samples) {
    const match = /^(qm9_\d{6}):(frame-\d{6})$/u.exec(sample.sample_id);
    assert.ok(match && sample.molecule_id === match[1] && !seen.has(sample.sample_id));
    seen.add(sample.sample_id);
    const name = `${match[1]}__${match[2]}.json.gz`;
    assert.equal(sample.artifact, `samples/${name}`);
    const row = rows.get(sample.sample_id);
    assert.ok(row);
    assert.equal(row.moleculeId, match[1]);
    assert.equal(row.artifact, `payloads/${name}`);
    assert.match(row.gzipSHA256, /^[a-f0-9]{64}$/u);
    assert.ok(Number.isSafeInteger(row.gzipBytes) && row.gzipBytes > 0);
    const dataset = datasetById.get(`cafes-${match[1]}-${match[2]}`);
    assert.ok(dataset);
    assert.equal(dataset.cafesSource?.sampleId, sample.sample_id);
    assert.equal(dataset.cafesSource?.sourceSampleRawSHA256, sample.raw_json_sha256);
    assert.equal(dataset.cafesSource?.shardSHA256, report.shardSHA256);
    assert.equal(dataset.fieldDefaults?.file, `data/cafes-qm9/${name}`);
    assert.equal(dataset.fieldDefaults?.bytes, row.gzipBytes);
    assert.equal(dataset.fieldDefaults?.sha256, row.gzipSHA256);
    assert.equal(dataset.fieldDefaults?.geometryFrameSHA256, row.geometryFrameSHA256);
    const relative = `dataviewer/orbitals/data/cafes-qm9/${name}`;
    const file = fileByPath.get(relative);
    assert.ok(file, `missing CAFES payload: ${relative}`);
    assert.equal(file.bytes, row.gzipBytes);
    assert.equal(file.sha256, row.gzipSHA256);
    receipts.push({ path: relative, bytes: row.gzipBytes, sha256: row.gzipSHA256 });
  }
  const emitted = files.filter(file => file.path.startsWith('dataviewer/orbitals/data/cafes-qm9/'));
  assert.equal(emitted.length, receipts.length, 'unexpected CAFES payload');
  return receipts;
}
