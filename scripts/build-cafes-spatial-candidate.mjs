import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { assertHostedEnvironment } from './acquisition.mjs';
import { versionDataViewerAssets } from './version-dataviewer-assets.mjs';

assertHostedEnvironment();
assert.equal(process.env.RELEASE_PROFILE, 'r1');
assert.equal(process.env.RELEASE_R1_ENABLED, 'true');
assert.match(process.env.GITHUB_SHA || '', /^[a-f0-9]{40}$/iu);

const root = process.cwd();
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const fixtureRelative = 'electronic-pipeline/fixtures/cafes-qm9/qm9_000001-frame-000217.json.gz';
const fixturePath = path.resolve(root, fixtureRelative);
const fixtureStat = lstatSync(fixturePath);
assert.ok(fixtureStat.isFile() && !fixtureStat.isSymbolicLink() && fixtureStat.nlink === 1);
assert.ok(fixtureStat.size > 0 && fixtureStat.size <= 2 * 1024 * 1024, 'staged source payload exceeds its byte bound');
const compressed = readFileSync(fixturePath);
const raw = gunzipSync(compressed, { maxOutputLength: 2 * 1024 * 1024 });
const payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
assert.equal(payload.schema, 'crystal-developer.stored-qh9-spatial-molecular.v1');
assert.equal(payload.source.provider, 'CAFES-QM9');
assert.equal(payload.source.recordId, '23068308');
assert.equal(payload.source.doi, '10.5281/zenodo.23068308');
assert.equal(payload.source.license, 'CC BY 4.0');
assert.equal(payload.source.shardFile, 'dataset_part_01_of_05.h5');
assert.equal(payload.source.shardSHA256, '235936b82a65f8b7f6ae3baa9f563b9e1e7100f59bdbbd47171be5e40f844bb8');
assert.equal(payload.source.moleculeId, 'qm9_000001');
assert.equal(payload.source.sampleId, 'qm9_000001:frame-000217');
assert.equal(payload.source.basisName, 'def2-svp');
assert.equal(payload.source.referenceMethod, 'rhf');
assert.equal(payload.source.spinSemantics, 'Source reference is restricted RHF with source spin=0; these are spatial MO coefficients. Per-orbital alpha/beta channel labels are not supplied.');
assert.equal(payload.aoConvention, 'qh9');
assert.equal(payload.coordinateUnits, 'angstrom');
assert.ok(payload.basisFunctions > 0 && payload.basisFunctions <= 256);
assert.equal(payload.aoLabels.length, payload.basisFunctions);
assert.equal(payload.molecularOrbitals.length, payload.basisFunctions);
assert.equal(payload.densityMatrixCCSD.length, payload.basisFunctions);
assert.ok(/^[a-f0-9]{64}$/iu.test(payload.source.geometryFrameSHA256));

const symbols = ['', 'H','He','Li','Be','B','C','N','O','F','Ne','Na','Mg','Al','Si','P','S','Cl','Ar',
  'K','Ca','Sc','Ti','V','Cr','Mn','Fe','Co','Ni','Cu','Zn','Ga','Ge','As','Se','Br','Kr','Rb','Sr','Y','Zr',
  'Nb','Mo','Tc','Ru','Rh','Pd','Ag','Cd','In','Sn','Sb','Te','I','Xe','Cs','Ba','La','Ce','Pr','Nd','Pm',
  'Sm','Eu','Gd','Tb','Dy','Ho','Er','Tm','Yb','Lu','Hf','Ta','W','Re','Os','Ir','Pt','Au','Hg','Tl','Pb',
  'Bi','Po','At','Rn','Fr','Ra','Ac','Th','Pa','U','Np','Pu','Am','Cm','Bk','Cf','Es','Fm','Md','No','Lr',
  'Rf','Db','Sg','Bh','Hs','Mt','Ds','Rg','Cn','Nh','Fl','Mc','Lv','Ts','Og'];
const atoms = payload.atoms;
assert.ok(Array.isArray(atoms) && atoms.length > 0 && atoms.length <= 100);
assert.ok(atoms.every(atom => Number.isSafeInteger(atom.atomicNumber) && atom.atomicNumber > 0 && atom.atomicNumber < symbols.length
  && Array.isArray(atom.positionAngstrom) && atom.positionAngstrom.length === 3 && atom.positionAngstrom.every(Number.isFinite)));
const formulaCounts = Object.create(null);
for (const atom of atoms) formulaCounts[symbols[atom.atomicNumber]] = (formulaCounts[symbols[atom.atomicNumber]] || 0) + 1;
const formulaOrder = Object.keys(formulaCounts).sort((a, b) => a === 'C' ? -1 : b === 'C' ? 1 : a === 'H' ? -1 : b === 'H' ? 1 : a.localeCompare(b));
const formula = formulaOrder.map(symbol => `${symbol}${formulaCounts[symbol] === 1 ? '' : formulaCounts[symbol]}`).join('');
assert.equal(payload.formula, formula);

const geometryData = [String(atoms.length),
  `CAFES-QM9 ${payload.source.sampleId}; source HF/CCSD frame in angstroms; source geometry, no PubChem substitution`,
  ...atoms.map(atom => `${symbols[atom.atomicNumber]} ${atom.positionAngstrom.map(value => Number(value).toFixed(12)).join(' ')}`), ''].join('\n');
const geometrySha = sha256(Buffer.from(geometryData, 'utf8'));
const payloadFile = 'data/cafes-qm9/qm9_000001-frame-000217.json.gz';
const gridPolicyMo = { spacingBohr: 0.45, marginBohr: 4.2, maxDimension: 36, maxVoxels: 35_000 };
const gridPolicyDensity = { spacingBohr: 0.45, marginBohr: 4.2, maxDimension: 36, maxVoxels: 35_000 };
const commonField = {
  file: payloadFile, compression: 'gzip', bytes: compressed.length, sha256: sha256(compressed),
  textBytes: raw.length, textSHA256: sha256(raw), geometryFrameSHA256: payload.source.geometryFrameSHA256,
};
const fields = payload.molecularOrbitals.map(orbital => ({
  id: `rhf-mo-${orbital.sourceIndex}`,
  label: `Source RHF spatial MO ${orbital.sourceIndex}`,
  quantity: 'orbital', orbitalIndex: orbital.sourceIndex,
  sourceOccupation: orbital.sourceOccupation,
  sourceEigenvalue: orbital.energyHartree, sourceEnergyUnits: 'Hartree',
  sourceSpinInfo: payload.source.spinSemantics,
  units: 'bohr^-3/2',
  unitsBasis: 'Derived by evaluating the exact stored RHF MO coefficient column in the retained, overlap-normalized def2-SVP QH9 S/P/real-spherical-D basis. Source field is a signed spatial amplitude; per-orbital spin channels are not supplied.',
  probabilityAllowed: true,
  evaluator: { type: 'stored-qh9-rhf-mo', sourceItemId: payload.source.moleculeId,
    sourceSampleId: payload.source.sampleId, sourceShardSHA256: payload.source.shardSHA256,
    geometryFrameSHA256: payload.source.geometryFrameSHA256, aoConvention: payload.aoConvention,
    sourceIndex: orbital.sourceIndex, gridPolicy: gridPolicyMo },
  ...commonField,
}));
fields.push({
  id: 'ccsd-density', label: 'Source spin-summed unrelaxed CCSD electron density',
  quantity: 'electron-density', units: 'electron/bohr^3',
  defaultIsovalue: 0.03,
  unitsBasis: `${payload.densityConvention} It is evaluated as φᵀ D_CCSD φ with no added spin factor; this is not a density reconstructed from RHF occupations. Viewer-chosen initial contour is 0.03 electron/bohr^3 for readable display and is adjustable; stored values and exports remain unchanged.`,
  evaluator: { type: 'stored-qh9-ccsd-density', sourceItemId: payload.source.moleculeId,
    sourceSampleId: payload.source.sampleId, sourceShardSHA256: payload.source.shardSHA256,
    geometryFrameSHA256: payload.source.geometryFrameSHA256, aoConvention: payload.aoConvention,
    gridPolicy: gridPolicyDensity },
  ...commonField,
});

const sourceCommit = process.env.GITHUB_SHA;
const dataset = {
  id: 'cafes-qm9-000001-frame-000217', providerId: 'cafes-qm9-spatial',
  name: `CAFES-QM9 ${payload.source.moleculeId} · sample ${payload.source.sampleId}`,
  formula, formulaCounts, kind: 'molecule',
  method: 'Source restricted Hartree–Fock (RHF) orbitals in def2-SVP; source spin-summed unrelaxed CCSD 1-RDM for the electron density. Energies are source Hartree values.',
  basis: `${payload.source.basisName}; source QH9 AO convention with resolved S/P/real-spherical-D shells.`,
  source: { provider: 'CAFES-QM9 molecular dataset', name: 'CAFES-QM9: A Molecular Dataset with DFT and CCSD Electronic Properties',
    creators: ['Tenghui Li', 'Chong Sun'], version: '1.0.0', id: payload.source.moleculeId, moleculeId: payload.source.moleculeId, sampleId: payload.source.sampleId,
    recordId: payload.source.recordId, url: payload.source.sourceUrl, doi: payload.source.doi,
    license: payload.source.license, licenseScope: 'Source Zenodo record declares CC BY 4.0; attribution and the staged-frame selection are recorded in CAFES-QM9-NOTICE.txt.',
    shard: payload.source.shardFile, shardSHA256: payload.source.shardSHA256,
    basis: payload.source.basisName, reference: payload.source.referenceMethod,
    charge: payload.source.charge, sourceSpin: payload.source.sourceSpin,
    electronCount: payload.source.electronCount, spinSemantics: payload.source.spinSemantics,
    sourceMOOccupationConvention: 'Source mo_occ values retained verbatim; spatial-orbital occupation values are not converted into per-spin labels.' },
  license: payload.source.license,
  geometry: { format: 'xyz', data: geometryData, units: 'angstrom', sha256: geometrySha,
    sampleId: payload.source.sampleId, frameSHA256: payload.source.geometryFrameSHA256, sourceFrame: payload.source.sampleId,
    description: payload.source.geometryBinding },
  provenance: { kind: 'stored-source-GTO-evaluation-no-solver', sourceUrl: payload.source.sourceUrl,
    sourceSampleId: payload.source.sampleId, sourceShardSHA256: payload.source.shardSHA256,
    sourceCCSDArraySHA256: payload.source.ccsdArraySHA256,
    sourceGeometryFrameSHA256: payload.source.geometryFrameSHA256,
    sourceAOConvention: payload.aoConvention, sourceAOCount: payload.basisFunctions,
    sourceMOCount: payload.molecularOrbitals.length,
    sourceDensityConvention: payload.densityConvention,
    sourceCoordinates: 'positions_angstrom from the exact selected CAFES frame; the separate positions_dft_angstrom array is not used.',
    noSolver: true,
    description: 'The source record supplies RHF MO coefficients, eigenvalues and occupations, the resolved basis and same-frame geometry, plus a spin-summed unrelaxed CCSD density matrix. The viewer evaluates these stored functions on a bounded display grid. It does not run a solver or replace the source geometry.',
    changes: 'One lowest-numeric-frame sample for this source molecule from the first shard was converted to a bounded JSON payload with attribution. The original HDF5 shard is not included.' },
  references: [payload.source.sourceUrl, `https://doi.org/${payload.source.doi}`,
    'https://arxiv.org/abs/2610.00943', 'https://doi.org/10.48550/arXiv.2610.00943', payload.source.licenseUrl],
  fields,
};

const manifest = {
  schema: 1,
  binding: { sha: sourceCommit }, sourceRepository: process.env.GITHUB_REPOSITORY,
  sourceRef: process.env.GITHUB_REF, sourceCommit,
  workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: Number(process.env.GITHUB_RUN_ATTEMPT),
  toolchain: { preparation: 'Node.js standard library', solverExecution: false },
  notices: 'CAFES-QM9-NOTICE.txt', datasets: [dataset], excludedDatasets: [],
};
const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
assert.ok(manifestBytes.length > 0 && manifestBytes.length <= 1_000_000);
const orbitalsRoot = path.resolve(root, 'dataviewer/orbitals');
const assetPath = path.resolve(orbitalsRoot, payloadFile);
assert.ok(assetPath.startsWith(`${orbitalsRoot}${path.sep}`));
mkdirSync(path.dirname(assetPath), { recursive: true });
writeFileSync(assetPath, compressed);
writeFileSync(path.join(orbitalsRoot, 'library.json'), manifestBytes);
writeFileSync(path.join(orbitalsRoot, 'CAFES-QM9-NOTICE.txt'), readFileSync(path.resolve(root, 'electronic-pipeline/fixtures/cafes-qm9/NOTICE.md')));

execFileSync(process.execPath, ['scripts/build-release.mjs'], { cwd: root, stdio: 'inherit', env: process.env });
const dist = path.resolve(root, 'dist');
assert.ok(existsSync(path.join(dist, 'index.html')));
assert.ok(existsSync(path.join(root, 'dataviewer-portal.html')));
assert.ok(existsSync(path.join(root, 'dataviewer/index.html')));
renameSync(path.join(dist, 'index.html'), path.join(dist, 'workbench.html'));
cpSync(path.join(root, 'dataviewer-portal.html'), path.join(dist, 'index.html'));
cpSync(path.join(root, 'dataviewer'), path.join(dist, 'dataviewer'), {
  recursive: true, dereference: false,
  filter: source => !path.relative(path.join(root, 'dataviewer'), source).split(path.sep)
    .some(part => part === 'node_modules' || part.startsWith('.')),
});
versionDataViewerAssets(path.join(dist, 'dataviewer'), sourceCommit);
const molPath = path.join(root, 'node_modules/3dmol/build/3Dmol-min.js');
assert.ok(lstatSync(molPath).isFile() && !lstatSync(molPath).isSymbolicLink());
mkdirSync(path.join(dist, 'assets'), { recursive: true });
cpSync(molPath, path.join(dist, 'assets/dataviewer-3dmol.js'));

const receipt = {
  schema: 1, state: 'candidate-packaged', deployable: false,
  sourceCommit, mode: 'staged-CAFES-QM9-single-molecule-spatial-candidate',
  source: { provider: payload.source.provider, recordId: payload.source.recordId, moleculeId: payload.source.moleculeId,
    sampleId: payload.source.sampleId, formula, license: payload.source.license,
    shardSHA256: payload.source.shardSHA256, fixture: fixtureRelative,
    fixtureCompressedBytes: compressed.length, fixtureCompressedSHA256: sha256(compressed),
    payloadBytes: raw.length, payloadSHA256: sha256(raw), geometryFrameSHA256: payload.source.geometryFrameSHA256 },
  library: { manifestBytes: manifestBytes.length, manifestSHA256: sha256(manifestBytes), datasetCount: 1,
    fieldCount: fields.length, sourceMOCount: payload.molecularOrbitals.length, sourceDensityFields: 1 },
  noSolver: true,
};
mkdirSync(path.join(root, 'dataviewer-evidence'), { recursive: true });
writeFileSync(path.join(root, 'dataviewer-evidence/cafes-spatial-package.json'), `${JSON.stringify(receipt, null, 2)}\n`);
console.log(JSON.stringify(receipt));
