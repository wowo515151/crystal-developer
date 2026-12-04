import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { gunzipSync } from 'node:zlib';
import { loadOrbitalLibrary, loadOrbitalField } from '../dataviewer/orbitals/library.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
const cube = 'Original test field\nScalar amplitude\n1 0 0 0\n2 1 0 0\n2 0 1 0\n2 0 0 1\n1 1 0 0 0\n-1 1 -2 2 -3 3 -4 4\n';
const bytes = Buffer.from(cube);
const compressed = gzipSync(bytes);
const geometry = '1\nOriginal test atom\nH 0 0 0\n';
function reference(id) {
  const field = { id: 'mo1', quantity: 'orbital', file: 'data/test/mo1.cube.gz', compression: 'gzip',
    bytes: compressed.length, sha256: digest(compressed), textBytes: bytes.length, textSHA256: digest(bytes),
    units: 'bohr^(-3/2)', grid: { size: [2, 2, 2], originBohr: [0, 0, 0], axesBohr: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] } };
  const dataset = { id, geometry: { format: 'xyz', data: geometry, units: 'angstrom', sha256: digest(geometry) }, fields: [field] };
  return { dataset, field };
}
const fetchVolume = async () => new Response(compressed);

test('gzip orbital fields preserve signed values and verify compressed and decoded identities', async () => {
  const { dataset, field } = reference('verified-reference');
  const manifest = await loadOrbitalLibrary({ fetchImpl: async () => new Response(JSON.stringify({ schema: 1, datasets: [dataset] })) });
  assert.equal(manifest.datasets[0].id, dataset.id);
  const loaded = await loadOrbitalField(dataset, field, { fetchImpl: fetchVolume });
  assert.deepEqual(Array.from(loaded.grid.values), [-1, 1, -2, 2, -3, 3, -4, 4]);
  assert.equal(loaded.grid.atoms[0].atomicNumber, 1);
  assert.ok(Math.abs(loaded.grid.axes[0][0] - 0.529177210903) < 1e-12);
});

test('corrupted compressed files and incorrect decoded identities are rejected', async () => {
  for (const property of ['sha256', 'textSHA256']) {
    const { dataset, field } = reference('bad-' + property.toLowerCase());
    field[property] = '0'.repeat(64);
    await assert.rejects(loadOrbitalField(dataset, field, { fetchImpl: fetchVolume }), /integrity check failed/i);
  }
});

test('scalar grids cannot silently change their declared frame or dimensions', async () => {
  for (const [name, change] of [['size', f => { f.grid.size[0] = 3; }], ['origin', f => { f.grid.originBohr[0] = 1; }], ['axes', f => { f.grid.axesBohr[1][1] = 2; }]]) {
    const { dataset, field } = reference('wrong-' + name);
    change(field);
    await assert.rejects(loadOrbitalField(dataset, field, { fetchImpl: fetchVolume }), /does not match|do not match/i);
  }
});

test('manifest streaming stops at its byte cap and rejects paths escaping the field library', async () => {
  let cancelled = false;
  const stream = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(1_000_001)); }, cancel() { cancelled = true; } });
  await assert.rejects(loadOrbitalLibrary({ fetchImpl: async () => new Response(stream) }), /limit|exceed/i);
  assert.equal(cancelled, true);
  const { dataset, field } = reference('unsafe-path'); field.file = '../outside.cube.gz';
  await assert.rejects(loadOrbitalLibrary({ fetchImpl: async () => new Response(JSON.stringify({ schema: 1, datasets: [dataset] })) }), /path/i);
});

test('stored Gaussian fields evaluate the selected source MO from a verified same-origin coefficient asset', async () => {
  const payload = {
    schema: 'crystal-developer.stored-gaussian-sp-mo.v1',
    source: { provider: 'ioChem-BD PubChemDFT', itemId: 'fixture-1', outputSHA256: 'a'.repeat(64),
      basis: 'fixture S/P', geometryBinding: 'Input orientation fixture', coefficientPrecision: 'printed to 5 decimals' },
    coordinateUnits: 'angstrom', basisFunctions: 4,
    atoms: [{ atomicNumber: 1, positionAngstrom: [0, 0, 0] }],
    aoLabels: ['1:1S', '1:2PX', '1:2PY', '1:2PZ'],
    shells: [
      { atomIndex: 0, angular: 'S', aoIndices: [0], primitives: [{ exponent: 1, coefficient: 1 }] },
      { atomIndex: 0, angular: 'P', aoIndices: [1, 2, 3], primitives: [{ exponent: 0.5, coefficient: 1 }] },
    ],
    molecularOrbitals: [
      { sourceIndex: 1, occupancyMarker: 'O', eigenvalueSourceUnits: -0.5, coefficients: [1, 0, 0, 0] },
      { sourceIndex: 2, occupancyMarker: 'V', eigenvalueSourceUnits: 0.1, coefficients: [0, 1, 0, 0] },
    ],
  };
  const raw = Buffer.from(JSON.stringify(payload)); const packed = gzipSync(raw);
  const field = { id: 'mo-2', label: 'MO 2', quantity: 'orbital', file: 'data/test/stored.json.gz', compression: 'gzip',
    bytes: packed.length, sha256: digest(packed), textBytes: raw.length, textSHA256: digest(raw), units: 'bohr^-3/2',
    evaluator: { type: 'stored-gaussian-sp-mo', sourceIndex: 2, sourceItemId: 'fixture-1', sourceOutputSHA256: 'a'.repeat(64),
      gridPolicy: { spacingBohr: 0.65, marginBohr: 2, maxDimension: 12, maxVoxels: 1_728 } } };
  const dataset = { id: 'stored-fixture', name: 'Stored coefficient fixture', source: { itemId: 'fixture-1' },
    geometry: { format: 'xyz', data: geometry, units: 'angstrom' }, fields: [field] };
  const fetched = [];
  const loaded = await loadOrbitalField(dataset, field, { fetchImpl: async url => { fetched.push(String(url)); return new Response(packed); } });
  assert.deepEqual(fetched, ['https://localhost/dataviewer/orbitals/data/test/stored.json.gz']);
  assert.equal(loaded.format, 'cube');
  assert.equal(loaded.grid.atoms[0].atomicNumber, 1);
  assert.ok(loaded.grid.values.some(value => value < 0));
  assert.ok(loaded.grid.values.some(value => value > 0));
  assert.ok(loaded.text.includes('Stored coefficient fixture · source MO 2'));
});

test('stored CAFES-QM9 fields load from the attributed same-frame QH9 asset', async () => {
  const packed = Buffer.from(await (await import('node:fs/promises')).readFile(
    new URL('../electronic-pipeline/fixtures/cafes-qm9/qm9_000001-frame-000217.json.gz', import.meta.url)));
  const raw = gunzipSync(packed); const payload = JSON.parse(raw.toString('utf8'));
  const symbols = ['', 'H','He','Li','Be','B','C','N','O','F'];
  const geometryData = [String(payload.atoms.length), `CAFES ${payload.source.sampleId}`,
    ...payload.atoms.map(atom => `${symbols[atom.atomicNumber]} ${atom.positionAngstrom.join(' ')}`), ''].join('\n');
  const geometrySHA = digest(Buffer.from(geometryData));
  const common = { file: 'data/cafes-qm9/qm9_000001-frame-000217.json.gz', compression: 'gzip',
    bytes: packed.length, sha256: digest(packed), textBytes: raw.length, textSHA256: digest(raw) };
  const gridPolicy = { spacingBohr: 0.8, marginBohr: 2, maxDimension: 12, maxVoxels: 1_728 };
  const fields = [
    { ...common, id: 'rhf-mo-5', label: 'Source RHF spatial MO 5', quantity: 'orbital', units: 'bohr^-3/2',
      sourceOccupation: 2, sourceEigenvalue: payload.molecularOrbitals[4].energyHartree, sourceEnergyUnits: 'Hartree',
      evaluator: { type: 'stored-qh9-rhf-mo', sourceIndex: 5, sourceItemId: payload.source.moleculeId,
        sourceSampleId: payload.source.sampleId, sourceShardSHA256: payload.source.shardSHA256,
        geometryFrameSHA256: payload.source.geometryFrameSHA256, aoConvention: 'qh9', gridPolicy } },
    { ...common, id: 'ccsd-density', label: 'Source spin-summed unrelaxed CCSD electron density', quantity: 'electron-density',
      units: 'electron/bohr^3', unitsBasis: 'Source spin-summed unrelaxed CCSD 1-RDM; evaluated as φᵀDφ with no added spin factor.',
      evaluator: { type: 'stored-qh9-ccsd-density', sourceItemId: payload.source.moleculeId,
        sourceSampleId: payload.source.sampleId, sourceShardSHA256: payload.source.shardSHA256,
        geometryFrameSHA256: payload.source.geometryFrameSHA256, aoConvention: 'qh9', gridPolicy } },
  ];
  const dataset = { id: 'cafes-qm9-000001-frame-000217', providerId: 'cafes-qm9-spatial',
    formula: 'CH4', source: { id: payload.source.moleculeId, moleculeId: payload.source.moleculeId,
      sampleId: payload.source.sampleId, recordId: payload.source.recordId, shardSHA256: payload.source.shardSHA256 },
    geometry: { format: 'xyz', data: geometryData, units: 'angstrom', sampleId: payload.source.sampleId,
      frameSHA256: payload.source.geometryFrameSHA256, sha256: geometrySHA }, fields };
  const manifest = await loadOrbitalLibrary({ fetchImpl: async () => new Response(JSON.stringify({ schema: 1, datasets: [dataset] })) });
  assert.equal(manifest.datasets[0].id, dataset.id);
  for (const field of fields) {
    const loaded = await loadOrbitalField(dataset, field, { fetchImpl: async () => new Response(packed) });
    assert.equal(loaded.format, 'cube');
    assert.equal(loaded.grid.atoms.length, payload.atoms.length);
    assert.equal(loaded.grid.voxelCount, loaded.grid.values.length);
    assert.equal(field.evaluator.sourceSampleId, dataset.geometry.sampleId);
    if (field.quantity === 'orbital') {
      assert.ok(loaded.grid.values.some(value => value < 0) && loaded.grid.values.some(value => value > 0));
      assert.equal(field.units, 'bohr^-3/2');
      assert.match(loaded.text, /signed amplitude in bohr\^-3\/2/iu);
    } else {
      assert.ok(loaded.grid.values.every(value => value >= 0));
      assert.equal(field.units, 'electron/bohr^3');
      assert.match(loaded.text, /no extra spin factor/iu);
    }
  }
});
