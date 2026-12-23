import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { parseCube } from '../dataviewer/orbitals/volume.mjs';
import { expandCompactQh9Fields } from '../dataviewer/orbitals/library.mjs';
import { validateCafesSpatialCatalogue } from '../dataviewer/clients/cafes-spatial-catalogue.mjs';
import { assertPublicElectronicInventory, PUBLIC_RIGHTS_PROFILE } from './public-electronic-rights-projection.mjs';

const symbols = ['','H','He','Li','Be','B','C','N','O','F','Ne','Na','Mg','Al','Si','P','S','Cl','Ar','K','Ca','Sc','Ti','V','Cr','Mn','Fe','Co','Ni','Cu','Zn','Ga','Ge','As','Se','Br','Kr','Rb','Sr','Y','Zr','Nb','Mo','Tc','Ru','Rh','Pd','Ag','Cd','In','Sn','Sb','Te','I','Xe','Cs','Ba','La','Ce','Pr','Nd','Pm','Sm','Eu','Gd','Tb','Dy','Ho','Er','Tm','Yb','Lu','Hf','Ta','W','Re','Os','Ir','Pt','Au','Hg','Tl','Pb','Bi','Po','At','Rn','Fr','Ra','Ac','Th','Pa','U','Np','Pu','Am','Cm','Bk','Cf','Es','Fm','Md','No','Lr','Rf','Db','Sg','Bh','Hs','Mt','Ds','Rg','Cn','Nh','Fl','Mc','Lv','Ts','Og'];
const sha256 = value => createHash('sha256').update(value).digest('hex');
function safePath(root, relative) {
  assert.match(relative, /^(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+$/u);
  assert.ok(relative.split('/').every(part => part !== '.' && part !== '..'));
  const target = path.resolve(root, relative);
  assert.ok(target.startsWith(root + path.sep));
  const stat = lstatSync(target);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1 && stat.size <= 32 * 1024 * 1024);
  return target;
}
export function validateElectronicPackage({ siteRoot, evidencePath, identity }) {
  const root = path.resolve(siteRoot, 'dataviewer/orbitals');
  const manifestPath = safePath(root, 'library.json');
  const manifestBytes = readFileSync(manifestPath);
  assert.ok(manifestBytes.length <= 1024 * 1024);
  const manifest = expandCompactQh9Fields(JSON.parse(manifestBytes.toString('utf8')));
  assert.equal(manifest.schema, 1);
  const evidence = JSON.parse(readFileSync(evidencePath, 'utf8'));
  assert.equal(evidence.state, 'passed', 'source acquisition must pass before packaging');
  assert.equal(evidence.noSolvers, true, 'this upgrade must acquire data without running solvers');
  assert.equal(evidence.mode, 'reused-verified-published-baseline');
  assert.equal(evidence.providerRequests, 0, 'baseline reuse must not issue upstream provider requests');
  assert.deepEqual(evidence.baseline, { originalSourceCommit: '728871f0e10bc60d63377e19cc2cc7e5a216afb9',
    originalWorkflowRunId: '47320501110', originalManifestSHA256: '6bf935d3aa5736a17918667e472ee3e35fef5da9ce94075640115f25459810dd',
    datasetCount: 9, fieldCount: 32 });
  assert.equal(evidence.manifestSHA256, sha256(manifestBytes));
  for (const [key, value] of Object.entries(identity)) {
    assert.equal(String(manifest[key]), String(value), `source manifest ${key} differs from this workflow`);
    assert.equal(String(evidence[key]), String(value), `acquisition receipt ${key} differs from this workflow`);
  }
  const publicRights = evidence.publicRights !== undefined;
  assert.equal(manifest.publicAvailability !== undefined, publicRights);
  if (publicRights) {
    assert.equal(evidence.publicRights.profile, PUBLIC_RIGHTS_PROFILE);
    assert.deepEqual(evidence.publicRights.withheld, manifest.publicAvailability.withheld);
    assertPublicElectronicInventory(manifest);
  }
  const baselineDatasetCount = publicRights ? 1 : 9;
  const baselineFieldCount = publicRights ? 1 : 32;
  assert.ok(Array.isArray(manifest.datasets) && manifest.datasets.length >= baselineDatasetCount);
  const cafesDatasets = manifest.datasets.filter(dataset => dataset.providerId === 'cafes-qm9-spatial');
  assert.equal(manifest.datasets.length, baselineDatasetCount + cafesDatasets.length, 'no unreviewed electronic datasets may be added beside the named CAFES subset');
  const baselineDatasets = manifest.datasets.filter(dataset => dataset.providerId !== 'cafes-qm9-spatial');
  assert.equal(baselineDatasets.length, baselineDatasetCount);
  assert.equal(baselineDatasets.filter(dataset => dataset.providerId === 'archived-orbital-fields').length, publicRights ? 0 : 7);
  assert.equal(baselineDatasets.filter(dataset => dataset.providerId === 'materials-cloud-electron-density').length, 1);
  assert.equal(baselineDatasets.filter(dataset => dataset.providerId === 'materials-cloud-nio-spin-projectors').length, publicRights ? 0 : 1);
  assert.equal(cafesDatasets.length, 100, 'the published CAFES subset must contain exactly 100 retained source molecules');
  const baselineAssets = new Map((evidence.baselineReuse?.assets || []).map(asset => [asset.path, asset]));
  assert.equal(baselineAssets.size, baselineFieldCount, 'the reused baseline must carry one exact verification row per emitted field asset');
  for (const dataset of baselineDatasets) for (const field of dataset.fields) {
    const asset = baselineAssets.get(field.file);
    assert.ok(asset, `reused baseline field ${field.file} is missing its exact cached-asset verification`);
    assert.equal(asset.datasetId, dataset.id); assert.equal(asset.fieldId, field.id);
    assert.equal(asset.bytes, field.bytes); assert.equal(asset.sha256, field.sha256);
  }
  const cafesIndex = cafesDatasets.length ? validateCafesSpatialCatalogue(manifest.cafesSpatialCatalogue) : null;
  const summary = { datasets: [], fieldCount: 0, signedOrbitalCount: 0, positiveDensityCount: 0, retrievedDatasetCount: 0, archivedDatasetCount: 0,
    storedGaussianDatasetCount: 0, cafesSpatialDatasetCount: 0, cafesSpatialMoleculeCount: 0, noSolvers: true };
  const excludedDatasets = Array.isArray(evidence.excludedDatasets) ? evidence.excludedDatasets : [];
  const excludedAlumina = excludedDatasets.find(item => String(item.formula).replace(/\s+/gu, '') === 'Al2O3');
  assert.ok(excludedAlumina, 'unsupported Al2O3 candidate must remain documented in the acquisition report');
  assert.ok(excludedAlumina.atomicNumberZeroCount > 0 && excludedAlumina.referenceAtomicNumberZeroCount > 0,
    'excluded Al2O3 evidence must retain unresolved target/reference atomic-number-zero counts');
  assert.match(excludedAlumina.reason || '', /atomic number 0|Z=0/iu);
  assert.match(excludedAlumina.reason || '', /sapphire_relaxed\.xyz/iu);
  assert.ok(Array.isArray(manifest.excludedDatasets), 'published manifest must preserve rejected source candidates and reasons');
  const manifestExcludedAlumina = manifest.excludedDatasets.find(item => item.candidateId === excludedAlumina.candidateId);
  assert.ok(manifestExcludedAlumina, 'published manifest must bind the excluded Al2O3 candidate');
  assert.equal(manifestExcludedAlumina.reason, excludedAlumina.reason, 'manifest exclusion reason must match acquisition evidence');
  summary.excludedDatasets = [excludedAlumina];
  const ids = new Set();
  const storedPayloads = new Map();
  const storedPayloadBytes = new Map();
  const storedPayloadIdentity = new Map();
  for (const dataset of manifest.datasets) {
    assert.match(dataset.id, /^[a-z0-9][a-z0-9._-]{0,79}$/iu);
    assert.ok(!ids.has(dataset.id)); ids.add(dataset.id);
    assert.ok(['retrieved-data', 'archived-reference', 'retrieved-stored-wavefunction-coefficients', 'stored-source-GTO-evaluation-no-solver'].includes(dataset.provenance?.kind), 'each dataset needs an explicit data origin');
    assert.ok(dataset.source?.provider && /^https:\/\//u.test(dataset.source?.url ?? '') && dataset.source?.license);
    const storedCafesDataset = dataset.provenance?.kind === 'stored-source-GTO-evaluation-no-solver';
    const storedGaussianDataset = dataset.provenance?.kind === 'retrieved-stored-wavefunction-coefficients';
    if (storedCafesDataset) {
      assert.equal(dataset.providerId, 'cafes-qm9-spatial');
      assert.match(dataset.source.license, /CC\s*BY\s*4\.0/iu);
      assert.deepEqual(dataset.source.creators, ['Tenghui Li', 'Chong Sun']);
      assert.equal(dataset.source.recordId, '23068308');
      assert.equal(dataset.source.doi, '10.5281/zenodo.23068308');
      assert.equal(dataset.source.shardSHA256, '235936b82a65f8b7f6ae3baa9f563b9e1e7100f59bdbbd47171be5e40f844bb8');
      assert.equal(dataset.source.sampleId, dataset.geometry.sampleId);
      assert.equal(dataset.source.moleculeId, dataset.source.id);
      assert.equal(dataset.source.sourceSampleRawSHA256, cafesIndex.samples.find(sample => sample.sampleId === dataset.source.sampleId)?.rawJsonSHA256);
      assert.equal(dataset.geometry.frameSHA256, dataset.provenance.sourceGeometryFrameSHA256);
      assert.equal(dataset.provenance.sourceSampleId, dataset.geometry.sampleId);
      assert.equal(dataset.provenance.sourceShardSHA256, dataset.source.shardSHA256);
      assert.equal(dataset.provenance.noSolver, true);
      assert.match(dataset.provenance.sourceDensityConvention || '', /spin-summed unrelaxed CCSD/iu);
      const xyzRows = dataset.geometry.data.trimEnd().split(/\r?\n/u);
      const xyzCounts = {};
      for (const row of xyzRows.slice(2)) { const symbol = row.trim().split(/\s+/u)[0]; xyzCounts[symbol] = (xyzCounts[symbol] || 0) + 1; }
      assert.deepEqual(dataset.formulaCounts, xyzCounts, 'CAFES formula counts must exactly match the source geometry atom frame');
      assert.equal(dataset.fields.length, dataset.provenance.sourceMOCount + 1);
      summary.cafesSpatialDatasetCount++;
      summary.cafesSpatialMoleculeCount++;
    } else if (storedGaussianDataset) {
      assert.equal(dataset.id, 'iochem-pubchem-000010270-stored-mos');
      assert.equal(dataset.providerId, 'iochem-bd-pubchemdft');
      assert.equal(dataset.source?.id, '000010270');
      assert.equal(dataset.source?.doi, '10.19061/iochem-bd-6-3');
      assert.equal(dataset.formula, 'C15H24');
      const stagedOutput = evidence.iochem_pubchemdft_sample?.stagedSourceData;
      assert.equal(stagedOutput?.path, 'electronic-pipeline/fixtures/iochem-bd/000010270.out.gz');
      assert.equal(stagedOutput?.compressedBytes, 717603);
      assert.equal(stagedOutput?.sha256, '78c8210e29bd75d917a5b911cfa7d7de1a5ad6c2f50fbc9bc558306db4e0efaf');
      assert.match(stagedOutput?.kind || '', /retained inert source data; not fetched in this run/u);
      assert.deepEqual(evidence.iochemStagedSourceData, {
        path: 'electronic-pipeline/fixtures/iochem-bd/000010270.out.gz',
        sourceItemUrl: 'https://iochem-bd.bsc.es/browse/handle/100/7732',
        officialDownloadUrl: 'https://iochem-bd.bsc.es/browse/bitstreams/fba39b63-b000-4fca-b141-6dbb4bc6ce6a/download',
        legacyItemRoute: 'https://iochem-bd.bsc.es/browse/bitstream/100/7732/5/000010270.out.gz',
        compressedBytes: 717603,
        sha256: '78c8210e29bd75d917a5b911cfa7d7de1a5ad6c2f50fbc9bc558306db4e0efaf',
        fetchedThisRun: false,
        licenseBasis: 'CC BY 4.0',
        itemLicenseCaveat: 'The sampled item page did not expose a separate item-level license field.',
      });
      const currentRequests = evidence.iochem_pubchemdft_sample?.sourceRequests;
      assert.ok(Array.isArray(currentRequests) && currentRequests.length === 2,
        'the pinned 10,314,028-byte density object is fetched in two bounded byte ranges');
      const expectedRanges = [
        { start: 0, end: 8_388_607, total: 10_314_028 },
        { start: 8_388_608, end: 10_314_027, total: 10_314_028 },
      ];
      currentRequests.forEach((request, index) => {
        assert.deepEqual(request?.url, {
          origin: 'https://iochem-bd.bsc.es',
          path: '/browse/bitstreams/870788fa-6055-4ecc-b24d-bee1b36e7b0e/download',
        });
        assert.equal(request?.status, 206);
        assert.deepEqual(request?.requestedRange, expectedRanges[index]);
        assert.equal(request?.content_range,
          `bytes ${expectedRanges[index].start}-${expectedRanges[index].end}/${expectedRanges[index].total}`);
        assert.equal(request?.read_bytes, expectedRanges[index].end - expectedRanges[index].start + 1);
      });
      assert.match(dataset.geometry.data, /^39\r?\n/u);
      assert.equal(dataset.provenance?.noSolver, true);
      assert.equal(dataset.provenance?.sourceOrbitalCount, 198);
      assert.equal(dataset.fields.length, 198);
      assert.ok(dataset.provenance?.sourceSpinLabels?.includes('no spin labels inferred'));
      assert.ok(dataset.provenance?.sourceEigenvalueUnits?.includes('not declared'));
    }
    if (dataset.provenance.kind === 'retrieved-data') {
      assert.ok(['materials-cloud-electron-density', 'materials-cloud-nio-spin-projectors', 'iochem-bd-pubchemdft'].includes(dataset.providerId));
      assert.match(dataset.source.license, /CC\s*BY\s*4\.0/iu);
      if (dataset.providerId !== 'iochem-bd-pubchemdft') assert.ok(dataset.source.creators?.length > 0, 'retrieved fields need source creators');
      assert.ok(dataset.provenance.changes || dataset.provenance.description, 'retrieved fields need attribution and transformation disclosure');
      if (dataset.providerId === 'materials-cloud-electron-density') {
        assert.equal(dataset.source.doi, '10.24435/materialscloud:1p-1m');
      } else if (dataset.providerId === 'materials-cloud-nio-spin-projectors') {
        assert.equal(dataset.id, 'materialscloud-nio-down-projectors');
        assert.equal(dataset.formula, 'NiO');
        assert.equal(dataset.source.id, '8ag45-80d77');
        assert.equal(dataset.source.doi, '10.24435/materialscloud:zb-sz');
        assert.equal(dataset.geometry.frameSHA256, '42c9063c2a4ff3f9cf312e8412212d2cdba36b8b01ad442edae6332e3e9dcb9e');
        assert.equal(dataset.provenance.sourceMemberSHA256, 'f1d1f75058ee63e7d6c66adc43ca98f83c1b04073d6f5b0974293ef02f10a967');
        const nioRows = dataset.geometry.data.trimEnd().split(/\r?\n/u);
        const nioAtoms = nioRows.slice(2).map(row => row.trim().split(/\s+/u)[0]);
        assert.equal(nioAtoms.length, 572);
        assert.equal(nioAtoms.filter(symbol => symbol === 'Ni').length, 308);
        assert.equal(nioAtoms.filter(symbol => symbol === 'O').length, 264);
        assert.ok(nioAtoms.every(symbol => symbol === 'Ni' || symbol === 'O'));
        const nioField = dataset.fields.find(field => field.id === 'nio-dn-00001');
        assert.ok(nioField, 'the selected spin-down projector must be present');
        assert.equal(dataset.fields.length, 1, 'only the explicitly selected NiO field is packaged');
        assert.equal(nioField.quantity, 'orbital');
        assert.equal(nioField.orbitalKind, 'wannier-function-projector');
        assert.equal(nioField.displayLabel, 'NiO spin-down Wannier/projector field 1 (as deposited)');
        assert.equal(nioField.units, 'source units (not supplied)');
        assert.equal(nioField.rawDeclaredScalarUnits, null);
        assert.equal(nioField.unitsUnknown, true);
        assert.equal(nioField.probabilityAllowed, false);
        assert.equal(nioField.sourceMember,
          'linscott-2026-dftuv-is-equivalent-version-1/NiO/01-wannierization/04-wannierize-down/03-w90/NiO.dn_00001.cube');
        assert.equal(nioField.sourceMemberSHA256, 'f1d1f75058ee63e7d6c66adc43ca98f83c1b04073d6f5b0974293ef02f10a967');
        assert.equal(nioField.geometryFrameSHA256, dataset.geometry.frameSHA256);
        assert.match(nioField.label, /spin-down Wannier\/projector field 1/iu);
        assert.doesNotMatch(nioField.label, /HOMO|\bMO\s*\d|energy|occupation/iu);
        assert.equal(Object.hasOwn(nioField, 'orbitalIndex'), false);
        assert.equal(Object.hasOwn(nioField, 'energyEV'), false);
        assert.equal(Object.hasOwn(nioField, 'occupation'), false);
        assert.deepEqual(nioField.grid.size, [54, 54, 54]);
        assert.deepEqual(nioField.grid.axisStride, [4, 4, 4]);
        assert.deepEqual(nioField.sourceGridShape, [213, 213, 213]);
        assert.equal(nioField.grid.axesBohr.length, 3);
        assert.ok(nioField.grid.axesBohr.every(axis => axis.length === 3 && axis.every(Number.isFinite)));
        assert.ok(nioField.grid.axesBohr.some((axis, index) => axis.some((value, component) => component !== index && Math.abs(value) > 0)),
          'all oblique CUBE axis components must be preserved');
        summary.nioProjector = {
          datasetId: dataset.id, fieldId: nioField.id, sourceMemberSha256: nioField.sourceMemberSHA256,
          sourceGrid: nioField.sourceGridShape, displayGrid: nioField.grid.size,
          stride: nioField.grid.axisStride, atomCount: nioAtoms.length,
          atomFrameSha256: dataset.geometry.frameSHA256,
          unitsUnknown: nioField.unitsUnknown, probabilityAllowed: nioField.probabilityAllowed,
        };
      } else {
        assert.equal(dataset.id, 'iochem-pubchem-000010270-density');
        assert.equal(dataset.formula, 'C15H24');
        assert.equal(dataset.source?.id, '000010270');
        assert.equal(dataset.fields.length, 1);
        assert.equal(dataset.fields[0].unitsUnknown, true);
        assert.equal(dataset.fields[0].probabilityAllowed, false);
        assert.notEqual(dataset.geometry.frameSHA256, manifest.datasets.find(item => item.id === 'iochem-pubchem-000010270-stored-mos')?.geometry.frameSHA256,
          'the deposited density grid must keep its own geometry frame');
      }
      summary.retrievedDatasetCount++;
    } else if (dataset.provenance.kind === 'archived-reference') summary.archivedDatasetCount++;
    else if (dataset.provenance.kind === 'retrieved-stored-wavefunction-coefficients') summary.storedGaussianDatasetCount++;
    const geometry = dataset.geometry;
    assert.equal(geometry?.format, 'xyz'); assert.equal(geometry.units, 'angstrom');
    assert.equal(sha256(Buffer.from(geometry.data, 'utf8')), geometry.sha256);
    const rows = geometry.data.trimEnd().split(/\r?\n/u);
    const atomCount = Number(rows[0]);
    assert.ok(Number.isSafeInteger(atomCount) && atomCount > 0 && atomCount <= 25_000 && rows.length === atomCount + 2);
    const atoms = rows.slice(2).map(row => { const tokens = row.trim().split(/\s+/u); return { symbol: tokens[0], xyz: tokens.slice(1, 4).map(Number) }; });
    assert.ok(atoms.every(atom => symbols.includes(atom.symbol) && atom.xyz.length === 3 && atom.xyz.every(Number.isFinite)));
    assert.ok(Array.isArray(dataset.fields) && dataset.fields.length);
    const fieldIds = new Set();
    for (const field of dataset.fields) {
      assert.ok(!fieldIds.has(field.id)); fieldIds.add(field.id);
      assert.ok(['orbital','electron-density','valence-electron-density'].includes(field.quantity));
      assert.ok(field.label && field.units);
      let raw = storedPayloadBytes.get(field.file);
      if (!raw) {
        const compressed = readFileSync(safePath(root, field.file));
        assert.equal(compressed.length, field.bytes); assert.equal(sha256(compressed), field.sha256);
        raw = field.compression === 'gzip' ? gunzipSync(compressed, { maxOutputLength: 32 * 1024 * 1024 }) : compressed;
        assert.equal(raw.length, field.textBytes); assert.equal(sha256(raw), field.textSHA256);
        storedPayloadBytes.set(field.file, raw);
      } else {
        assert.equal(raw.length, field.textBytes);
        assert.deepEqual(storedPayloadIdentity.get(field.file), { bytes: field.bytes, sha256: field.sha256, textBytes: field.textBytes, textSHA256: field.textSHA256 },
          'all stored-Gaussian MO rows must bind the same exact coefficient asset');
      }
      if (field.evaluator?.type === 'stored-gaussian-sp-mo') {
        assert.equal(dataset.id, 'iochem-pubchem-000010270-stored-mos');
        assert.match(field.file, /\.json\.gz$/u);
        assert.equal(field.quantity, 'orbital');
        assert.equal(field.probabilityAllowed, false);
        assert.equal(field.units, 'bohr^-3/2');
        assert.equal(field.evaluator.sourceItemId, '000010270');
        assert.equal(field.evaluator.sourceOutputSHA256, evidence.iochem_pubchemdft_sample?.sourceBytes?.gaussianOutputSHA256);
        assert.equal(field.geometryFrameSHA256, dataset.geometry.frameSHA256);
        let parsed = storedPayloads.get(field.file);
        if (!parsed) {
          parsed = JSON.parse(raw.toString('utf8'));
          storedPayloads.set(field.file, parsed);
        }
        assert.equal(parsed.schema, 'crystal-developer.stored-gaussian-sp-mo.v1');
        assert.equal(parsed.source.itemId, dataset.source.id);
        assert.equal(parsed.source.outputSHA256, field.evaluator.sourceOutputSHA256);
        storedPayloadIdentity.set(field.file, { bytes: field.bytes, sha256: field.sha256, textBytes: field.textBytes, textSHA256: field.textSHA256 });
        assert.equal(parsed.basisFunctions, parsed.aoLabels.length);
        assert.equal(parsed.molecularOrbitals.length, dataset.fields.length);
        const orbital = parsed.molecularOrbitals.find(item => item.sourceIndex === field.evaluator.sourceIndex);
        assert.ok(orbital && ['O', 'V'].includes(orbital.occupancyMarker));
        assert.equal(field.occupancyMarker, orbital.occupancyMarker);
        assert.equal(field.sourceEigenvalue, orbital.eigenvalueSourceUnits);
        assert.equal(orbital.coefficients.length, parsed.basisFunctions);
        assert.equal(parsed.atoms.length, atoms.length);
        parsed.atoms.forEach((atom, index) => {
          assert.equal(symbols[atom.atomicNumber], atoms[index].symbol);
          atom.positionAngstrom.forEach((value, axis) => assert.ok(Math.abs(value - atoms[index].xyz[axis]) <= 5e-10,
            'stored MO coefficient payload geometry must match the selected source Input orientation'));
        });
        assert.ok(Number.isFinite(orbital.eigenvalueSourceUnits));
        assert.match(field.label, new RegExp(`source molecular orbital ${field.evaluator.sourceIndex}`, 'iu'));
        assert.ok(field.sourceEnergyUnits?.includes('not declared'));
        summary.fieldCount++;
        continue;
      }
      if (field.evaluator?.type === 'stored-qh9-rhf-mo' || field.evaluator?.type === 'stored-qh9-ccsd-density') {
        assert.equal(dataset.providerId, 'cafes-qm9-spatial');
        assert.equal(field.evaluator.sourceItemId, dataset.source.moleculeId);
        assert.equal(field.evaluator.sourceSampleId, dataset.source.sampleId);
        assert.equal(field.evaluator.sourceShardSHA256, dataset.source.shardSHA256);
        assert.equal(field.evaluator.geometryFrameSHA256, dataset.geometry.frameSHA256);
        assert.equal(field.geometryFrameSHA256, dataset.geometry.frameSHA256);
        assert.equal(field.evaluator.aoConvention, 'qh9');
        assert.match(field.file, /^data\/cafes-qm9\/qm9_\d{6}__frame-\d{6}\.json\.gz$/u);
        const indexRow = cafesIndex.samples.find(sample => sample.sampleId === dataset.source.sampleId);
        assert.ok(indexRow && indexRow.status === 'retained', 'every CAFES dataset must have a retained row in the exact source search index');
        assert.equal(indexRow.artifact, field.file);
        assert.equal(indexRow.gzipBytes, field.bytes);
        assert.equal(indexRow.gzipSHA256, field.sha256);
        assert.equal(indexRow.geometryFrameSHA256, dataset.geometry.frameSHA256);
        let parsed = storedPayloads.get(field.file);
        if (!parsed) {
          parsed = JSON.parse(raw.toString('utf8'));
          storedPayloads.set(field.file, parsed);
        }
        assert.equal(parsed.schema, 'crystal-developer.stored-qh9-spatial-molecular.v1');
        assert.equal(parsed.source.provider, 'CAFES-QM9');
        assert.equal(parsed.source.moleculeId, dataset.source.moleculeId);
        assert.equal(parsed.source.sampleId, dataset.source.sampleId);
        assert.equal(parsed.source.shardSHA256, dataset.source.shardSHA256);
        assert.equal(parsed.source.geometryFrameSHA256, dataset.geometry.frameSHA256);
        assert.equal(parsed.source.license, dataset.source.license);
        assert.deepEqual(parsed.atoms.map(atom => atom.atomicNumber), atoms.map(atom => symbols.indexOf(atom.symbol)));
        parsed.atoms.forEach((atom, atomIndex) => atom.positionAngstrom.forEach((value, axis) =>
          assert.ok(Math.abs(value - atoms[atomIndex].xyz[axis]) <= 5e-10, 'CAFES payload atoms must match their own source geometry frame')));
        if (field.evaluator.type === 'stored-qh9-rhf-mo') {
          const orbital = parsed.molecularOrbitals.find(item => item.sourceIndex === field.evaluator.sourceIndex);
          assert.ok(orbital, 'every compact source MO field must select an existing source MO index');
          assert.equal(field.id, `rhf-mo-${orbital.sourceIndex}`);
          assert.equal(field.sourceOccupation, orbital.sourceOccupation);
          assert.equal(field.sourceEigenvalue, orbital.energyHartree);
          assert.equal(field.sourceEnergyUnits, 'Hartree');
          assert.equal(field.quantity, 'orbital');
          assert.equal(field.units, 'bohr^-3/2');
          assert.equal(field.probabilityAllowed, true);
          assert.equal(orbital.coefficients.length, parsed.basisFunctions);
          summary.storedSourceOrbitalCount = (summary.storedSourceOrbitalCount ?? 0) + 1;
        } else {
          assert.equal(field.id, 'ccsd-density');
          assert.equal(field.quantity, 'electron-density');
          assert.equal(field.units, 'electron/bohr^3');
          assert.equal(field.probabilityAllowed, false);
          assert.equal(parsed.densityConvention, dataset.provenance.sourceDensityConvention);
          assert.equal(parsed.densityMatrixCCSD.length, parsed.basisFunctions);
        }
        storedPayloadIdentity.set(field.file, { bytes: field.bytes, sha256: field.sha256, textBytes: field.textBytes, textSHA256: field.textSHA256 });
        summary.fieldCount++;
        continue;
      }
      assert.match(field.file, /\.cube(?:\.gz)?$/u);
      const grid = parseCube(raw.toString('utf8'));
      assert.equal(grid.datasetCount, 1); assert.ok(grid.voxelCount <= 300_000);
      assert.deepEqual([...grid.dimensions], field.grid.size);
      assert.ok(field.grid.originBohr?.length === 3 && field.grid.axesBohr?.length === 3);
      for (let axis = 0; axis < 3; axis++) {
        assert.ok(Number.isFinite(field.grid.originBohr[axis]) && Math.abs(grid.origin[axis] - field.grid.originBohr[axis] * 0.529177210903) < 2e-6);
        assert.ok(field.grid.axesBohr[axis]?.length === 3);
        for (let component = 0; component < 3; component++) assert.ok(Number.isFinite(field.grid.axesBohr[axis][component]) && Math.abs(grid.axes[axis][component] - field.grid.axesBohr[axis][component] * 0.529177210903) < 2e-6);
      }
      assert.equal(grid.atoms.length, atoms.length);
      grid.atoms.forEach((atom, index) => {
        assert.equal(symbols[atom.atomicNumber], atoms[index].symbol);
        atom.position.forEach((value, axis) => assert.ok(Math.abs(value - atoms[index].xyz[axis]) <= 2e-5, 'CUBE atoms must match the accompanying geometry/frame'));
      });
      let minimum = Infinity, maximum = -Infinity;
      for (const value of grid.values) { minimum = Math.min(minimum, value); maximum = Math.max(maximum, value); }
      const tolerance = 2e-6 * Math.max(1, Math.abs(minimum), Math.abs(maximum));
      assert.ok(Number.isFinite(field.minimum) && Number.isFinite(field.maximum) && Math.abs(minimum - field.minimum) <= tolerance && Math.abs(maximum - field.maximum) <= tolerance);
      if (field.quantity === 'orbital') { assert.ok(minimum !== 0 || maximum !== 0); if (minimum < 0 && maximum > 0) summary.signedOrbitalCount++; }
      else { assert.ok(maximum > 0); summary.positiveDensityCount++; }
      summary.fieldCount++;
    }
    summary.datasets.push({ id: dataset.id, providerId: dataset.providerId, origin: dataset.provenance.kind, atoms: atomCount,
      fields: dataset.fields.map(field => ({ id: field.id, quantity: field.quantity, bytes: field.bytes, sha256: field.sha256 })) });
  }
  assert.equal(summary.retrievedDatasetCount, publicRights ? 1 : 2);
  assert.equal(summary.archivedDatasetCount, publicRights ? 0 : 7);
  assert.equal(summary.storedGaussianDatasetCount, 0);
  assert.equal(summary.datasets.length, baselineDatasetCount + cafesDatasets.length);
  assert.equal(summary.cafesSpatialDatasetCount, cafesDatasets.length);
  assert.equal(summary.cafesSpatialMoleculeCount, cafesDatasets.length);
  assert.equal(summary.fieldCount, baselineFieldCount + cafesDatasets.reduce((total, dataset) => total + dataset.fields.length, 0));
  if (cafesDatasets.length) {
    assert.equal(evidence.cafesSpatial?.payloadCount, cafesDatasets.length);
    assert.equal(evidence.cafesSpatial?.noSolver, true);
    assert.equal(cafesIndex.counts.retained, cafesDatasets.length);
    assert.equal(cafesIndex.counts.unsupported, evidence.cafesSpatial.unsupportedSampleCount);
    assert.equal(cafesIndex.counts.total, evidence.cafesSpatial.selectedSampleCount);
  }
  if (publicRights) {
    assert.equal(summary.signedOrbitalCount, 0, 'stored coefficients do not establish sampled signed grids');
    assert.ok(summary.storedSourceOrbitalCount > 0 && summary.positiveDensityCount > 0);
  } else assert.ok(summary.signedOrbitalCount > 0 && summary.positiveDensityCount > 0);
  if (publicRights) assert.equal(summary.nioProjector, undefined, 'held NiO must not be published');
  else assert.ok(summary.nioProjector, 'the source-locked NiO projector must be present in the package');
  const noticesPath = safePath(root, manifest.notices); const noticesBytes = readFileSync(noticesPath);
  assert.ok(noticesBytes.length > 0 && !noticesBytes.includes(0));
  if (cafesDatasets.length) {
    const cafesNoticePath = safePath(root, manifest.cafesSpatialDefaults?.source?.notice || '');
    const cafesNotice = readFileSync(cafesNoticePath, 'utf8');
    assert.match(cafesNotice, /Tenghui Li/iu); assert.match(cafesNotice, /Chong Sun/iu);
    assert.match(cafesNotice, /10\.5281\/zenodo\.23068308/u); assert.match(cafesNotice, /10\.48550\/arXiv\.2610\.00943/u);
    assert.match(cafesNotice, /CC BY 4\.0/iu);
  }
  return { manifest, manifestBytes, noticesBytes, evidence, summary };
}
