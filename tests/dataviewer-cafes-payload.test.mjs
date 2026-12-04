import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { buildCafesSpatialPayload } from '../scripts/cafes-spatial-payload.mjs';
import { expandCompactQh9Fields } from '../dataviewer/orbitals/library.mjs';

const fixturePath = new URL('../electronic-pipeline/fixtures/cafes-qm9/qm9_000001-frame-000217.json.gz', import.meta.url);
const expected = JSON.parse(gunzipSync(readFileSync(fixturePath), { maxOutputLength: 2 * 1024 * 1024 }).toString('utf8'));

function sourceRecord(payload) {
  const ccsd = {
    ao_convention: 'qh9', reference: 'rhf', basis_name: payload.basisName,
    resolved_basis_definition: payload.basisDefinition, ao_labels: payload.aoLabels,
    artifact_sha256: payload.source.ccsdArraySHA256, electron_count: payload.source.electronCount,
    charge: payload.source.charge, spin: payload.source.sourceSpin,
    orbital_energy_unit: 'Hartree', nao: payload.basisFunctions, nmo: payload.molecularOrbitals.length,
    density_convention: 'spin-summed unrelaxed CCSD 1-RDM, includes reference; no orbital response',
  };
  return {
    molecule_id: payload.source.moleculeId, sample_id: payload.source.sampleId, formula: payload.formula,
    natom: payload.atoms.length, nao: payload.basisFunctions, nmo: payload.molecularOrbitals.length,
    coordinates_angstrom: payload.atoms.map(atom => atom.positionAngstrom),
    atomic_numbers: payload.atoms.map(atom => atom.atomicNumber),
    C_HF_AO_rows_MO_columns: Array.from({ length: payload.basisFunctions }, (_, ao) => payload.molecularOrbitals.map(mo => mo.coefficients[ao])),
    epsilon_HF_Hartree: payload.molecularOrbitals.map(mo => mo.energyHartree),
    mo_occ_source_values: payload.molecularOrbitals.map(mo => mo.sourceOccupation),
    D_CCSD_spin_summed_unrelaxed: payload.densityMatrixCCSD,
    ao_source_indices: payload.aoSourceIndices, ao_phase_signs: payload.aoPhaseSigns,
    basis_metadata: { raw_basis_metadata_json: JSON.stringify({ ccsd }) },
    source: { record_id: payload.source.recordId, dataset_license: payload.source.license, shard_sha256: payload.source.shardSHA256 },
  };
}

test('stored CAFES extraction rows normalize to the validated source frame, basis, orbitals, and density payload', () => {
  const normalized = buildCafesSpatialPayload(sourceRecord(expected)).payload;
  assert.equal(normalized.source.geometryFrameSHA256, expected.source.geometryFrameSHA256);
  assert.equal(normalized.formula, expected.formula);
  assert.deepEqual(normalized.atoms, expected.atoms);
  assert.deepEqual(normalized.aoLabels, expected.aoLabels);
  assert.deepEqual(normalized.shells, expected.shells);
  assert.deepEqual(normalized.molecularOrbitals, expected.molecularOrbitals);
  assert.deepEqual(normalized.densityMatrixCCSD, expected.densityMatrixCCSD);
});

test('stored CAFES normalization rejects AO center swaps and ragged source density matrices', () => {
  const swapped = sourceRecord(expected);
  const labels = JSON.parse(swapped.basis_metadata.raw_basis_metadata_json);
  labels.ccsd.ao_labels[0] = '1:C:1s';
  swapped.basis_metadata.raw_basis_metadata_json = JSON.stringify(labels);
  assert.throws(() => buildCafesSpatialPayload(swapped), /wrong atom center or element/u);
  const ragged = sourceRecord(expected);
  ragged.D_CCSD_spin_summed_unrelaxed[0] = [0];
  assert.throws(() => buildCafesSpatialPayload(ragged), /density matrix dimensions/u);
});

test('compact per-dataset QH9 field rows expand to complete bound MO and density controls', () => {
  const gridPolicy = { spacingBohr: 0.45, marginBohr: 4.2, maxDimension: 36, maxVoxels: 35_000 };
  const manifest = { cafesSpatialDefaults: { fields: {
    gridPolicy,
    evaluator: { type: 'stored-qh9-rhf-mo', aoConvention: 'qh9' },
  } }, datasets: [{ id: 'cafes-test', fields: [[5, 2, -0.7], [6, 0, 0.2], 'density'], fieldDefaults: {
    file: 'data/cafes-qm9/sample.json.gz', compression: 'gzip', bytes: 80, sha256: 'a'.repeat(64), textBytes: 200,
    textSHA256: 'b'.repeat(64), geometryFrameSHA256: 'c'.repeat(64), sourceSpinInfo: 'source spatial orbitals',
    moUnitsBasis: 'source basis', densityUnitsBasis: 'source density',
    evaluator: { sourceItemId: 'qm9_000001', sourceSampleId: 'qm9_000001:frame-000217',
      sourceShardSHA256: 'd'.repeat(64), geometryFrameSHA256: 'c'.repeat(64) },
  } }] };
  expandCompactQh9Fields(manifest);
  const [occupied, virtual, density] = manifest.datasets[0].fields;
  assert.equal(occupied.id, 'rhf-mo-5');
  assert.equal(occupied.sourceOccupation, 2);
  assert.equal(occupied.evaluator.sourceIndex, 5);
  assert.equal(occupied.evaluator.type, 'stored-qh9-rhf-mo');
  assert.deepEqual(occupied.evaluator.gridPolicy, gridPolicy);
  assert.equal(virtual.id, 'rhf-mo-6');
  assert.equal(virtual.sourceOccupation, 0);
  assert.equal(virtual.sourceEigenvalue, 0.2);
  assert.equal(density.quantity, 'electron-density');
  assert.equal(density.evaluator.type, 'stored-qh9-ccsd-density');
  assert.deepEqual(density.evaluator.gridPolicy, gridPolicy);
  assert.equal(density.probabilityAllowed, false);
  assert.equal(Object.hasOwn(manifest.datasets[0], 'fieldDefaults'), false);
  assert.throws(() => expandCompactQh9Fields({ datasets: [{ id: 'bad', fields: [[0, 2, 0]], fieldDefaults: { evaluator: { type: 'stored-qh9-rhf-mo' } } }] }), /compact RHF MO row/u);
});
