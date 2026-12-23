import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { validateCafesSpatialCatalogue } from '../dataviewer/clients/cafes-spatial-catalogue.mjs';
import { assertPublicElectronicInventory } from './public-electronic-rights-projection.mjs';

const RECORD = 'https://zenodo.org/records/23068308';
const DOI = '10.5281/zenodo.23068308';
const LICENSE = 'CC BY 4.0';
const SHARD = 'dataset_part_01_of_05.h5';
const SHARD_SHA = '235936b82a65f8b7f6ae3baa9f563b9e1e7100f59bdbbd47171be5e40f844bb8';
const MAX_MANIFEST_BYTES = 1_000_000;
const MAX_PAYLOAD_BYTES = 6 * 1024 * 1024;
const MAX_SOURCE_SAMPLE_COUNT = 100;
const MAX_TOTAL_ASSET_BYTES = 100_000_000;
const BOHR_ANGSTROM = 0.529177210903;
const SYMBOLS = ['', 'H','He','Li','Be','B','C','N','O','F','Ne','Na','Mg','Al','Si','P','S','Cl','Ar','K','Ca','Sc','Ti','V','Cr','Mn','Fe','Co','Ni','Cu','Zn','Ga','Ge','As','Se','Br','Kr','Rb','Sr','Y','Zr','Nb','Mo','Tc','Ru','Rh','Pd','Ag','Cd','In','Sn','Sb','Te','I','Xe','Cs','Ba','La','Ce','Pr','Nd','Pm','Sm','Eu','Gd','Tb','Dy','Ho','Er','Tm','Yb','Lu','Hf','Ta','W','Re','Os','Ir','Pt','Au','Hg','Tl','Pb','Bi','Po','At','Rn','Fr','Ra','Ac','Th','Pa','U','Np','Pu','Am','Cm','Bk','Cf','Es','Fm','Md','No','Lr','Rf','Db','Sg','Bh','Hs','Mt','Ds','Rg','Cn','Nh','Fl','Mc','Lv','Ts','Og'];
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function regularFile(file, limit) {
  const stat = lstatSync(file);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1 && stat.size > 0 && stat.size <= limit,
    `${path.basename(file)} must be a bounded ordinary file.`);
  return readFileSync(file);
}

function geometryText(payload) {
  assert.ok(Array.isArray(payload.atoms) && payload.atoms.length > 0 && payload.atoms.length <= 100);
  const rows = payload.atoms.map(atom => {
    assert.ok(Number.isSafeInteger(atom.atomicNumber) && SYMBOLS[atom.atomicNumber]);
    assert.ok(Array.isArray(atom.positionAngstrom) && atom.positionAngstrom.length === 3 && atom.positionAngstrom.every(Number.isFinite));
    return `${SYMBOLS[atom.atomicNumber]} ${atom.positionAngstrom.map(value => Number(value).toFixed(12)).join(' ')}`;
  });
  return [String(rows.length), `CAFES-QM9 ${payload.source.sampleId}; source HF/CCSD frame in angstroms; source geometry, no PubChem substitution`, ...rows, ''].join('\n');
}

function gridPolicy() { return { spacingBohr: 0.45, marginBohr: 4.2, maxDimension: 36, maxVoxels: 35_000 }; }

function compactDataset(payload, sample, payloadRelPath, compressed, raw) {
  const geometryData = geometryText(payload);
  const geometrySHA = sha256(Buffer.from(geometryData, 'utf8'));
  assert.equal(sample.sample_id, payload.source.sampleId);
  assert.equal(sample.molecule_id, payload.source.moleculeId);
  assert.equal(sample.formula, payload.formula);
  assert.equal(sample.status, 'retained');
  assert.equal(payload.source.recordId, '23068308');
  assert.equal(payload.source.doi, DOI);
  assert.equal(payload.source.license, LICENSE);
  assert.equal(payload.source.shardSHA256, SHARD_SHA);
  assert.equal(payload.source.geometryFrameSHA256, sample.payloadGeometryFrameSHA256);
  assert.equal(payload.source.sampleId, sample.sample_id);
  assert.equal(payload.source.moleculeId, sample.molecule_id);
  assert.equal(payload.sourceIntegrity.sourceSampleRawSHA256, sample.raw_json_sha256);
  assert.ok(payload.molecularOrbitals.length > 0 && payload.molecularOrbitals.length <= 256);
  assert.equal(payload.molecularOrbitals.length, payload.basisFunctions);
  const sharedGrid = gridPolicy();
  const defaults = {
    file: payloadRelPath, compression: 'gzip', bytes: compressed.length, sha256: sha256(compressed),
    textBytes: raw.length, textSHA256: sha256(raw), geometryFrameSHA256: payload.source.geometryFrameSHA256,
    sourceSpinInfo: payload.source.spinSemantics,
    evaluator: { sourceItemId: payload.source.moleculeId,
      sourceSampleId: payload.source.sampleId, sourceShardSHA256: payload.source.shardSHA256,
      geometryFrameSHA256: payload.source.geometryFrameSHA256 },
  };
  const fields = payload.molecularOrbitals.map(orbital => [orbital.sourceIndex, orbital.sourceOccupation, orbital.energyHartree]);
  fields.push('density');
  const source = payload.source;
  return {
    id: `cafes-${source.moleculeId}-${source.sampleId.split(':')[1]}`,
    providerId: 'cafes-qm9-spatial', name: `CAFES-QM9 ${source.moleculeId} · ${source.sampleId}`,
    formula: payload.formula, formulaCounts: payload.atoms.reduce((counts, atom) => {
      const element = SYMBOLS[atom.atomicNumber]; counts[element] = (counts[element] || 0) + 1; return counts;
    }, {}), kind: 'molecule',
    cafesSource: { id: source.moleculeId, moleculeId: source.moleculeId, sampleId: source.sampleId,
      recordId: source.recordId, shard: source.shardFile, shardSHA256: source.shardSHA256,
      basis: source.basisName, reference: source.referenceMethod, charge: source.charge,
      sourceSpin: source.sourceSpin, electronCount: source.electronCount, spinSemantics: source.spinSemantics,
      sourceSampleRawSHA256: payload.sourceIntegrity.sourceSampleRawSHA256 },
    geometry: { format: 'xyz', data: geometryData, units: 'angstrom', sha256: geometrySHA,
      sampleId: source.sampleId, frameSHA256: source.geometryFrameSHA256, sourceFrame: source.sampleId,
      description: source.geometryBinding },
    cafesProvenance: { sourceSampleId: source.sampleId, sourceShardSHA256: source.shardSHA256, sourceCCSDArraySHA256: source.ccsdArraySHA256,
      sourceGeometryFrameSHA256: source.geometryFrameSHA256, sourceAOConvention: payload.aoConvention,
      sourceAOCount: payload.basisFunctions, sourceMOCount: payload.molecularOrbitals.length,
      sourceDensityConvention: payload.densityConvention },
    fieldDefaults: defaults, fields,
  };
}

/** Merge validated local CAFES data into the acquisition-built orbital library. */
export function buildCafesSpatialLibrary({ orbitalsRoot, evidencePath, stagedCatalogueDir, noticePath, sourceCommit }) {
  const root = path.resolve(orbitalsRoot); const staged = path.resolve(stagedCatalogueDir);
  const manifestPath = path.join(root, 'library.json');
  const manifestBytes = regularFile(manifestPath, MAX_MANIFEST_BYTES);
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  const publicRights = manifest.publicAvailability !== undefined;
  if (publicRights) assertPublicElectronicInventory(manifest);
  assert.ok(Array.isArray(manifest.datasets) && manifest.datasets.length === (publicRights ? 1 : 9), 'Unexpected electronic baseline roster.');
  assert.equal(manifest.datasets.reduce((sum, dataset) => sum + dataset.fields.length, 0), publicRights ? 1 : 32,
    'the cached baseline must preserve its exact 32-field roster before CAFES merging');
  assert.match(sourceCommit || '', /^[a-f0-9]{40}$/iu);
  assert.equal(manifest.sourceCommit, sourceCommit, 'CAFES staging must be merged only into the exact source build commit.');
  assert.equal(manifest.binding?.sha, sourceCommit);
  const sourceCatalogue = JSON.parse(regularFile(path.join(staged, 'catalogue.json'), MAX_MANIFEST_BYTES).toString('utf8'));
  const sourceRows = validateCafesSpatialCatalogue(sourceCatalogue);
  assert.equal(sourceCatalogue.record, RECORD); assert.equal(sourceCatalogue.doi, DOI); assert.equal(sourceCatalogue.license, LICENSE);
  assert.equal(sourceCatalogue.shardKey, SHARD); assert.equal(sourceCatalogue.shardSHA256, SHARD_SHA);
  assert.equal(sourceRows.counts.total, sourceCatalogue.samples.length);
  assert.equal(sourceRows.counts.total, MAX_SOURCE_SAMPLE_COUNT);
  assert.equal(sourceRows.counts.retained, MAX_SOURCE_SAMPLE_COUNT);
  assert.equal(sourceRows.counts.unsupported, 0);
  const noticeBytes = regularFile(noticePath, MAX_MANIFEST_BYTES);
  const noticeText = noticeBytes.toString('utf8');
  assert.match(noticeText, /Tenghui Li/iu); assert.match(noticeText, /Chong Sun/iu);
  assert.match(noticeText, /10\.5281\/zenodo\.23068308/u); assert.match(noticeText, /10\.48550\/arXiv\.2610\.00943/u);
  assert.match(noticeText, /CC BY 4\.0/iu);
  manifest.cafesSpatialDefaults = { license: LICENSE,
    method: 'Source restricted Hartree–Fock (RHF) orbitals in def2-SVP; source spin-summed unrelaxed CCSD 1-RDM for electron density. Orbital energies retain source Hartree units.',
    basisDescription: 'source QH9 AO convention, with resolved S/P/real-spherical-D shells.',
    source: { provider: 'CAFES-QM9 molecular dataset', name: 'CAFES-QM9: A Molecular Dataset with DFT and CCSD Electronic Properties',
      creators: ['Tenghui Li', 'Chong Sun'], version: '1.0.0', url: RECORD, doi: DOI,
      license: LICENSE, licenseScope: 'Source Zenodo record declares CC BY 4.0; attribution, DOI, paper citation, and selected source frames are recorded in CAFES-QM9-NOTICE.txt.',
      notice: 'CAFES-QM9-NOTICE.txt',
      sourceMOOccupationConvention: 'Source mo_occ values retained verbatim; spatial-orbital occupation values are not converted into per-spin labels.' },
    provenance: { kind: 'stored-source-GTO-evaluation-no-solver', sourceUrl: RECORD,
      sourceCoordinates: 'positions_angstrom from the exact selected CAFES frame; separate positions_dft_angstrom is not used.',
      noSolver: true, description: 'The source record supplies RHF MO coefficients, eigenvalues and occupations, resolved basis and same-frame geometry, plus a spin-summed unrelaxed CCSD density matrix. The viewer evaluates these stored functions on a bounded display grid; it does not run a solver or replace source geometry.' },
    references: [RECORD, `https://doi.org/${DOI}`, 'https://arxiv.org/abs/2610.00943',
      'https://doi.org/10.48550/arXiv.2610.00943', 'https://creativecommons.org/licenses/by/4.0/'],
    fields: { compression: 'gzip', probabilityAllowed: true, units: 'bohr^-3/2', sourceEnergyUnits: 'Hartree',
      moUnitsBasis: 'Derived from the exact stored RHF MO coefficient column using each sample’s overlap-normalized def2-SVP QH9 basis; source amplitudes are signed spatial orbitals, with no inferred per-orbital spin labels.',
      densityUnitsBasis: 'Source spin-summed unrelaxed CCSD 1-RDM evaluated as φᵀ D_CCSD φ without an added spin factor. Viewer-selected initial contour is 0.03 electron/bohr^3 for readable display; source values and exports are unchanged.',
      gridPolicy: gridPolicy(), evaluator: { type: 'stored-qh9-rhf-mo', aoConvention: 'qh9' } } };
  const stageReport = JSON.parse(regularFile(path.join(staged, 'stage-report.json'), MAX_MANIFEST_BYTES).toString('utf8'));
  assert.equal(stageReport.record, RECORD); assert.equal(stageReport.doi, DOI); assert.equal(stageReport.license, LICENSE);
  assert.equal(stageReport.shardSHA256, SHARD_SHA); assert.equal(stageReport.retainedSampleCount, sourceRows.counts.retained);
  assert.equal(stageReport.unsupportedSampleCount, sourceRows.counts.unsupported);
  assert.equal(stageReport.distinctRetainedMoleculeCount, sourceRows.counts.retained);
  assert.ok(stageReport.combinedSampleAssetsGzipBytes <= MAX_TOTAL_ASSET_BYTES);
  const payloadMetadata = new Map(stageReport.payloads.map(row => [row.sampleId, row]));
  assert.equal(payloadMetadata.size, sourceRows.counts.retained);
  const stagedSourceRoot = path.join(staged, 'samples');
  const payloadOutputRoot = path.join(root, 'data', 'cafes-qm9');
  const datasets = [];
  let payloadAssetBytes = 0;
  for (const sample of sourceCatalogue.samples) {
    if (sample.status !== 'retained') continue;
    const stagedRow = payloadMetadata.get(sample.sample_id);
    assert.ok(stagedRow, `Normalized source payload metadata is missing for ${sample.sample_id}.`);
    const sourceCompressed = regularFile(path.join(stagedSourceRoot, path.basename(sample.artifact)), MAX_PAYLOAD_BYTES);
    assert.equal(sourceCompressed.length, sample.gzip_bytes);
    assert.equal(sha256(sourceCompressed), sample.gzip_sha256);
    const sourceRaw = gunzipSync(sourceCompressed, { maxOutputLength: MAX_PAYLOAD_BYTES });
    assert.equal(sourceRaw.length, sample.raw_json_bytes); assert.equal(sha256(sourceRaw), sample.raw_json_sha256);
    const fileName = path.basename(stagedRow.artifact);
    assert.match(fileName, /^qm9_\d{6}__frame-\d{6}\.json\.gz$/u);
    const payloadCompressed = regularFile(path.join(staged, 'payloads', fileName), MAX_PAYLOAD_BYTES);
    assert.equal(payloadCompressed.length, stagedRow.gzipBytes); assert.equal(sha256(payloadCompressed), stagedRow.gzipSHA256);
    const payloadRaw = gunzipSync(payloadCompressed, { maxOutputLength: MAX_PAYLOAD_BYTES });
    assert.equal(payloadRaw.length, stagedRow.rawBytes); assert.equal(sha256(payloadRaw), stagedRow.rawSHA256);
    const payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(payloadRaw));
    assert.equal(payload.schema, 'crystal-developer.stored-qh9-spatial-molecular.v1');
    assert.equal(payload.source.sampleId, sample.sample_id);
    const payloadPath = `data/cafes-qm9/${fileName}`;
    mkdirSync(payloadOutputRoot, { recursive: true });
    writeFileSync(path.join(payloadOutputRoot, fileName), payloadCompressed);
    payloadAssetBytes += payloadCompressed.length;
    const normalizedSample = { ...sample, payloadGeometryFrameSHA256: stagedRow.geometryFrameSHA256 };
    datasets.push(compactDataset(payload, normalizedSample, payloadPath, payloadCompressed, payloadRaw));
  }
  assert.ok(payloadAssetBytes <= MAX_TOTAL_ASSET_BYTES, 'Published CAFES coefficient payloads exceed the 100 MB bound.');
  const sourceCatalogueForViewer = { schema: 'cafes-qm9-search-index.v1', record: RECORD, doi: DOI, license: LICENSE,
    sourceRunStatus: stageReport.sourceRunStatus, sourceRunId: stageReport.sourceRunId,
    selectedSampleCount: stageReport.selectedSampleCount, retainedSampleCount: stageReport.retainedSampleCount,
    unsupportedSampleCount: stageReport.unsupportedSampleCount, distinctRetainedFormulaCount: stageReport.distinctRetainedFormulaCount,
    samples: sourceCatalogue.samples.map(sample => {
      if (sample.status !== 'retained') return { sample_id: sample.sample_id, molecule_id: sample.molecule_id,
        status: 'unsupported', reason_code: sample.reason_code, reason: sample.reason };
      const payload = payloadMetadata.get(sample.sample_id);
      assert.ok(payload, `Compact CAFES search index lacks payload metadata for ${sample.sample_id}.`);
      return { sample_id: sample.sample_id, molecule_id: sample.molecule_id, formula: sample.formula, status: 'retained',
        payload_artifact: `data/cafes-qm9/${path.basename(payload.artifact)}`, payload_bytes: payload.gzipBytes,
        payload_sha256: payload.gzipSHA256, source_raw_json_sha256: sample.raw_json_sha256,
        geometry_frame_sha256: payload.geometryFrameSHA256 };
    }) };
  manifest.cafesSpatialCatalogue = sourceCatalogueForViewer;
  manifest.datasets = [...manifest.datasets, ...datasets];
  assert.equal(datasets.length, 100);
  assert.equal(manifest.datasets.length, publicRights ? 101 : 109);
  assert.equal(manifest.datasets.reduce((total, dataset) => total + dataset.fields.length, 0), publicRights ? 9_338 : 9_369);
  if (publicRights) assertPublicElectronicInventory(manifest);
  // This index is read at DataViewer startup; emit compact JSON so a 100-molecule
  // catalogue stays inside the existing one-megabyte startup transfer bound.
  const bytes = Buffer.from(`${JSON.stringify(manifest)}\n`, 'utf8');
  assert.ok(bytes.length <= MAX_MANIFEST_BYTES, `Expanded CAFES library metadata must stay within ${MAX_MANIFEST_BYTES} bytes; got ${bytes.length}.`);
  writeFileSync(manifestPath, bytes);
  writeFileSync(path.join(root, 'CAFES-QM9-NOTICE.txt'), noticeBytes);
  const evidence = JSON.parse(regularFile(evidencePath, 4 * 1024 * 1024).toString('utf8'));
  assert.equal(evidence.state, 'passed');
  assert.equal(evidence.sourceCommit, sourceCommit);
  evidence.acquisitionManifestSHA256 = evidence.manifestSHA256;
  evidence.manifestSHA256 = sha256(bytes);
  evidence.baseDatasetCount = evidence.datasetCount;
  evidence.baseFieldCount = evidence.fieldCount;
  evidence.datasetCount = manifest.datasets.length;
  evidence.fieldCount = manifest.datasets.reduce((total, dataset) => total + dataset.fields.length, 0);
  evidence.cafesSpatial = { record: RECORD, doi: DOI, license: LICENSE, shardKey: SHARD, shardSHA256: SHARD_SHA,
    sourceRunStatus: stageReport.sourceRunStatus, sourceRunId: stageReport.sourceRunId,
    selectedSampleCount: sourceRows.counts.total, retainedSampleCount: sourceRows.counts.retained,
    unsupportedSampleCount: sourceRows.counts.unsupported, distinctFormulaCount: stageReport.distinctRetainedFormulaCount,
    payloadCount: datasets.length, payloadBytes: payloadAssetBytes, noSolver: true };
  writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`);
  return Object.freeze({ datasets: datasets.length, fields: datasets.reduce((sum, dataset) => sum + dataset.fields.length, 0),
    manifestBytes: bytes.length, payloadBytes: payloadAssetBytes, retainedMolecules: sourceRows.counts.retained,
    unsupportedMolecules: sourceRows.counts.unsupported, distinctFormulaCount: stageReport.distinctRetainedFormulaCount });
}

export const CAFES_LIBRARY_LIMITS = Object.freeze({ maxManifestBytes: MAX_MANIFEST_BYTES, maxPayloadBytes: MAX_PAYLOAD_BYTES,
  maxRetainedMolecules: MAX_SOURCE_SAMPLE_COUNT, maxCombinedAssetsBytes: MAX_TOTAL_ASSET_BYTES, bohrAngstrom: BOHR_ANGSTROM });
