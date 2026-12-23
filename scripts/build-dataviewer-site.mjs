import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { validateElectronicPackage } from './validate-electronic-package.mjs';
import { buildCafesSpatialLibrary } from './build-cafes-spatial-library.mjs';
import { stageVerifiedElectronicBaseline } from './stage-verified-electronic-baseline.mjs';
import { PUBLIC_RIGHTS_PROFILE } from './public-electronic-rights-projection.mjs';
import { checkPublicSiteInventory } from './check-public-site-inventory.mjs';
import { publicWithheldRuntimes } from './check-public-site-rights-preflight.mjs';
import { projectPublicSolverCatalogue } from './project-public-solver-catalogue.mjs';
import { versionDataViewerAssets } from './version-dataviewer-assets.mjs';
import { emitDataViewerSolverScheduler, stageDataViewerSelectedSolvers, stageDataViewerHighsLP, stageDataViewerWebgpuMd } from './stage-dataviewer-selected-solvers.mjs';
import { assertHostedEnvironment } from './acquisition.mjs';
import { compactSiteReleaseDatasetSummary } from './compact-site-release-summary.mjs';
import { stageSolverPackages } from './stage-solver-packages.mjs';
import { publishQftRHFSTO3GRuntime } from './publish-qft-rhf-runtime.mjs';
import { copyPublicSolverRuntimeStages } from './copy-public-solver-runtimes.mjs';
import { installBuildDiagnosticHandler, setBuildDiagnosticContext } from './build-diagnostic.mjs';

// Keep the native runner boundary before invoking the existing release builder.
installBuildDiagnosticHandler();
setBuildDiagnosticContext('hosted-preflight');
assertHostedEnvironment();
setBuildDiagnosticContext('r1-workbench');
assert.equal(process.env.RELEASE_PROFILE, 'r1', 'DataViewer site uses the R1 native build');
assert.equal(process.env.RELEASE_R1_ENABLED, 'true', 'DataViewer site requires explicit R1 enablement');
const rightsProfile = process.env.DATAVIEWER_PUBLIC_RIGHTS_PROFILE;
assert.ok(rightsProfile === undefined || rightsProfile === PUBLIC_RIGHTS_PROFILE, 'unknown public rights profile');
const publicRights = rightsProfile === PUBLIC_RIGHTS_PROFILE;
const withheldRuntimes = publicRights ? publicWithheldRuntimes() : null;

const root = process.cwd();
const dist = path.resolve(root, 'dist');
const evidenceDir = path.resolve(root, 'dataviewer-evidence');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const writeJson = (name, value) => writeFileSync(path.join(dist, name), JSON.stringify(value, null, 2) + '\n');

setBuildDiagnosticContext('r1-workbench');
execFileSync(process.execPath, ['scripts/build-release.mjs'], { cwd: root, stdio: 'inherit', env: process.env });
assert.ok(existsSync(path.join(dist, 'index.html')), 'existing build must produce workbench at index.html');
assert.ok(existsSync(path.join(root, 'dataviewer-portal.html')), 'first-party portal is required');
assert.ok(existsSync(path.join(root, 'dataviewer/index.html')), 'first-party DataViewer is required');

setBuildDiagnosticContext('site-assets');
renameSync(path.join(dist, 'index.html'), path.join(dist, 'workbench.html'));
cpSync(path.join(root, 'dataviewer-portal.html'), path.join(dist, 'index.html'));
const projectLicensePath = path.join(root, 'LICENSE');
const projectLicenseBytes = readFileSync(projectLicensePath);
cpSync(projectLicensePath, path.join(dist, 'LICENSE'));
assert.deepEqual(readFileSync(path.join(dist, 'LICENSE')), projectLicenseBytes,
  'published first-party LICENSE must be byte-identical to the checked-in project license');
const HELD_SOURCE_PROTOTYPE_FILES = Object.freeze([
  'solvers/adapters/first-party-linear-rigid-rotor-adapter.mjs',
  'solvers/adapters/first-party-linear-rigid-rotor-contract.mjs',
  'solvers/adapters/first-party-linear-rigid-rotor-core.mjs',
  'solvers/adapters/first-party-linear-rigid-rotor-worker.mjs',
  'solvers/adapters/first-party-cell-reciprocal-plane-adapter.mjs',
  'solvers/adapters/first-party-cell-reciprocal-plane-contract.mjs',
  'solvers/adapters/first-party-cell-reciprocal-plane-core.mjs',
  'solvers/adapters/first-party-cell-reciprocal-plane-result.mjs',
  'solvers/adapters/first-party-cell-reciprocal-plane-worker.mjs',
  'solvers/adapters/first-party-fractional-phase-sum-adapter.mjs',
  'solvers/adapters/first-party-fractional-phase-sum-contract.mjs',
  'solvers/adapters/first-party-fractional-phase-sum-core.mjs',
  'solvers/adapters/first-party-fractional-phase-sum-result.mjs',
  'solvers/adapters/first-party-fractional-phase-sum-worker.mjs',
]);
assert.equal(HELD_SOURCE_PROTOTYPE_FILES.length, 14, 'the three held prototype families must stay an exact, reviewed inventory');
assert.equal(new Set(HELD_SOURCE_PROTOTYPE_FILES).size, 14, 'the held prototype distribution inventory must not contain duplicates');
for (const relative of HELD_SOURCE_PROTOTYPE_FILES) {
  const source = path.join(root, 'dataviewer', relative);
  assert.ok(existsSync(source), `held source prototype path is missing: ${relative}`);
}
const heldSourcePrototypeSet = new Set(HELD_SOURCE_PROTOTYPE_FILES);
cpSync(path.join(root, 'dataviewer'), path.join(dist, 'dataviewer'), { recursive: true, dereference: false, filter: source => {
  const relative = path.relative(path.join(root, 'dataviewer'), source);
  const relativePosix = relative.split(path.sep).join('/');
  return !relative.split(path.sep).some(part => part === 'node_modules' || part.startsWith('.'))
    && !heldSourcePrototypeSet.has(relativePosix);
} });
emitDataViewerSolverScheduler(dist, root);
const selectedSolverAssets = await stageDataViewerSelectedSolvers(dist);
const highsLPAssets = await stageDataViewerHighsLP(dist);
const webgpuMdAssets = await stageDataViewerWebgpuMd(dist);
versionDataViewerAssets(path.join(dist, 'dataviewer'), process.env.GITHUB_SHA);

const molPath = path.join(root, 'node_modules/3dmol/build/3Dmol-min.js');
assert.ok(existsSync(molPath), 'locked 3dmol package lacks expected build/3Dmol-min.js');
const molStat = lstatSync(molPath);
assert.ok(molStat.isFile() && !molStat.isSymbolicLink(), '3dmol asset must be a regular package file');
const molDir = path.join(dist, 'assets');
mkdirSync(molDir, { recursive: true });
cpSync(molPath, path.join(molDir, 'dataviewer-3dmol.js'));
const solverPackages = await stageSolverPackages(dist);
setBuildDiagnosticContext('qft-runtime');
const qftPinManifestPath = path.join(root, 'solver-pipeline/qft-rhf-sto3g-runtime.json');
const qftPinManifest = JSON.parse(readFileSync(qftPinManifestPath, 'utf8'));
const qftRuntime = publishQftRHFSTO3GRuntime({
  stagingRoot: path.join(root, '.runtime', `qft-rhf-staged-qft-${qftPinManifest.commit}`),
  siteRoot: dist,
  sourceCommit: process.env.GITHUB_SHA,
  pin: qftPinManifest,
});
setBuildDiagnosticContext('public-runtime-copy');
const publicSolverRuntimes = copyPublicSolverRuntimeStages({ runnerTemp: process.env.RUNNER_TEMP,
  siteRoot: dist, sourceCommit: process.env.GITHUB_SHA, runId: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT,
  omitMolstar: publicRights });
if (publicRights) {
  assert.equal(publicSolverRuntimes.engines.includes('molstar'), false);
  assert.equal(publicSolverRuntimes.engines.includes('webgpuQ'), false);
  for (const item of withheldRuntimes) assert.equal(existsSync(path.join(dist, item.directory)), false);
} else {
assert.ok(publicSolverRuntimes.engines.includes('molstar'), 'the reviewed Molstar runtime stage must be copied to the packaged site');
const molstarPublishedFiles = publicSolverRuntimes.files.filter(file => file.engine === 'molstar');
assert.equal(molstarPublishedFiles.length, 14, 'Molstar publication is exactly 12 modules, the original LICENSE, and one runtime manifest');
const molstarPrefix = 'assets/solvers/molstar-5.13.0/';
const molstarModules = molstarPublishedFiles.filter(file => file.path.startsWith(molstarPrefix) && file.path.endsWith('.js'));
assert.equal(molstarModules.length, 12);
assert.equal(molstarModules.reduce((sum, file) => sum + file.bytes, 0), 151043);
assert.ok(molstarPublishedFiles.some(file => file.path === `${molstarPrefix}LICENSE` && file.bytes === 1088));
assert.ok(molstarPublishedFiles.some(file => file.path === `${molstarPrefix}runtime-manifest.json`));
}

// Acquired data are validated independently of numerical solvers. The original
// archived reference fields retain their bytes and historical provenance.
setBuildDiagnosticContext('electronic-data');
const orbitalEvidencePath = path.join(root, 'electronic-evidence/report.json');
const baselineFixture = path.join(root, 'electronic-pipeline/fixtures/baseline-728871');
stageVerifiedElectronicBaseline({ sourceRoot: baselineFixture, destinationRoot: path.join(dist, 'dataviewer/orbitals'),
  publicRights: rightsProfile === PUBLIC_RIGHTS_PROFILE,
  outputEvidencePath: orbitalEvidencePath, identity: { sourceRepository: process.env.GITHUB_REPOSITORY,
    sourceRef: process.env.GITHUB_REF, sourceCommit: process.env.GITHUB_SHA, workflowRunId: process.env.GITHUB_RUN_ID,
    workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT } });
const cafesStagedCatalogue = path.join(root, 'electronic-pipeline/fixtures/cafes-qm9/catalogue');
const cafesSummary = buildCafesSpatialLibrary({ orbitalsRoot: path.join(dist, 'dataviewer/orbitals'),
  evidencePath: orbitalEvidencePath, stagedCatalogueDir: cafesStagedCatalogue,
  noticePath: path.join(root, 'electronic-pipeline/fixtures/cafes-qm9/NOTICE.md'), sourceCommit: process.env.GITHUB_SHA });
const validated = validateElectronicPackage({ siteRoot: dist, evidencePath: orbitalEvidencePath,
  identity: { sourceRepository: process.env.GITHUB_REPOSITORY, sourceRef: process.env.GITHUB_REF,
    sourceCommit: process.env.GITHUB_SHA, workflowRunId: process.env.GITHUB_RUN_ID,
    workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT } });
const orbitalManifest = validated.manifest, orbitalManifestBytes = validated.manifestBytes;
const orbitalNoticesBytes = validated.noticesBytes, orbitalSummary = validated.summary;
setBuildDiagnosticContext('catalogue-fixture-gates');
const solverCataloguePath = path.join(dist, 'dataviewer/solvers/catalogue.json');
const solverCatalogueBytes = readFileSync(solverCataloguePath);
const solverCatalogue = JSON.parse(solverCatalogueBytes);
assert.equal(solverCatalogue.candidates?.length, 30, 'release must publish the full reviewed browser solver catalogue');
assert.deepEqual(solverCatalogue.candidates.filter(candidate => candidate.implementationStatus === 'implemented').map(candidate => candidate.id),
  ['openchemlib-mmff94', 'lammps-lj-pair', 'qft-rhf-sto3g', 'nmajs-gnm', 'openmm-lj-pair', 'webgpu-q-cpu-h2', 'huckel-pi', 'molstar-tmalign', 'first-party-gnm', 'first-party-anm', 'first-party-distance-geometry', 'first-party-proper-superposition', 'first-party-mass-inertia', 'first-party-point-charge-coulomb', 'first-party-debye-point-scattering', 'first-party-pair-distance-histogram', 'first-party-signed-torsion-geometry', 'first-party-morse-bond-graph', 'first-party-graph-automorphism', 'first-party-sphere-union-area', 'first-party-coulomb-matrix-spectrum'], 'only the twenty-one reviewed registered browser routes are integrated in this candidate');
assert.equal(solverCatalogue.candidates.filter(candidate => candidate.implementationStatus === 'research-only').length, 0,
  'all research-only candidates must either be integrated or explicitly deferred for this release');
assert.equal(solverCatalogue.candidates.filter(candidate => candidate.implementationStatus === 'skipped').length, 9);
assert.equal(solverCatalogue.archivedCandidates?.length, 7, 'archived research history must remain separate from current catalogue counts');
const molstarCandidate = solverCatalogue.candidates.find(candidate => candidate.id === 'molstar-tmalign');
assert.ok(molstarCandidate?.implementationStatus === 'implemented');
assert.match(molstarCandidate.proofStatus, /packaged\/Pages qualification.*broad scientific validation/u);
const firstPartyCellReciprocalPlaneFixturePath = 'tests/fixtures/first-party-cell-reciprocal-plane-reference.json';
const firstPartyCellReciprocalPlaneFixtureBytes = readFileSync(path.join(root, firstPartyCellReciprocalPlaneFixturePath));
assert.equal(firstPartyCellReciprocalPlaneFixtureBytes.length, 8441);
assert.equal(sha256(firstPartyCellReciprocalPlaneFixtureBytes), '88ae07969ba511ebeb4a55662f6f0aed07839d7f77610f613586ccf7d7ed0f0a',
  'accepted phase-1 frozen cell-geometry fixture changed');
const firstPartyCellReciprocalPlaneFixture = JSON.parse(firstPartyCellReciprocalPlaneFixtureBytes.toString('utf8'));
assert.deepEqual(firstPartyCellReciprocalPlaneFixture.cases.map(item => item.id),
  ['cubic-2A-111', 'orthorhombic-2-3-4A-210', 'skew-2-1-2-3A-111']);
assert.equal(firstPartyCellReciprocalPlaneFixture.cases.length, 3);
assert.ok(firstPartyCellReciprocalPlaneFixture.cases.every(item => Object.keys(item.input).join(',')
  === 'latticeVectorsAngstrom,millerIndices,fractionalSites'));
const firstPartyFractionalPhaseSumFixturePath = 'tests/fixtures/first-party-fractional-phase-sum-reference.json';
const firstPartyFractionalPhaseSumFixtureBytes = readFileSync(path.join(root, firstPartyFractionalPhaseSumFixturePath));
assert.equal(firstPartyFractionalPhaseSumFixtureBytes.length, 2613);
assert.equal(sha256(firstPartyFractionalPhaseSumFixtureBytes), '5fa58c8428060de8588fe95ec7859f5dc0c0c681e2b456ce53095e7e3ed601c9',
  'accepted phase-1 frozen fractional phase-sum fixture changed');
const firstPartyFractionalPhaseSumFixture = JSON.parse(firstPartyFractionalPhaseSumFixtureBytes.toString('utf8'));
assert.deepEqual(firstPartyFractionalPhaseSumFixture.cases.map(item => item.id),
  ['zero-index-weight-sum', 'half-translation-odd-cancellation', 'half-translation-even-parity', 'unequal-signed-quarter-phase', 'skew-cell-quarter-phase']);
assert.equal(firstPartyFractionalPhaseSumFixture.cases.length, 5);
assert.ok(firstPartyFractionalPhaseSumFixture.cases.every(item => Object.keys(item.input).join(',')
  === 'latticeVectorsAngstrom,millerIndices,fractionalSites'));
assert.deepEqual(solverCatalogue.archivedCandidates.map(candidate => candidate.id), ['alphafold3-server', 'terachem-cloud-tws', 'chemcompute-gamess', 'chemcompute-psi4', 'chemcompute-pyscf', 'alphafold2-gnps-browser', 'mace-simpleatom']);
const rdkitCandidate = solverCatalogue.candidates.find(candidate => candidate.id === 'rdkitjs-structural-descriptors');
assert.ok(rdkitCandidate && rdkitCandidate.implementationStatus === 'skipped');
assert.equal(rdkitCandidate.execution, 'local-browser', 'catalogue modality remains truthful while the candidate is skipped');
assert.match(rdkitCandidate.reason, /quarantined.*exact license notice.*package redistribution, route activation, and browser scoring remain disabled/u);
const skippedLocalBrowserCandidates = solverCatalogue.candidates.filter(candidate =>
  candidate.implementationStatus === 'skipped' && candidate.execution === 'local-browser');
assert.deepEqual(skippedLocalBrowserCandidates.map(candidate => candidate.id), ['rdkitjs-structural-descriptors'],
  'only the license-held RDKit candidate uses the exact local-browser modality while skipped');
const heldSpecPrototypeCandidates = solverCatalogue.candidates.filter(candidate =>
  ['first-party-linear-rigid-rotor', 'first-party-cell-reciprocal-plane-geometry', 'first-party-fractional-phase-sum'].includes(candidate.id));
assert.deepEqual(heldSpecPrototypeCandidates.map(candidate => [candidate.id, candidate.implementationStatus, candidate.execution]), [
  ['first-party-linear-rigid-rotor', 'skipped', 'local-browser-javascript'],
  ['first-party-cell-reciprocal-plane-geometry', 'skipped', 'local-browser-javascript'],
  ['first-party-fractional-phase-sum', 'skipped', 'local-browser-javascript'],
], 'the three Spec-excluded prototypes remain skipped with their original JavaScript execution modality');
assert.match(rdkitCandidate.reason, /quarantined.*exact license notice.*disabled/u);
assert.match(rdkitCandidate.proofStatus, /run 189.*selected license member missing.*four checked alternate member spellings/u);
assert.ok(solverCatalogue.archivedCandidates.find(candidate => candidate.id === 'terachem-cloud-tws')?.primaryLinks.some(link => link.url === 'https://tws.dev.mtzlab.com/guide.html'));
assert.ok(solverCatalogue.archivedCandidates.find(candidate => candidate.id === 'chemcompute-pyscf')?.primaryLinks.some(link => link.url === 'https://chemcompute.org/pyscf'));
const firstPartyGnmFixtures = [
  ['tests/fixtures/first-party-gnm-cube-reference.json', '729f70f4059ad2b1a4f65917de302507404dd018f25e62931ef8215d38a1354a'],
  ['tests/fixtures/first-party-gnm-1crn-input.json', 'c34df0b43d1f9933d20e1e3ed1cf677e3aa99425e1eb02c90cfe7d85de2bb413'],
  ['tests/fixtures/first-party-gnm-1crn-reference.json', '7b733a200d93f72a1d8caac544d7d885e82762cac697bf3cfe39ea681865114d'],
  ['tests/fixtures/first-party-gnm-correlation-reference-v2.json', '31d2fd78c30b4639d5a385d7c4290e006000d4cea3eb954da47d7133afaa259b'],
].map(([sourcePath, expectedSha256]) => {
  const bytes = readFileSync(path.join(root, sourcePath));
  const sha256Value = sha256(bytes);
  assert.equal(sha256Value, expectedSha256, `first-party GNM verification fixture changed: ${sourcePath}`);
  JSON.parse(bytes.toString('utf8'));
  return { sourcePath, bytes: bytes.length, sha256: sha256Value };
});
const firstPartyGnmCorrelationFixture = JSON.parse(readFileSync(path.join(root, 'tests/fixtures/first-party-gnm-correlation-reference-v2.json'), 'utf8'));
const firstPartyLinearRigidRotorFixturePath = 'tests/fixtures/first-party-linear-rigid-rotor-reference.json';
const firstPartyLinearRigidRotorFixtureBytes = readFileSync(path.join(root, firstPartyLinearRigidRotorFixturePath));
const firstPartyLinearRigidRotorFixtureSha256 = sha256(firstPartyLinearRigidRotorFixtureBytes);
assert.equal(firstPartyLinearRigidRotorFixtureSha256, '49cba91e166156e235cc19abd4f13f4e216de3e11d4046d6a093b02eb01dfa94');
assert.equal(firstPartyLinearRigidRotorFixtureBytes.length, 2515);
assert.equal(firstPartyLinearRigidRotorFixtureBytes.includes(0x0d), false);
const firstPartyLinearRigidRotorFixture = JSON.parse(firstPartyLinearRigidRotorFixtureBytes.toString('utf8'));
assert.equal(firstPartyLinearRigidRotorFixture.schema, 1);
assert.deepEqual(firstPartyLinearRigidRotorFixture.cases.map(item => item.name),
  ['two-one-dalton-sites','symmetric-three-site-linear','translated-unequal-diatomic-linear']);
assert.deepEqual(firstPartyLinearRigidRotorFixture.cases.map(item => Object.keys(item.input)), Array(3).fill(
  ['name','coordinatesAngstrom','massesDalton','siteLabels','maximumJ']));
assert.equal(firstPartyLinearRigidRotorFixture.comparisonTolerance.absoluteCmInverse, '1e-12');
assert.equal(firstPartyLinearRigidRotorFixture.comparisonTolerance.relative, '2e-13');
assert.equal(firstPartyGnmCorrelationFixture.cases.length, 5);
assert.equal(firstPartyGnmCorrelationFixture.tolerances.absoluteNormalizedCorrelation, 1e-9);
assert.equal(firstPartyGnmCorrelationFixture.tolerances.absoluteCovariance, 1e-9);
const massWeightedAnmCases = [{"id":"mass-anm-tetrahedron-unit-full","input":{"name":"mass-anm-tetrahedron-unit-full","coordinatesAngstrom":[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]],"cutoffAngstrom":3,"modeCount":6,"springScale":1,"relativeMasses":[1,1,1,1]},"expectedFullResultMetricCount":17,"referenceMetricCount":16,"spectralAndAngularMetricCount":12,"exactCountMetricCount":4,"coordinateScalarCount":12,"residualUpperBound":4e-09},{"id":"mass-anm-tetrahedron-uniform4-full","input":{"name":"mass-anm-tetrahedron-uniform4-full","coordinatesAngstrom":[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]],"cutoffAngstrom":3,"modeCount":6,"springScale":1,"relativeMasses":[4,4,4,4]},"expectedFullResultMetricCount":17,"referenceMetricCount":16,"spectralAndAngularMetricCount":12,"exactCountMetricCount":4,"coordinateScalarCount":12,"residualUpperBound":1e-09},{"id":"mass-anm-tetrahedron-heavy-apex-full","input":{"name":"mass-anm-tetrahedron-heavy-apex-full","coordinatesAngstrom":[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]],"cutoffAngstrom":3,"modeCount":6,"springScale":1,"relativeMasses":[4,1,1,1]},"expectedFullResultMetricCount":17,"referenceMetricCount":16,"spectralAndAngularMetricCount":12,"exactCountMetricCount":4,"coordinateScalarCount":12,"residualUpperBound":4e-09},{"id":"mass-anm-tetrahedron-heavy-apex-lowest-pair","input":{"name":"mass-anm-tetrahedron-heavy-apex-lowest-pair","coordinatesAngstrom":[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]],"cutoffAngstrom":3,"modeCount":2,"springScale":1,"relativeMasses":[4,1,1,1]},"expectedFullResultMetricCount":9,"referenceMetricCount":8,"spectralAndAngularMetricCount":4,"exactCountMetricCount":4,"coordinateScalarCount":12,"residualUpperBound":4e-09},{"id":"mass-anm-tetrahedron-heavy-apex-spring4","input":{"name":"mass-anm-tetrahedron-heavy-apex-spring4","coordinatesAngstrom":[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]],"cutoffAngstrom":3,"modeCount":6,"springScale":4,"relativeMasses":[4,1,1,1]},"expectedFullResultMetricCount":17,"referenceMetricCount":16,"spectralAndAngularMetricCount":12,"exactCountMetricCount":4,"coordinateScalarCount":12,"residualUpperBound":1.6e-08}];
assert.deepEqual(massWeightedAnmCases.map(item => item.referenceMetricCount + item.coordinateScalarCount), [28, 28, 28, 20, 28]);
assert.equal(massWeightedAnmCases.reduce((sum, item) => sum + item.referenceMetricCount + item.coordinateScalarCount, 0), 132);
assert.deepEqual(massWeightedAnmCases.map(item => Object.keys(item.input)), Array(5).fill(['name','coordinatesAngstrom','cutoffAngstrom','modeCount','springScale','relativeMasses']));
assert.deepEqual(massWeightedAnmCases.map(item => item.id), ["mass-anm-tetrahedron-unit-full", "mass-anm-tetrahedron-uniform4-full", "mass-anm-tetrahedron-heavy-apex-full", "mass-anm-tetrahedron-heavy-apex-lowest-pair", "mass-anm-tetrahedron-heavy-apex-spring4"] );
assert.deepEqual(massWeightedAnmCases.map(item => item.spectralAndAngularMetricCount), [12,12,12,4,12]);
assert.deepEqual(massWeightedAnmCases.map(item => item.exactCountMetricCount), [4,4,4,4,4]);
assert.equal(massWeightedAnmCases.length, 5);
const massWeightedAnmTolerances = { eigenvaluesAndAngularFactorsAbsolute: 1e-9, relative: 0, suppliedCoordinatesAbsolute: 1e-12, suppliedCoordinatesRelative: 0, countsLabelsUnitsEdgesShapes: 'exact' };
const firstPartyAnmFixturePath = 'tests/fixtures/first-party-anm-tetrahedron-reference.json';
const firstPartyAnmFixtureBytes = readFileSync(path.join(root, firstPartyAnmFixturePath));
const firstPartyAnmFixtureSha256 = sha256(firstPartyAnmFixtureBytes);
assert.equal(firstPartyAnmFixtureSha256, '91c84fb9700f0a151305a8c60eda1948cacd6145d5351fd3ff9297d397cbf4f1', 'frozen first-party ANM reference fixture changed');
const firstPartyAnmFixture = JSON.parse(firstPartyAnmFixtureBytes.toString('utf8'));
assert.deepEqual(firstPartyAnmFixture.inputsExactlyFiveFields, ['name', 'coordinatesAngstrom', 'cutoffAngstrom', 'modeCount', 'springScale']);
assert.equal(firstPartyAnmFixture.positiveCases.length, 2);
assert.equal(firstPartyAnmFixture.negativeCases.length, 3);
assert.equal(firstPartyAnmFixture.tolerances.positiveEigenvaluesAbsolute, 1e-9);
assert.equal(firstPartyAnmFixture.tolerances.relativeFluctuationsAbsolute, 1e-9);
const firstPartyDistanceGeometryFixturePath = 'tests/fixtures/first-party-distance-geometry-reference.json';
const firstPartyDistanceGeometryFixtureBytes = readFileSync(path.join(root, firstPartyDistanceGeometryFixturePath));
const firstPartyDistanceGeometryFixtureSha256 = sha256(firstPartyDistanceGeometryFixtureBytes);
assert.equal(firstPartyDistanceGeometryFixtureSha256, '8a36548a096718208f1e391cec4910e740bf1ab132091f75bd963d9a4c33ffe4', 'frozen complete-distance-geometry fixture changed');
const firstPartyDistanceGeometryFixture = JSON.parse(firstPartyDistanceGeometryFixtureBytes.toString('utf8'));
assert.equal(firstPartyDistanceGeometryFixture.positiveCases.length, 4);
assert.equal(firstPartyDistanceGeometryFixture.negativeCases.length, 2);
assert.equal(firstPartyDistanceGeometryFixture.tolerances.positiveEigenvaluesAbsoluteAngstrom2, 1e-9);
assert.equal(firstPartyDistanceGeometryFixture.tolerances.normalizedSquaredDistanceReconstructionMaximum, 1e-9);
const firstPartyProperSuperpositionFixturePath = 'tests/fixtures/first-party-proper-rigid-superposition-reference.json';
const firstPartyProperSuperpositionFixtureBytes = readFileSync(path.join(root, firstPartyProperSuperpositionFixturePath));
const firstPartyProperSuperpositionFixtureSha256 = sha256(firstPartyProperSuperpositionFixtureBytes);
assert.equal(firstPartyProperSuperpositionFixtureSha256, 'c706f4716327ab14b288fc20dd0bd218f9fab213ec33a01d6261504630b52acd', 'frozen first-party proper-superposition fixture changed');
const firstPartyProperSuperpositionFixture = JSON.parse(firstPartyProperSuperpositionFixtureBytes.toString('utf8'));
assert.deepEqual(firstPartyProperSuperpositionFixture.inputProtocol.exactFields, ['name', 'sourceCoordinatesAngstrom', 'targetCoordinatesAngstrom', 'siteLabels']);
assert.equal(firstPartyProperSuperpositionFixture.cases.length, 4);
assert.equal(firstPartyProperSuperpositionFixture.negativeCases.length, 1);
assert.equal(firstPartyProperSuperpositionFixture.frozenTolerances.rotationMatrixAbsolute, '1e-9');
assert.equal(firstPartyProperSuperpositionFixture.frozenTolerances.translationAngstromAbsolute, '1e-9');
assert.equal(firstPartyProperSuperpositionFixture.frozenTolerances.rmsdAngstromAbsolute, '1e-9');
assert.equal(firstPartyProperSuperpositionFixture.frozenTolerances.perPairResidualDistanceAngstromAbsolute, '1e-9');
const firstPartyWeightedProperSuperpositionFixturePath = 'tests/fixtures/first-party-weighted-proper-superposition-reference.json';
const firstPartyWeightedProperSuperpositionFixtureBytes = readFileSync(path.join(root, firstPartyWeightedProperSuperpositionFixturePath));
const firstPartyWeightedProperSuperpositionFixtureSha256 = sha256(firstPartyWeightedProperSuperpositionFixtureBytes);
assert.equal(firstPartyWeightedProperSuperpositionFixtureSha256, 'b7d45d107dd895e7e8255cc619913b0f7319725eac6e57eb40df1fe82c2da3d2', 'frozen weighted proper-superposition fixture changed');
const firstPartyWeightedProperSuperpositionFixture = JSON.parse(firstPartyWeightedProperSuperpositionFixtureBytes.toString('utf8'));
assert.equal(firstPartyWeightedProperSuperpositionFixture.cases.length, 4);
assert.deepEqual(firstPartyWeightedProperSuperpositionFixture.cases.map(item => item.id), ['weighted-tetra-exact-rigid','weighted-axis-compromise','weighted-axis-compromise-scale2','weighted-axis-reflection-proper-only']);
assert.deepEqual(firstPartyWeightedProperSuperpositionFixture.cases.map(item => item.numericReferenceScalarCountPerActorPhase), [17,25,25,25]);
assert.equal(firstPartyWeightedProperSuperpositionFixture.numericReferenceScalarCountPerActorPhase, 92);
assert.equal(firstPartyWeightedProperSuperpositionFixture.conditionalBothActorsBothPhasesReferenceScalarCount, 368);
assert.deepEqual(firstPartyWeightedProperSuperpositionFixture.frozenTolerances.alignedCoordinatesAngstromAbsolute, '1e-9');
const firstPartyProperSuperpositionObliquePath = 'tests/fixtures/first-party-proper-rigid-superposition-oblique-reference.json';
const firstPartyProperSuperpositionObliqueBytes = readFileSync(path.join(root, firstPartyProperSuperpositionObliquePath));
const firstPartyProperSuperpositionObliqueSha256 = sha256(firstPartyProperSuperpositionObliqueBytes);
assert.equal(firstPartyProperSuperpositionObliqueSha256, 'e801ebf99bf3f02e0f0043e08e5e06b6ef49e5fc908e8eac3ee62bb5bcb8919b', 'frozen supplemental oblique superposition fixture changed');
assert.equal(firstPartyProperSuperpositionObliqueBytes.length, 1945, 'supplemental oblique fixture must use its pinned LF serialization');
const firstPartyProperSuperpositionOblique = JSON.parse(firstPartyProperSuperpositionObliqueBytes.toString('utf8'));
assert.equal(firstPartyProperSuperpositionOblique.RMSD, 0);
const firstPartyMassInertiaFixturePath = 'tests/fixtures/first-party-mass-inertia-reference.json';
const firstPartyMassInertiaFixtureBytes = readFileSync(path.join(root, firstPartyMassInertiaFixturePath));
const firstPartyMassInertiaFixtureSha256 = sha256(firstPartyMassInertiaFixtureBytes);
assert.equal(firstPartyMassInertiaFixtureSha256, 'c67720e480b8d60cbd1d141a042332d9f7ad21106c92d885f3df2726c65103a3', 'frozen first-party mass-inertia reference changed');
const firstPartyMassInertiaFixture = JSON.parse(firstPartyMassInertiaFixtureBytes.toString('utf8'));
assert.equal(firstPartyMassInertiaFixture.cases.length, 6);
assert.equal(firstPartyMassInertiaFixture.outputProtocol.metricCount, 15);
assert.deepEqual(firstPartyMassInertiaFixture.inputProtocol.exactFields, ['name', 'coordinatesAngstrom', 'massesDalton', 'siteLabels']);
const firstPartyMassInertiaDiagnosticPath = 'tests/fixtures/first-party-mass-inertia-small-transverse-reference.json';
const firstPartyMassInertiaDiagnosticBytes = readFileSync(path.join(root, firstPartyMassInertiaDiagnosticPath));
const firstPartyMassInertiaDiagnosticSha256 = sha256(firstPartyMassInertiaDiagnosticBytes);
assert.equal(firstPartyMassInertiaDiagnosticSha256, '6500293ecb83b2f1db069be4a829685366b7ec221a11f41347e4478a881f93e0', 'small-transverse diagnostic fixture changed');
const firstPartyMassInertiaDiagnostic = JSON.parse(firstPartyMassInertiaDiagnosticBytes.toString('utf8'));
assert.match(firstPartyMassInertiaDiagnostic.state, /diagnostic regression after source inspection before root execution; not held-out/u);
assert.equal(firstPartyMassInertiaDiagnostic.tolerance.absolute, 1e-9);
assert.equal(firstPartyMassInertiaDiagnostic.tolerance.relative, 1e-10);
const firstPartyPointChargeFixturePath = 'tests/fixtures/first-party-point-charge-coulomb-reference.json';
const firstPartyPointChargeFixtureBytes = readFileSync(path.join(root, firstPartyPointChargeFixturePath));
const firstPartyPointChargeFixtureSha256 = sha256(firstPartyPointChargeFixtureBytes);
assert.equal(firstPartyPointChargeFixtureSha256, '230a832790474ab0318de757c3978953788a2af17208beabbe3ad750f6398003', 'frozen first-party point-charge reference changed');
assert.equal(firstPartyPointChargeFixtureBytes.length, 58182, 'point-charge reference must retain exact LF bytes');
assert.equal(firstPartyPointChargeFixtureBytes.includes(0x0d), false, 'point-charge fixture must be LF-only');
const firstPartyCoulombProbeFixturePath = 'tests/fixtures/first-party-coulomb-field-probes-reference.json';
const firstPartyCoulombProbeFixtureBytes = readFileSync(path.join(root, firstPartyCoulombProbeFixturePath));
const firstPartyCoulombProbeFixtureSha256 = sha256(firstPartyCoulombProbeFixtureBytes);
assert.equal(firstPartyCoulombProbeFixtureSha256, 'f0cbb43bf31680b3a81a081858fd46ce97b88b6c23a19a5b34eeac15a5dd102b', 'frozen Coulomb probe reference changed');
assert.equal(firstPartyCoulombProbeFixtureBytes.length, 108742);
assert.equal(firstPartyCoulombProbeFixtureBytes.includes(0x0d), false, 'Coulomb probe fixture must be LF-only');
const firstPartyCoulombProbeFixture = JSON.parse(firstPartyCoulombProbeFixtureBytes.toString('utf8'));
assert.equal(firstPartyCoulombProbeFixture.cases.length, 4);
assert.equal(firstPartyCoulombProbeFixture.countSummary.orderedMetricValues, 108);
assert.equal(firstPartyCoulombProbeFixture.countSummary.centeredCoordinateComponents, 48);
const firstPartyPointChargeFixture = JSON.parse(firstPartyPointChargeFixtureBytes.toString('utf8'));
assert.deepEqual(firstPartyPointChargeFixture.model.inputContract.exactKeys, ['name', 'coordinatesReduced', 'chargesReduced', 'siteLabels']);
assert.equal(firstPartyPointChargeFixture.cases.length, 4);
assert.equal(firstPartyPointChargeFixture.countSummary.orderedMetricValues, 84);
assert.equal(firstPartyPointChargeFixture.countSummary.centeredCoordinateComponents, 30);
assert.equal(firstPartyPointChargeFixture.toleranceRule.energyPotentialForceTorqueVirialAbsolute, 1e-12);
assert.equal(firstPartyPointChargeFixture.toleranceRule.energyPotentialForceTorqueVirialRelative, 1e-10);
const firstPartyDebyeFixturePath = 'tests/fixtures/first-party-debye-point-scattering-reference.json';
const firstPartyDebyeFixtureBytes = readFileSync(path.join(root, firstPartyDebyeFixturePath));
const firstPartyDebyeFixtureSha256 = sha256(firstPartyDebyeFixtureBytes);
assert.equal(firstPartyDebyeFixtureSha256, 'f4ed5a6cde02a644cc48c4da0be6263d8707a6e8cb40c8b6b45cb24dd32f9581', 'frozen first-party Debye reference changed');
assert.equal(firstPartyDebyeFixtureBytes.length, 48707, 'Debye reference must retain exact LF bytes');
assert.equal(firstPartyDebyeFixtureBytes.includes(0x0d), false, 'Debye fixture must be LF-only');
const firstPartyDebyeFixture = JSON.parse(firstPartyDebyeFixtureBytes.toString('utf8'));
assert.equal(firstPartyDebyeFixture.schema, 'crystaldeveloper.debye-point-scattering-reference.v1');
assert.equal(firstPartyDebyeFixture.caseCount, 4);
assert.equal(firstPartyDebyeFixture.orderedMetricCount, 28);
assert.equal(firstPartyDebyeFixture.centeredCoordinateComponentCount, 30);
assert.equal(firstPartyDebyeFixture.tolerances.siteCount.absolute, 0);
assert.equal(firstPartyDebyeFixture.tolerances.totalWeight.absolute, 1e-12);
assert.equal(firstPartyDebyeFixture.tolerances.intensity.absolute, 1e-12);
assert.equal(firstPartyDebyeFixture.tolerances.intensity.relative, 1e-10);
assert.equal(firstPartyDebyeFixture.tolerances.centeredCoordinate.absolute, 1e-10);
assert.deepEqual(firstPartyDebyeFixture.cases.map(item => item.expectedOutput.metrics.length), [7, 7, 7, 7]);
assert.deepEqual(firstPartyDebyeFixture.cases.map(item => item.input.coordinatesReduced.length * 3), [6, 6, 9, 9]);

const firstPartyPairHistogramFixturePath = 'tests/fixtures/first-party-pair-distance-histogram-reference.json';
const firstPartyPairHistogramFixtureBytes = readFileSync(path.join(root, firstPartyPairHistogramFixturePath));
const firstPartyPairHistogramFixtureSha256 = sha256(firstPartyPairHistogramFixtureBytes);
assert.equal(firstPartyPairHistogramFixtureSha256, '78f29379a53d26e2f639d256a67f6b5608c57ca473b51a56171bb268b8c381be', 'frozen pair-distance histogram reference changed');
assert.equal(firstPartyPairHistogramFixtureBytes.length, 3291, 'pair-distance histogram fixture must retain exact bytes');
assert.equal(firstPartyPairHistogramFixtureBytes.includes(0x0d), false, 'pair-distance histogram fixture must be LF-only');
const firstPartyPairHistogramFixture = JSON.parse(firstPartyPairHistogramFixtureBytes.toString('utf8'));
assert.equal(firstPartyPairHistogramFixture.schema, 'crystaldeveloper.first-party-pair-distance-histogram-reference.v1');
assert.equal(firstPartyPairHistogramFixture.cases.length, 4);
assert.deepEqual(firstPartyPairHistogramFixture.cases.map(item => item.id), [
  'integer-square-distance-interior-bin-fixture', 'interior-edge-and-final-edge-boundary-fixture',
  'coincident-pair-underflow-and-overflow-accounting', 'coincident-pair-included-at-first-edge',
]);
assert.deepEqual(firstPartyPairHistogramFixture.cases.map(item => item.expected.totalUnorderedPairCount), [6, 3, 6, 1]);
const firstPartySphereUnionFixturePath = 'tests/fixtures/first-party-sphere-union-area-reference.json';
const firstPartySphereUnionFixtureBytes = readFileSync(path.join(root, firstPartySphereUnionFixturePath));
const firstPartySphereUnionFixtureSha256 = sha256(firstPartySphereUnionFixtureBytes);
assert.equal(firstPartySphereUnionFixtureSha256, '42dbe097002714db3ed67515af035df83f2d9b0e2e4802aaeed690710e3a5df2', 'frozen sphere-union reference changed');
assert.equal(firstPartySphereUnionFixtureBytes.length, 3415, 'sphere-union fixture must retain exact bytes');
assert.equal(firstPartySphereUnionFixtureBytes.includes(0x0d), false, 'sphere-union fixture must be LF-only');
const firstPartySphereUnionFixture = JSON.parse(firstPartySphereUnionFixtureBytes.toString('utf8'));
assert.equal(firstPartySphereUnionFixture.schema, 'crystaldeveloper.first-party-sphere-union-area-reference.v2');
assert.equal(firstPartySphereUnionFixture.cases.length, 7);
assert.deepEqual(firstPartySphereUnionFixture.cases.map(item => item.id), [
  'single-expanded-sphere', 'disjoint-spheres', 'unequal-concentric-containment',
  'equal-partial-overlap-x-axis', 'equal-partial-overlap-oblique-axis',
  'near-concentric-radii-at-origin', 'near-concentric-radii-translated',
]);
const sphereUnionFixtureSourceGate = { sourceOnly: true, path: firstPartySphereUnionFixturePath,
  bytes: firstPartySphereUnionFixtureBytes.length, sha256: firstPartySphereUnionFixtureSha256,
  caseIds: firstPartySphereUnionFixture.cases.map(item => item.id),
  note: 'Pinned analytic and fixed-overlap references for owned source/browser checks. The fixture body is not copied into the public site.' };
const firstPartyCoulombMatrixSpectrumFixturePath = 'tests/fixtures/first-party-coulomb-matrix-spectrum-reference.json';
const firstPartyCoulombMatrixSpectrumFixtureBytes = readFileSync(path.join(root, firstPartyCoulombMatrixSpectrumFixturePath));
const firstPartyCoulombMatrixSpectrumFixtureSha256 = sha256(firstPartyCoulombMatrixSpectrumFixtureBytes);
assert.equal(firstPartyCoulombMatrixSpectrumFixtureSha256, 'fa55020b365649a3967bb5bf55f8f65d2979eb775663002ad398be85f5e39f00', 'frozen Coulomb-spectrum reference changed');
assert.equal(firstPartyCoulombMatrixSpectrumFixtureBytes.length, 1944, 'Coulomb-spectrum fixture must retain exact bytes');
assert.equal(firstPartyCoulombMatrixSpectrumFixtureBytes.includes(0x0d), false, 'Coulomb-spectrum fixture must be LF-only');
const firstPartyCoulombMatrixSpectrumFixture = JSON.parse(firstPartyCoulombMatrixSpectrumFixtureBytes.toString('utf8'));
assert.equal(firstPartyCoulombMatrixSpectrumFixture.schema, 'crystaldeveloper.first-party-coulomb-matrix-spectrum-reference.v1');
assert.deepEqual(firstPartyCoulombMatrixSpectrumFixture.cases.map(item => item.id), [
  'homonuclear-hydrogen-pair', 'equilateral-hydrogen-trimer-degenerate-spectrum',
]);
const firstPartyCoulombMatrixSpectrumSourceGate = { sourceOnly: true, path: firstPartyCoulombMatrixSpectrumFixturePath,
  bytes: firstPartyCoulombMatrixSpectrumFixtureBytes.length, sha256: firstPartyCoulombMatrixSpectrumFixtureSha256,
  caseIds: firstPartyCoulombMatrixSpectrumFixture.cases.map(item => item.id),
  note: 'Frozen analytic development references for owned checks only. The fixture body is not copied into the public site.' };

const rdkitDescriptorFixturePath = 'tests/fixtures/rdkit-descriptors-reference.json';
const rdkitDescriptorFixtureBytes = readFileSync(path.join(root, rdkitDescriptorFixturePath));
const rdkitDescriptorFixtureSha256 = sha256(rdkitDescriptorFixtureBytes);
assert.equal(rdkitDescriptorFixtureSha256, '57354a3e1087813f7995f2937be883f463e4f94782743c9ba9eaafb033e8d37f', 'hand-authored RDKit descriptor fixture changed');
assert.equal(rdkitDescriptorFixtureBytes.includes(0x0d), false, 'RDKit descriptor fixture must be LF-only');
const rdkitDescriptorFixture = JSON.parse(rdkitDescriptorFixtureBytes.toString('utf8'));
assert.equal(rdkitDescriptorFixture.schema, 'rdkit-supplied-structure-descriptor-fixture/v1');
assert.deepEqual(rdkitDescriptorFixture.inputProtocol.exactFields, ['molBlock']);
assert.deepEqual(rdkitDescriptorFixture.cases.map(item => item.id), ['rdkit-water-v2000', 'rdkit-methane-v2000', 'rdkit-ethene-v2000']);
assert.deepEqual(rdkitDescriptorFixture.cases.map(item => [item.atomCount, item.bondCount, item.expectedAverageMolecularWeightDa]), [[3,2,18.015],[5,4,16.043],[6,5,28.054]]);
assert.equal(rdkitDescriptorFixture.tolerances.averageMolecularWeightDaAbsolute, 0.001);
const rdkitDescriptorSourceGate = { sourceOnly: true, path: rdkitDescriptorFixturePath, bytes: rdkitDescriptorFixtureBytes.length,
  sha256: rdkitDescriptorFixtureSha256, caseIds: rdkitDescriptorFixture.cases.map(item => item.id),
  explicitAtomCounts: rdkitDescriptorFixture.cases.map(item => item.atomCount), explicitBondCounts: rdkitDescriptorFixture.cases.map(item => item.bondCount),
  independentMassReferencesDa: rdkitDescriptorFixture.cases.map(item => item.expectedAverageMolecularWeightDa),
  absoluteToleranceDa: rdkitDescriptorFixture.tolerances.averageMolecularWeightDaAbsolute, rawBrowserObservations: 0,
  note: 'Original hand sums from conventional rounded atomic weights, not observed RDKit outputs. This source gate does not qualify the runtime or route.' };
const firstPartyHuckelFusedFixturePath = 'tests/fixtures/huckel-fused-graph-reference.json';
const firstPartyHuckelFusedFixtureBytes = readFileSync(path.join(root, firstPartyHuckelFusedFixturePath));
const firstPartyHuckelFusedFixtureSha256 = sha256(firstPartyHuckelFusedFixtureBytes);
assert.equal(firstPartyHuckelFusedFixtureSha256, 'db99fdbf12d6fd2aa6b406122244af857ebd8a743d59573e428e25ff38418b31', 'frozen fused-graph Hückel reference changed');
assert.equal(firstPartyHuckelFusedFixtureBytes.length, 74731, 'fused-graph Hückel reference must retain exact source bytes');
assert.equal(firstPartyHuckelFusedFixtureBytes.includes(0x0d), false, 'fused-graph Hückel reference must be LF-only');
const firstPartyHuckelFusedFixture = JSON.parse(firstPartyHuckelFusedFixtureBytes.toString('utf8'));
assert.equal(firstPartyHuckelFusedFixture.schema, 'crystaldeveloper.huckel-fused-graph-independent-reference.v1');
assert.equal(firstPartyHuckelFusedFixture.cases.length, 2);
assert.deepEqual(firstPartyHuckelFusedFixture.cases.map(item => item.input.name), ['fused-six-six-c10', 'fused-five-seven-c10']);
assert.deepEqual(firstPartyHuckelFusedFixture.cases.map(item => item.expectedMetricsExcludingResidual.length), [37, 37]);
assert.deepEqual(firstPartyHuckelFusedFixture.cases.map(item => item.scalarCounts.suppliedCoordinateComponents), [30, 30]);
assert.equal(firstPartyHuckelFusedFixture.tolerances.orbitalEnergyEv, 1e-9);
assert.equal(firstPartyHuckelFusedFixture.tolerances.sitePopulation, 1e-9);
assert.equal(firstPartyHuckelFusedFixture.tolerances.bondOrder, 1e-9);

// This exact source-only fixture is read from tests/fixtures and is never staged into dist.
const openChemLibVarietyFixturePath = 'tests/fixtures/openchemlib-mmff94-variety-contract.json';
const openChemLibVarietyFixtureBytes = readFileSync(path.join(root, openChemLibVarietyFixturePath));
const openChemLibVarietyFixtureSha256 = sha256(openChemLibVarietyFixtureBytes);
assert.equal(openChemLibVarietyFixtureSha256, '467cb199e2791ddbafaa4572e9aa98ae4ba25e21141365adf1b268d83b38a5bf', 'OpenChemLib variety contract must retain exact frozen bytes');
assert.equal(openChemLibVarietyFixtureBytes.length, 2040, 'OpenChemLib variety contract must retain exact frozen bytes');
assert.equal(openChemLibVarietyFixtureBytes.includes(0x0d), false, 'OpenChemLib variety contract must retain LF bytes');
const openChemLibVarietyFixture = JSON.parse(openChemLibVarietyFixtureBytes.toString('utf8'));
assert.equal(openChemLibVarietyFixture.schema, 'crystaldeveloper.openchemlib-mmff94-variety-contract.v2');
assert.deepEqual(openChemLibVarietyFixture.cases.map(item => item.id), ['ocl-methane','ocl-ethane','ocl-cyclopropane','ocl-benzene','ocl-aniline-mmff94s','ocl-aniline-mmff94s-plus']);
const firstPartyMorseBondGraphFixturePath = 'tests/fixtures/first-party-morse-bond-graph-reference.json';
const firstPartyMorseBondGraphFixtureBytes = readFileSync(path.join(root, firstPartyMorseBondGraphFixturePath));
const firstPartyMorseBondGraphFixtureSha256 = sha256(firstPartyMorseBondGraphFixtureBytes);
assert.equal(firstPartyMorseBondGraphFixtureSha256, '54b79e005231f84fe0c23318bedf4a9d75123f3decde31e34d87ec56ffbbbc4c', 'frozen first-party Morse bond graph reference changed');
assert.equal(firstPartyMorseBondGraphFixtureBytes.length, 60236, 'Morse reference must retain exact frozen bytes');
assert.equal(firstPartyMorseBondGraphFixtureBytes.includes(0x0d), false, 'Morse reference must retain LF bytes');
const firstPartyMorseBondGraphFixture = JSON.parse(firstPartyMorseBondGraphFixtureBytes.toString('utf8'));
assert.equal(firstPartyMorseBondGraphFixture.schema, 'crystaldeveloper.first-party-morse-bond-graph-reference.v1');
assert.equal(firstPartyMorseBondGraphFixture.state, 'exposed-analytic-development-reference-not-target-or-browser-observations');
assert.deepEqual(firstPartyMorseBondGraphFixture.cases.map(item => item.id), [
  'morse-equilibrium-pair', 'morse-stretched-pair', 'morse-compressed-pair', 'morse-three-four-five-triangle',
]);
assert.deepEqual(firstPartyMorseBondGraphFixture.cases.map(item => item.metricsInContractOrder.length), [21, 21, 21, 31]);
assert.deepEqual(firstPartyMorseBondGraphFixture.cases.map(item => item.centeredCoordinates.length * 3), [6, 6, 6, 9]);
assert.equal(firstPartyMorseBondGraphFixture.countSummary.metricValuesPerActorPhase, 94);
assert.equal(firstPartyMorseBondGraphFixture.countSummary.coordinateComponentsPerActorPhase, 27);
assert.equal(firstPartyMorseBondGraphFixture.countSummary.combinedScalarReferencesPerActorPhase, 121);
assert.equal(firstPartyMorseBondGraphFixture.countSummary.conditionalComparisonsBothActorsBothPhases, 484);
assert.deepEqual(firstPartyMorseBondGraphFixture.frozenTolerance.metrics, {
  absolute: 1e-11, relative: 1e-10, rule: 'abs(actual-reference)<=absolute+relative*abs(reference)',
});
assert.deepEqual(firstPartyMorseBondGraphFixture.frozenTolerance.coordinates, { absolute: 1e-12, relative: 0 });
assert.deepEqual(firstPartyMorseBondGraphFixture.frozenTolerance.exactCountsAndInputParameters, { absolute: 0, relative: 0 });
const firstPartySignedTorsionFixturePath = 'tests/fixtures/first-party-signed-torsion-geometry-reference.json';
const firstPartySignedTorsionFixtureBytes = readFileSync(path.join(root, firstPartySignedTorsionFixturePath));
const firstPartySignedTorsionFixtureSha256 = sha256(firstPartySignedTorsionFixtureBytes);
assert.equal(firstPartySignedTorsionFixtureSha256, 'd6ddbe62a0ade9bfc3bd3cc473a0deb32574478b211ef99d8dc2c5a0d58e7a56', 'frozen signed-torsion reference changed');
assert.equal(firstPartySignedTorsionFixtureBytes.length, 111621, 'signed-torsion fixture must retain exact LF bytes');
assert.equal(firstPartySignedTorsionFixtureBytes.includes(0x0d), false, 'signed-torsion fixture must be LF-only');
const firstPartySignedTorsionFixture = JSON.parse(firstPartySignedTorsionFixtureBytes.toString('utf8'));
assert.equal(firstPartySignedTorsionFixture.caseCount, 6);
assert.equal(firstPartySignedTorsionFixture.metricScalarCount, 28);
assert.equal(firstPartySignedTorsionFixture.centeredCoordinateScalarCount, 84);
assert.deepEqual(firstPartySignedTorsionFixture.cases.map(item => item.metrics.length), [4, 4, 4, 4, 4, 8]);
assert.deepEqual(firstPartySignedTorsionFixture.cases.map(item => item.input.torsions.length), [1, 1, 1, 1, 1, 2]);

const openmmLJCuratedFixturePath = 'tests/fixtures/openmm-lj-curated-reference.json';
const openmmLJCuratedFixtureBytes = readFileSync(path.join(root, openmmLJCuratedFixturePath));
const openmmLJCuratedFixtureSha256 = sha256(openmmLJCuratedFixtureBytes);
assert.equal(openmmLJCuratedFixtureSha256, 'e369866f9c6ac5fccad987d3bf1672cdf01b13472f187927f3aba8f6fee2bd7d', 'frozen OpenMM LJ curated fixture changed');
assert.equal(openmmLJCuratedFixtureBytes.length, 8302, 'OpenMM LJ fixture must retain its exact LF bytes');
const openmmLJCuratedFixture = JSON.parse(openmmLJCuratedFixtureBytes.toString('utf8'));
assert.equal(openmmLJCuratedFixture.cases.length, 4);
assert.equal(openmmLJCuratedFixture.prospectiveTolerances.energyAbsoluteKjMol, 1e-7);
assert.equal(openmmLJCuratedFixture.prospectiveTolerances.energyRelative, 1e-10);
assert.equal(openmmLJCuratedFixture.prospectiveTolerances.forceAbsoluteKjMolNm, 1e-6);
assert.equal(openmmLJCuratedFixture.prospectiveTolerances.forceRelative, 1e-10);
assert.equal(openmmLJCuratedFixture.prospectiveTolerances.coordinateAbsoluteAngstrom, 1e-8);
const lammpsLJCuratedFixturePath = 'tests/fixtures/lammps-lj-curated-reference.json';
const lammpsLJCuratedFixtureBytes = readFileSync(path.join(root, lammpsLJCuratedFixturePath));
const lammpsLJCuratedFixtureSha256 = sha256(lammpsLJCuratedFixtureBytes);
assert.equal(lammpsLJCuratedFixtureSha256, 'fa97bc574efdcfcfbb516a5b39a12640ad4e055edfbb3f2aa3a32075852181e0', 'frozen LAMMPS LJ curated fixture changed');
assert.equal(lammpsLJCuratedFixtureBytes.length, 24323, 'LAMMPS LJ fixture must retain its exact LF bytes');
const lammpsLJCuratedFixture = JSON.parse(lammpsLJCuratedFixtureBytes.toString('utf8'));
assert.equal(lammpsLJCuratedFixture.cases.length, 4);
assert.ok(lammpsLJCuratedFixture.cases.every(item => item.metrics.length === 7));
const harmonicValenceFixturePath = 'tests/fixtures/lammps-harmonic-valence-reference.json';
const harmonicValenceFixtureBytes = readFileSync(path.join(root, harmonicValenceFixturePath));
const harmonicValenceFixtureSha256 = sha256(harmonicValenceFixtureBytes);
assert.equal(harmonicValenceFixtureSha256, '59502e763f862de9f3cb6d6b6f1465d00cc168fae8713d5db4a542841b12b724');
assert.equal(harmonicValenceFixtureBytes.length, 47417);
const harmonicValenceFixture = JSON.parse(harmonicValenceFixtureBytes.toString('utf8'));
assert.equal(harmonicValenceFixture.cases.length, 4);
assert.ok(harmonicValenceFixture.cases.every(item => item.metrics.length === 3));
assert.equal(harmonicValenceFixture.metricScalarCount, 12);
assert.equal(harmonicValenceFixture.centeredCoordinateScalarCount, 30);
const firstPartyGraphAutomorphismFixturePath = 'tests/fixtures/first-party-graph-automorphism-reference.json';
const firstPartyGraphAutomorphismFixtureBytes = readFileSync(path.join(root, firstPartyGraphAutomorphismFixturePath));
const firstPartyGraphAutomorphismFixtureSha256 = sha256(firstPartyGraphAutomorphismFixtureBytes);
assert.equal(firstPartyGraphAutomorphismFixtureSha256, '55389de6eb09f46cb69e0a7935070266512f31ad364b904855a7dbc47c6c7291');
assert.equal(firstPartyGraphAutomorphismFixtureBytes.length, 19764);
assert.equal(firstPartyGraphAutomorphismFixtureBytes.includes(0x0d), false);
const firstPartyGraphAutomorphismFixture = JSON.parse(firstPartyGraphAutomorphismFixtureBytes.toString('utf8'));
assert.equal(firstPartyGraphAutomorphismFixture.schema, 'crystaldeveloper.first-party-graph-automorphism-reference.v1');
assert.equal(firstPartyGraphAutomorphismFixture.counts.metricsPerActorPerPhase, 62);
assert.equal(firstPartyGraphAutomorphismFixture.counts.coordinateComponentsPerActorPerPhase, 42);
assert.equal(firstPartyGraphAutomorphismFixture.counts.combinedComparisonsPerActorPerPhase, 104);
assert.equal(firstPartyGraphAutomorphismFixture.counts.conditionalBothActorsBothPhases, 416);
assert.deepEqual(firstPartyGraphAutomorphismFixture.cases.map(item => item.id), ['path3-uncolored','triangle-uncolored','cycle4-uncolored','cycle4-alternating-classes']);
// The old R1 inventory is preserved as provenance. It describes the original
// workbench build and is expressly superseded for final-site path claims.
const priorInventory = JSON.parse(readFileSync(path.join(dist, 'asset-inventory.json'), 'utf8'));
const priorRelease = JSON.parse(readFileSync(path.join(dist, 'release.json'), 'utf8'));
const notices = JSON.parse(readFileSync(path.join(dist, 'third-party/notices.json'), 'utf8'));
const rendererNotice = notices.components.find(component => component.name === '3dmol');
assert.ok(rendererNotice && rendererNotice.licenses?.length > 0, 'pinned renderer license text must be retained');
function walk(directory, collected = [], prefix = '') {
  for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
    assert.ok(!entry.isSymbolicLink(), 'published tree must not contain symlinks');
    const relative = prefix + entry.name;
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(absolute, collected, relative + '/');
    else {
      const stat = lstatSync(absolute);
      assert.ok(stat.isFile() && stat.nlink === 1, 'published files must be ordinary single-link files');
      const bytes = readFileSync(absolute);
      assert.ok(bytes.length <= 100 * 1024 * 1024, 'individual published file exceeds size bound');
      collected.push({ path: relative, bytes: bytes.length, sha256: sha256(bytes) });
    }
  }
  return collected;
}
setBuildDiagnosticContext('site-inventory');
let emittedSolverCatalogueBytes = solverCatalogueBytes;
let emittedSolverCatalogue = solverCatalogue;
if (publicRights) {
  const projected = projectPublicSolverCatalogue(solverCatalogue, root);
  assert.deepEqual(projected.withheld, withheldRuntimes);
  emittedSolverCatalogue = projected.catalogue;
  emittedSolverCatalogueBytes = Buffer.from(JSON.stringify(emittedSolverCatalogue, null, 2) + '\n');
  writeFileSync(solverCataloguePath, emittedSolverCatalogueBytes);
  writeFileSync(path.join(dist, 'dataviewer/solvers/public-runtime-availability.mjs'),
    `export const WITHHELD_PUBLIC_SOLVERS = Object.freeze(${JSON.stringify(withheldRuntimes.map(item => item.id))});\n`);
}
const files = walk(dist);
const publicInventoryCheck = rightsProfile === PUBLIC_RIGHTS_PROFILE
  ? checkPublicSiteInventory({ root: dist, files, stages: { selectedSolverAssets, highsLPAssets,
    webgpuMdAssets, solverPackages, qftRuntime, publicSolverRuntimes } }) : null;
const record = {
  schema: 1,
  ...(publicInventoryCheck ? { publicInventoryCheck } : {}),
  application: 'Crystal DataViewer + CrystalDeveloper workbench',
  source: { repository: process.env.GITHUB_REPOSITORY, ref: process.env.GITHUB_REF, commit: process.env.GITHUB_SHA,
    workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT },
  nativeBuild: { profile: 'r1', releaseId: priorRelease.releaseId, releasePath: 'release.json',
    releaseSHA256: sha256(readFileSync(path.join(dist, 'release.json'))) },
  routes: { portal: 'index.html', dataViewer: 'dataviewer/index.html', workbench: 'workbench.html',
    basePath: '/crystal-developer/' },
  supersedes: { path: 'asset-inventory.json', status: 'original-workbench-build-inventory; not the final-site inventory',
    originalInventorySHA256: sha256(readFileSync(path.join(dist, 'asset-inventory.json'))),
    originalInventoryFiles: priorInventory.files?.length ?? null,
    note: 'The preserved native R1 release metadata and asset inventory describe the pre-portal workbench build. site-inventory.json below describes the final published site.' },
  dataviewer3Dmol: { package: '3dmol@3.0.0', sourcePath: 'node_modules/3dmol/build/3Dmol-min.js',
    publishedPath: 'assets/dataviewer-3dmol.js', sha256: sha256(readFileSync(path.join(molDir, 'dataviewer-3dmol.js'))),
    declaredLicense: rendererNotice.declaredLicense, licenseTextStatus: rendererNotice.licenseTextStatus,
    licenseTexts: rendererNotice.licenses, noticesPath: 'third-party/notices.json' },
  browserSolverPackages: { manifestPath: 'assets/solvers/packages.json',
    manifestSHA256: sha256(readFileSync(path.join(dist, 'assets/solvers/packages.json'))),
    packages: solverPackages.packages,
    qftRuntime, publicSolverRuntimes, selectedSolverAssets, highsLPAssets, webgpuMdAssets,
    note: 'Separate pinned numerical engines. Stored orbital-library records below remain acquired data, not solver output.' },
  projectLicense: { sourcePath: 'LICENSE', publishedPath: 'LICENSE', bytes: projectLicenseBytes.length,
    sha256: sha256(projectLicenseBytes), declaredLicense: 'MIT', exactCopy: true },
  solverCatalogue: { path: 'dataviewer/solvers/catalogue.json', sha256: sha256(emittedSolverCatalogueBytes),
    candidateCount: emittedSolverCatalogue.candidates.length, implementedCount: emittedSolverCatalogue.candidates.filter(candidate => candidate.implementationStatus === 'implemented').length,
    researchOnlyCount: emittedSolverCatalogue.candidates.filter(candidate => candidate.implementationStatus === 'research-only').length,
    skippedCount: emittedSolverCatalogue.candidates.filter(candidate => candidate.implementationStatus === 'skipped').length,
    firstPartyCoulombFieldProbeSourceGate: { sourceOnly: true, path: firstPartyCoulombProbeFixturePath,
      bytes: firstPartyCoulombProbeFixtureBytes.length, sha256: firstPartyCoulombProbeFixtureSha256,
      caseIds: firstPartyCoulombProbeFixture.cases.map(item => item.id),
      metricCountsPerCase: firstPartyCoulombProbeFixture.cases.map(item => item.metricsInContractOrder.length),
      centeredCoordinateComponentsPerCase: firstPartyCoulombProbeFixture.cases.map(item => item.centeredCoordinates.length * 3),
      numericReferenceScalarsPerActorPhase: 156, metricValuesPerActorPhase: 108, centeredCoordinateComponentsPerActorPhase: 48,
      conditionalBothActorsBothPhases: 624,
      tolerances: firstPartyCoulombProbeFixture.materializedTolerancesByType,
      note: 'Frozen reduced-unit analytical query-probe expectations for source and browser checks; fixture remains source-only and is not published.' },
    firstPartyGnmVerificationFixtures: { sourceOnly: true, files: firstPartyGnmFixtures,
      note: 'Hash-bound fixtures used by the hosted Chrome checker; the prior 1CRN regression data is not copied into the public site bundle.' },
    firstPartyGnmCorrelationVerification: { sourceOnly: true, path: 'tests/fixtures/first-party-gnm-correlation-reference-v2.json',
      bytes: 38489, sha256: '31d2fd78c30b4639d5a385d7c4290e006000d4cea3eb954da47d7133afaa259b',
      caseCount: firstPartyGnmCorrelationFixture.cases.length, normalizedCorrelationTolerance: firstPartyGnmCorrelationFixture.tolerances.absoluteNormalizedCorrelation,
      covarianceTolerance: firstPartyGnmCorrelationFixture.tolerances.absoluteCovariance,
      note: 'Frozen independent exact correlation rows and covariance matrices for source/browser verification; fixture remains source-only.' },
    firstPartyGraphAutomorphismSourceGate: {
      sourceOnly: true, path: firstPartyGraphAutomorphismFixturePath,
      bytes: firstPartyGraphAutomorphismFixtureBytes.length, sha256: firstPartyGraphAutomorphismFixtureSha256,
      caseIds: firstPartyGraphAutomorphismFixture.cases.map(item => item.id),
      metricValuesPerActorPhase: firstPartyGraphAutomorphismFixture.counts.metricsPerActorPerPhase,
      coordinateComponentsPerActorPhase: firstPartyGraphAutomorphismFixture.counts.coordinateComponentsPerActorPerPhase,
      combinedComparisonsPerActorPhase: firstPartyGraphAutomorphismFixture.counts.combinedComparisonsPerActorPerPhase,
      conditionalBothActorsBothPhases: firstPartyGraphAutomorphismFixture.counts.conditionalBothActorsBothPhases,
      rawBrowserObservations: 0,
      note: 'Frozen finite graph descriptor expectations; fixture remains source-only and is not copied into the public bundle.' },
    openChemLibVarietySourceGate: { sourceOnly: true, path: openChemLibVarietyFixturePath,
      bytes: openChemLibVarietyFixtureBytes.length, sha256: openChemLibVarietyFixtureSha256,
      caseIds: openChemLibVarietyFixture.cases.map(item => item.id),
      expectedExplicitAtomCounts: openChemLibVarietyFixture.cases.map(item => item.expectedExplicitAtoms),
      units: openChemLibVarietyFixture.units, tolerances: openChemLibVarietyFixture.tolerances,
      numericEnergyReferences: 0, publicBundleCopy: false,
      note: 'Source-only structural expectations for six bounded OCL chooser inputs; no target energies are frozen and the fixture is not copied into the public bundle.' },
    firstPartyMorseBondGraphSourceGate: {
      sourceOnly: true,
      path: firstPartyMorseBondGraphFixturePath,
      bytes: firstPartyMorseBondGraphFixtureBytes.length,
      sha256: firstPartyMorseBondGraphFixtureSha256,
      caseIds: firstPartyMorseBondGraphFixture.cases.map(item => item.id),
      metricValuesPerActorPhase: firstPartyMorseBondGraphFixture.countSummary.metricValuesPerActorPhase,
      coordinateComponentsPerActorPhase: firstPartyMorseBondGraphFixture.countSummary.coordinateComponentsPerActorPhase,
      combinedScalarReferencesPerActorPhase: firstPartyMorseBondGraphFixture.countSummary.combinedScalarReferencesPerActorPhase,
      conditionalComparisonsBothActorsBothPhases: firstPartyMorseBondGraphFixture.countSummary.conditionalComparisonsBothActorsBothPhases,
      tolerances: firstPartyMorseBondGraphFixture.frozenTolerance,
      note: 'Exposed original Decimal-derived analytic development references for the four bounded Morse graph inputs. Source-only; not copied into dist, not blind validation, and not molecular-accuracy evidence.',
    },
    firstPartyHuckelFusedGraphFixture: { sourceOnly: true, path: firstPartyHuckelFusedFixturePath,
      bytes: firstPartyHuckelFusedFixtureBytes.length, sha256: firstPartyHuckelFusedFixtureSha256,
      cases: firstPartyHuckelFusedFixture.cases.map(item => item.input.name),
      analyticMetricsPerCase: firstPartyHuckelFusedFixture.cases.map(item => item.scalarCounts.analyticScalars),
      exactCountMetricsPerCase: firstPartyHuckelFusedFixture.cases.map(item => item.scalarCounts.exactCountMetrics),
      suppliedCoordinateComponentsPerCase: firstPartyHuckelFusedFixture.cases.map(item => item.scalarCounts.suppliedCoordinateComponents),
      note: 'Frozen original analytic development references for two supplied fused carbon pz graphs; source-only and not copied into the public bundle.' },
    firstPartyAnmVerificationFixture: { sourceOnly: true, path: firstPartyAnmFixturePath,
      bytes: firstPartyAnmFixtureBytes.length, sha256: firstPartyAnmFixtureSha256,
      positiveCases: firstPartyAnmFixture.positiveCases.length, negativeCases: firstPartyAnmFixture.negativeCases.length,
      tolerances: firstPartyAnmFixture.tolerances,
      note: 'Frozen first-party tetrahedron analytical reference used by the hosted Chrome checker; the fixture remains source-only.' },
    firstPartyMassWeightedAnmSourceGate: { sourceOnly: true, referenceSha256: '19494be4185ab7532f6e03e45831703ff7c0a65c2c8a378f9ab5ebc7273b2fa1',
      referenceMetricCountsPerCase: massWeightedAnmCases.map(item => item.referenceMetricCount), fullResultMetricCountsPerCase: massWeightedAnmCases.map(item => item.expectedFullResultMetricCount),
      cases: massWeightedAnmCases.map(item => item.id), spectralAndAngularMetricCounts: massWeightedAnmCases.map(item => item.spectralAndAngularMetricCount),
      exactCountMetricCounts: massWeightedAnmCases.map(item => item.exactCountMetricCount), suppliedCoordinateScalarsPerCase: massWeightedAnmCases.map(item => item.coordinateScalarCount),
      expectedScalarComparisonsPerActorPhase: 132, conditionalComparisonsBothActorsBothPhases: 528, residualDiagnosticsPerActorPhase: massWeightedAnmCases.length,
      tolerances: massWeightedAnmTolerances,
      note: 'These are frozen analytical source-gate expectations. They are not observed browser, native, or release results.' },
    archivedCandidateCount: solverCatalogue.archivedCandidates.length,
    archivedCandidateIds: solverCatalogue.archivedCandidates.map(candidate => candidate.id),
    firstPartyDistanceGeometryFixture: { sourceOnly: true, path: firstPartyDistanceGeometryFixturePath, bytes: firstPartyDistanceGeometryFixtureBytes.length, sha256: firstPartyDistanceGeometryFixtureSha256, positiveCases: firstPartyDistanceGeometryFixture.positiveCases.length, negativeCases: firstPartyDistanceGeometryFixture.negativeCases.length, tolerances: firstPartyDistanceGeometryFixture.tolerances, note: 'Frozen complete-matrix distance-geometry analytical fixture used by the hosted Chrome checker; source-only.' },
    firstPartyProperSuperpositionFixtures: { sourceOnly: true,
      primary: { path: firstPartyProperSuperpositionFixturePath, bytes: firstPartyProperSuperpositionFixtureBytes.length, sha256: firstPartyProperSuperpositionFixtureSha256,
        positiveCases: firstPartyProperSuperpositionFixture.cases.length, negativeCases: firstPartyProperSuperpositionFixture.negativeCases.length,
        tolerances: firstPartyProperSuperpositionFixture.frozenTolerances },
      supplementalOblique: { path: firstPartyProperSuperpositionObliquePath, bytes: firstPartyProperSuperpositionObliqueBytes.length, sha256: firstPartyProperSuperpositionObliqueSha256,
        role: 'script-only supplemental proper-rotation reference; not an additional curated UI example' },
      weightedExtension: { sourceOnly: true, path: firstPartyWeightedProperSuperpositionFixturePath, bytes: firstPartyWeightedProperSuperpositionFixtureBytes.length,
        sha256: firstPartyWeightedProperSuperpositionFixtureSha256, cases: firstPartyWeightedProperSuperpositionFixture.cases.map(item => item.id),
        numericReferenceScalarsPerActorPhase: 92, conditionalBothActorsBothPhases: 368,
        tolerances: firstPartyWeightedProperSuperpositionFixture.frozenTolerances,
        note: 'Frozen analytic expectations for the optional relative-weight extension; source-only and not a native/runtime observation.' },
      note: 'Frozen first-party exact coordinate-registration references for source and hosted Chrome checks; fixtures remain source-only.' },
    firstPartyMassInertiaFixtures: { sourceOnly: true,
      primary: { path: firstPartyMassInertiaFixturePath, bytes: firstPartyMassInertiaFixtureBytes.length, sha256: firstPartyMassInertiaFixtureSha256,
        cases: firstPartyMassInertiaFixture.cases.length, metricCount: firstPartyMassInertiaFixture.outputProtocol.metricCount,
        tolerances: firstPartyMassInertiaFixture.frozenProspectiveTolerances },
      smallTransverseDiagnostic: { path: firstPartyMassInertiaDiagnosticPath, bytes: firstPartyMassInertiaDiagnosticBytes.length,
        sha256: firstPartyMassInertiaDiagnosticSha256, role: 'post-inspection numerical-stability diagnostic; not a curated example',
        componentTolerance: firstPartyMassInertiaDiagnostic.tolerance },
      note: 'The exact source-only mass-inertia fixtures remain out of the public site bundle.' },
    firstPartyLinearRigidRotorSourceGate: { sourceOnly: true, path: firstPartyLinearRigidRotorFixturePath,
      bytes: firstPartyLinearRigidRotorFixtureBytes.length, sha256: firstPartyLinearRigidRotorFixtureSha256,
      caseNames: firstPartyLinearRigidRotorFixture.cases.map(item => item.name),
      exactInputKeys: firstPartyLinearRigidRotorFixture.cases.map(item => Object.keys(item.input)),
      tolerance: firstPartyLinearRigidRotorFixture.comparisonTolerance,
      publicBundleCopy: false, hostedRuntimeQualification: false,
      note: 'Three source-only Decimal-derived analytic reference inputs for an original supplied-point-mass rigid-rotor method. The source gate does not qualify a packaged or published runtime.' },
    firstPartyPointChargeCoulombFixture: { sourceOnly: true, path: firstPartyPointChargeFixturePath,
      bytes: firstPartyPointChargeFixtureBytes.length, sha256: firstPartyPointChargeFixtureSha256,
      cases: firstPartyPointChargeFixture.cases.length, metricValuesPerCase: firstPartyPointChargeFixture.cases.map(item => item.metricsInContractOrder.length),
      centeredCoordinateComponents: firstPartyPointChargeFixture.countSummary.centeredCoordinateComponents,
      tolerances: firstPartyPointChargeFixture.materializedTolerancesByType,
      note: 'Frozen exact-rational source fixture for original reduced point-charge calculations; fixture remains source-only and is not copied into the public bundle.' },
    firstPartyPairDistanceHistogramFixture: { sourceOnly: true, path: firstPartyPairHistogramFixturePath,
      bytes: firstPartyPairHistogramFixtureBytes.length, sha256: firstPartyPairHistogramFixtureSha256,
      cases: firstPartyPairHistogramFixture.cases.map(item => item.id),
      rawPairCountTotals: firstPartyPairHistogramFixture.cases.map(item => item.expected.totalUnorderedPairCount),
      note: 'Frozen hand-derived source-only raw unordered point-pair bin-count references; not copied into the public bundle and not an RDF/PDF or chemistry claim.' },
    firstPartyDebyePointScatteringFixture: { sourceOnly: true, path: firstPartyDebyeFixturePath,
      bytes: firstPartyDebyeFixtureBytes.length, sha256: firstPartyDebyeFixtureSha256,
      cases: firstPartyDebyeFixture.cases.length, metricValues: firstPartyDebyeFixture.orderedMetricCount,
      centeredCoordinateComponents: firstPartyDebyeFixture.centeredCoordinateComponentCount,
      tolerances: firstPartyDebyeFixture.tolerances,
      note: 'Frozen interval-rigorous original analytical fixture; source-only and not copied into the public bundle. The fixed cases do not establish uniform-domain or experimental accuracy.' },
    openmmLJCuratedFixture: { sourceOnly: true, path: openmmLJCuratedFixturePath,
      bytes: openmmLJCuratedFixtureBytes.length, sha256: openmmLJCuratedFixtureSha256,
      cases: openmmLJCuratedFixture.cases.length, tolerances: openmmLJCuratedFixture.prospectiveTolerances,
      note: 'Frozen exact-rational two-site LJ references for source and hosted UI checks; fixture remains source-only.' },
    lammpsHarmonicValenceFixture: { sourceOnly: true, path: harmonicValenceFixturePath, bytes: harmonicValenceFixtureBytes.length, sha256: harmonicValenceFixtureSha256, cases: harmonicValenceFixture.cases.length, metricValues: harmonicValenceFixture.metricScalarCount, centeredCoordinateComponents: harmonicValenceFixture.centeredCoordinateScalarCount, tolerances: harmonicValenceFixture.comparison, note: 'Frozen source-only analytic reference for explicit reduced-unit static harmonic valence calculations; not copied into the public bundle and not a physical-accuracy claim.' },
    lammpsHarmonicDihedralSourceGate: { sourceOnly: true, caseIds: ['dihedral-cis-plus-n1', 'dihedral-trans-plus-n1', 'dihedral-orthogonal-minus-n2', 'dihedral-orthogonal-plus-n0', 'dihedral-cis-minus-n0', 'dihedral-two-components-mixed-bond'], expectedEnergyMetricsPerActorPhase: 24, expectedCenteredCoordinateComponentsPerActorPhase: 84, projectedComparisonsAcrossBothActorsAndPhases: 432, tolerance: { energyAbsolute: 1e-9, energyRelative: 0, centeredCoordinateAbsolute: 1e-12, centeredCoordinateRelative: 0 }, note: 'Expected checker inputs and analytic values are embedded in the source checker; these are source-enforced expectations, not observed runtime results or physical-accuracy evidence.' },
    lammpsLJCuratedFixture: { sourceOnly: true, path: lammpsLJCuratedFixturePath,
      bytes: lammpsLJCuratedFixtureBytes.length, sha256: lammpsLJCuratedFixtureSha256,
      cases: lammpsLJCuratedFixture.cases.length, metricCountPerCase: 7,
      tolerancePolicy: lammpsLJCuratedFixture.tolerancePolicy,
      note: 'Frozen analytic development references for the existing two-site reduced LJ route; fixture remains source-only and does not claim new-engine qualification or physical accuracy.' },
    firstPartySphereUnionReferenceSourceGate: sphereUnionFixtureSourceGate,
    rdkitDescriptorSourceGate,
    note: 'Current catalogue entries exclude separately preserved archived research history. Twenty-one routes are included in this candidate: seven upstream FOSS engines and fourteen previously qualified first-party legacy techniques. Molstar packaged and published Chrome qualification remains required before release. Three later custom first-party mathematical prototypes are skipped under the human-reviewed FOSS-only addition scope. Their local source and references remain retained but are excluded from the published browser files. RDKit remains held for its exact license-notice issue. Source fixture metadata is a source gate and is not runtime qualification.' },
  orbitalLibrary: { path: 'dataviewer/orbitals/library.json', sha256: sha256(orbitalManifestBytes),
    sourceRepository: orbitalManifest.sourceRepository, sourceRef: orbitalManifest.sourceRef,
    sourceCommit: orbitalManifest.sourceCommit, workflowRunId: orbitalManifest.workflowRunId,
    workflowRunAttempt: orbitalManifest.workflowRunAttempt,
    datasets: compactSiteReleaseDatasetSummary(orbitalSummary.datasets), datasetCount: orbitalSummary.datasets.length, fieldCount: orbitalSummary.fieldCount,
    signedOrbitalFieldCount: orbitalSummary.signedOrbitalCount, positiveDensityFieldCount: orbitalSummary.positiveDensityCount,
    retrievedDatasetCount: orbitalSummary.retrievedDatasetCount, archivedDatasetCount: orbitalSummary.archivedDatasetCount, noSolvers: true,
    cafesSpatial: { ...cafesSummary, sourceRunStatus: orbitalManifest.cafesSpatialCatalogue?.sourceRunStatus || 'retained local CC BY subset',
      sourceRecord: orbitalManifest.cafesSpatialDefaults?.source?.url, sourceDOI: orbitalManifest.cafesSpatialDefaults?.source?.doi,
      license: orbitalManifest.cafesSpatialDefaults?.license, sourceCatalogueCount: orbitalManifest.cafesSpatialCatalogue?.samples?.length ?? 0 },
    excludedDatasets: orbitalSummary.excludedDatasets,
    toolchain: orbitalManifest.toolchain, noticesPath: `dataviewer/orbitals/${orbitalManifest.notices}`,
    noticesSHA256: sha256(orbitalNoticesBytes), acquisitionEvidenceSHA256: sha256(readFileSync(orbitalEvidencePath)),
    note: 'This stored-field library contains acquired source data or hash-locked historical references; these fields are not outputs of a solver run in the release. Separate runnable browser adapters are listed under dataviewer/solvers/. Orbital amplitude and electron density remain separate quantities.' },
  payloadBeforeSiteMetadata: files,
  inventory: { path: 'site-inventory.json', coverage: 'all final published files except site-inventory.json itself',
    selfReference: 'The final inventory digest is retained in hosted workflow evidence.' },
};
writeJson('site-release.json', record);
const finalFiles = walk(dist);
const publishedBytes = finalFiles.reduce((sum, file) => sum + file.bytes, 0)
  + Buffer.byteLength(JSON.stringify({ schema: 1, release: 'site-release.json', source: record.source,
    excluded: ['site-inventory.json'], files: finalFiles }, null, 2) + '\n');
assert.ok(publishedBytes <= 250 * 1024 * 1024, 'final site exceeds the 250 MiB publication bound');
writeJson('site-inventory.json', { schema: 1, release: 'site-release.json',
  source: record.source, excluded: ['site-inventory.json'], files: finalFiles });

const inventoryBytes = readFileSync(path.join(dist, 'site-inventory.json'));
const releaseBytes = readFileSync(path.join(dist, 'site-release.json'));
assert.ok(JSON.parse(inventoryBytes).files.some(file => file.path === 'site-release.json'));
assert.ok(JSON.parse(inventoryBytes).files.some(file => file.path === 'index.html'));
assert.ok(JSON.parse(inventoryBytes).files.some(file => file.path === 'dataviewer/index.html'));
const result = { schema: 1, state: 'packaged', sourceCommit: process.env.GITHUB_SHA,
  route: 'index.html', files: finalFiles.length + 1, publishedBytes,
  releaseSHA256: sha256(releaseBytes), releaseMetadataBytes: releaseBytes.length,
  releaseMetadataSHA256: sha256(releaseBytes), orbitalLibraryPath: 'dataviewer/orbitals/library.json',
  orbitalLibraryBytes: orbitalManifestBytes.length, orbitalLibrarySHA256: sha256(orbitalManifestBytes),
  inventorySHA256: sha256(inventoryBytes),
  inventoryPath: 'dist/site-inventory.json', releasePath: 'dist/site-release.json' };
mkdirSync(evidenceDir, { recursive: true });
writeFileSync(path.join(evidenceDir, 'build.json'), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result));
