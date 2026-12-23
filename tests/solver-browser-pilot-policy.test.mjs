import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';

const workflow = readFileSync(new URL('../.github/workflows/solver-browser-pilot.yml', import.meta.url), 'utf8');
const pagesWorkflow = readFileSync(new URL('../.github/workflows/dataviewer-pages.yml', import.meta.url), 'utf8');
const publicProfileSource = readFileSync(new URL('../scripts/browser-solver-public-profile.mjs', import.meta.url), 'utf8');
const checker = readFileSync(new URL('../scripts/check-browser-solvers.mjs', import.meta.url), 'utf8');
const openChemLibAdapter = readFileSync(new URL('../dataviewer/solvers/adapters/openchemlib-adapter.mjs', import.meta.url), 'utf8');
const openChemLibWorker = readFileSync(new URL('../dataviewer/solvers/adapters/openchemlib-worker.mjs', import.meta.url), 'utf8');
const openChemLibEnsembleCore = readFileSync(new URL('../dataviewer/solvers/adapters/openchemlib-ensemble-core.mjs', import.meta.url), 'utf8');
const openChemLibInput = readFileSync(new URL('../dataviewer/solvers/adapters/openchemlib-input.mjs', import.meta.url), 'utf8');
const openChemLibSingle = readFileSync(new URL('../dataviewer/solvers/adapters/openchemlib-single.mjs', import.meta.url), 'utf8');
const adapterContractSource = readFileSync(new URL('../dataviewer/solvers/adapter-contract.mjs', import.meta.url), 'utf8');
const molstarViewContractSource = readFileSync(new URL('../dataviewer/solvers/adapters/molstar-view-contract.mjs', import.meta.url), 'utf8');
const adapterContractVmSource = adapterContractSource.replace(/^import .*validateMolstarTraceViews.*$/mu,
  'const validateMolstarTraceViews = (() => {' + molstarViewContractSource.replace(/^export /gmu, '') + ' return validateMolstarTraceViews; })();');
const properInputContractSource = readFileSync(new URL('../dataviewer/solvers/adapters/first-party-proper-superposition-contract.mjs', import.meta.url), 'utf8');
const weightedProperFixtureBytes = readFileSync(new URL('./fixtures/first-party-weighted-proper-superposition-reference.json', import.meta.url));
const siteBuilder = readFileSync(new URL('../scripts/build-dataviewer-site.mjs', import.meta.url), 'utf8');
const solverApp = readFileSync(new URL('../dataviewer/solvers/app.mjs', import.meta.url), 'utf8');
const researchCatalogue = JSON.parse(readFileSync(new URL('../dataviewer/solvers/catalogue.json', import.meta.url), 'utf8'));
const solverIndex = readFileSync(new URL('../dataviewer/solvers/index.html', import.meta.url), 'utf8');
const solverRegistry = readFileSync(new URL('../dataviewer/solvers/registry.mjs', import.meta.url), 'utf8');
const rdkitDescriptorContract = readFileSync(new URL('../dataviewer/solvers/adapters/rdkit-descriptors-contract.mjs', import.meta.url), 'utf8');
const rdkitDescriptorAdapter = readFileSync(new URL('../dataviewer/solvers/adapters/rdkit-descriptors-adapter.mjs', import.meta.url), 'utf8');
const rdkitDescriptorWorker = readFileSync(new URL('../dataviewer/solvers/adapters/rdkit-descriptors-worker-handler.mjs', import.meta.url), 'utf8');
const rdkitDescriptorBootstrap = readFileSync(new URL('../dataviewer/solvers/adapters/rdkit-descriptors-worker.js', import.meta.url), 'utf8');
const rdkitPackageStage = readFileSync(new URL('../scripts/stage-solver-packages.mjs', import.meta.url), 'utf8');
const rdkitPackageManifest = JSON.parse(readFileSync(new URL('../solver-pipeline/packages.json', import.meta.url), 'utf8'));
const rdkitHeldSpecification = JSON.parse(readFileSync(new URL('./fixtures/rdkit-held-package-specification.json', import.meta.url), 'utf8'));
const rdkitFixtureBytes = readFileSync(new URL('./fixtures/rdkit-descriptors-reference.json', import.meta.url));
const rdkitFixture = JSON.parse(rdkitFixtureBytes.toString('utf8'));
const solverReadme = readFileSync(new URL('../dataviewer/solvers/README.md', import.meta.url), 'utf8');
const coulombSpectrumContractSource = readFileSync(new URL('../dataviewer/solvers/adapters/first-party-coulomb-matrix-spectrum-contract.mjs', import.meta.url), 'utf8');
const pairHistogramContract = readFileSync(new URL('../dataviewer/solvers/adapters/first-party-pair-distance-histogram-contract.mjs', import.meta.url), 'utf8');
const pairHistogramCore = readFileSync(new URL('../dataviewer/solvers/adapters/first-party-pair-distance-histogram-core.mjs', import.meta.url), 'utf8');
const pairHistogramAdapter = readFileSync(new URL('../dataviewer/solvers/adapters/first-party-pair-distance-histogram-adapter.mjs', import.meta.url), 'utf8');
const pairHistogramPool = readFileSync(new URL('../dataviewer/solvers/adapters/first-party-pair-distance-histogram-pool.mjs', import.meta.url), 'utf8');
const pairHistogramValidation = readFileSync(new URL('../dataviewer/solvers/adapters/first-party-pair-distance-histogram-validation.mjs', import.meta.url), 'utf8');
const pairHistogramWorker = readFileSync(new URL('../dataviewer/solvers/adapters/first-party-pair-distance-histogram-worker.mjs', import.meta.url), 'utf8');
const harmonicContract = readFileSync(new URL('../dataviewer/solvers/adapters/openmm-harmonic-bond-contract.mjs', import.meta.url), 'utf8');
const openmmAngleFixtureBytes = readFileSync(new URL('./fixtures/openmm-harmonic-angle-curated-reference.json', import.meta.url));
const openmmAngleFixture = JSON.parse(openmmAngleFixtureBytes.toString('utf8'));
const coulombProbeFixtureBytes = readFileSync(new URL('./fixtures/first-party-coulomb-field-probes-reference.json', import.meta.url));
const coulombProbeFixture = JSON.parse(coulombProbeFixtureBytes.toString('utf8'));
const pointChargeContractSource = readFileSync(new URL('../dataviewer/solvers/adapters/first-party-point-charge-coulomb-contract.mjs', import.meta.url), 'utf8');
const pointChargeCoreSource = readFileSync(new URL('../dataviewer/solvers/adapters/first-party-point-charge-coulomb-core.mjs', import.meta.url), 'utf8');
const openChemLibVarietyFixtureBytes = readFileSync(new URL('./fixtures/openchemlib-mmff94-variety-contract.json', import.meta.url));
const openChemLibVarietyFixture = JSON.parse(openChemLibVarietyFixtureBytes.toString('utf8'));
assert.equal(createHash('sha256').update(openChemLibVarietyFixtureBytes).digest('hex'), '467cb199e2791ddbafaa4572e9aa98ae4ba25e21141365adf1b268d83b38a5bf');

const nmajsModeFixtureBytes = readFileSync(new URL('./fixtures/nmajs-gnm-mode-profile-reference.json', import.meta.url));
const nmajsModeFixtureSha256 = '0d80cb9b6121d2563100df2917168612eedf6325920d737eb0c043464ccbd303';
assert.equal(createHash('sha256').update(nmajsModeFixtureBytes).digest('hex'), nmajsModeFixtureSha256);
const nmajsModeFixture = JSON.parse(nmajsModeFixtureBytes.toString('utf8'));
const nmajsVarietyFixtureBytes = readFileSync(new URL('./fixtures/nmajs-gnm-analytical-variety-reference.json', import.meta.url));
const nmajsVarietyFixture = JSON.parse(nmajsVarietyFixtureBytes.toString('utf8'));
const nmajsVarietyFixtureSha256 = 'ddee582669c66b9844522ef18266028aede7e08cc1595c475b160c707c7e9a17';
assert.equal(createHash('sha256').update(nmajsVarietyFixtureBytes).digest('hex'), nmajsVarietyFixtureSha256);

test('retired OCL-only pilot is disabled after registry expansion', () => {
  assert.match(workflow, /workflow_dispatch:/u);
  assert.match(workflow, /if: false/u);
  assert.match(workflow, /QFT and its pinned runtime is acquired[\s\S]*?dataviewer-pages\.yml/u);
  assert.match(workflow, /Retired private molecular solver pilot/u);
});

test('OpenMM harmonic cases use existing human/script controls and the frozen core meaning', () => {
  for (const selector of ['input-json', 'curated-example', 'run-button', 'cancel-button', 'clear-button',
    'viewer-host', 'viewer-overlay', 'viewer-status', 'geometry-note', 'reset-camera']) {
    assert.match(solverIndex, new RegExp(`id="${selector}"`, 'u'), `existing solver page exposes #${selector}`);
  }
  assert.match(solverIndex, /CrystalSolvers\.run\(id,\s*input\)/u);
  assert.match(solverApp, /getCuratedExample/u);
  assert.match(solverApp, /window\.CrystalSolvers\s*=\s*Object\.freeze/u);
  assert.match(solverApp, /run:\s*runSolver/u);
  assert.match(solverApp, /renderNetwork\(result\.network, result\.pairMeasurement \?\? null, result\.forceVectors \?\? null, forceView\.enabled\)/u);
  assert.match(solverRegistry, /name: 'OpenMM · LJ, harmonic bond, and harmonic angle'/u);
  assert.match(solverRegistry, /run: runOpenMMVariant/u);
  assert.match(harmonicContract, /One explicitly supplied generic harmonic interaction; not inferred chemistry or a chemical bond assignment\./u);
  assert.match(harmonicContract, /\['OpenMM harmonic-bond potential energy', 'kJ\/mol'\]/u);
  assert.match(checker, /currentCuratedTotal, 108/u);
  assert.match(checker, /assert\.equal\(evidence\.checks\.length, publicProfile \? 181 - OMITTED_CHECKS\.length \+ 2 : 181,/u);
  assert.equal(openmmAngleFixture.cases.length, 4);
  assert.deepEqual(openmmAngleFixture.tolerances, { energyKjMol: 1e-9, forceKjMolNm: 1e-7, positionsAngstrom: 1e-8, relativeTolerance: 0 });
  assert.match(checker, /798c0fb4a655fa4a1028542fefe0cb9e5af24f6bb9b29bf13423359f0dce226f/u);
  for (const caseId of ['angle-equilibrium-right', 'angle-widened-sixty', 'angle-compressed-sixty', 'angle-stiffness-doubled-sixty']) {
    assert.ok(openmmAngleFixture.cases.some(item => item.id === caseId));
    assert.match(checker, new RegExp(caseId, 'u'));
  }
  assert.match(checker, /openmm-harmonic-angle-reference-fixture-and-four-inputs-are-bound/u);
  assert.match(checker, /openmm-harmonic-angle-four-cases-native-human-script-and-export-match-frozen-references/u);
  assert.match(checker, /conditionalReferenceComparisonsBothActorsBothPhases: 304/u);
  assert.match(checker, /separateDiagnosticComponentsPerActorPhase: 24/u);
  assert.match(checker, /conditionalDiagnosticsBothActorsBothPhases: 96/u);
  assert.match(checker, /MAX_JSON/u);
  assert.match(checker, /OpenMM three-site explicit harmonic-angle interaction/u);
  assert.match(checker, /Two arms of one explicitly supplied generic angle/u);
  assert.match(checker, /angleDiagnostics\(human\)/u);
  assert.match(checker, /angleDiagnostics\(scripted\)/u);
  assert.match(checker, /humanDiagnostics, scriptDiagnostics/u);
  assert.match(checker, /sceneInkMetrics\(sceneBytes, \{ region:/u);
  assert.match(checker, /viewer-overlay.*hidden/u);
  assert.match(checker, /GRAPH · INTERACTIVE 3D/u);
  assert.match(checker, /openmm-harmonic-valid-clear-immediate-cancel-invalid-clear/u);
  assert.match(checker, /Promise\.race\(\[Promise\.allSettled\(\[pending\]\), new Promise\(resolve => setTimeout\(\(\) => resolve\('timeout'\), 2000\)\)\]\)/u);
});

test('OpenChemLib ensemble keeps the historical rows and adds one bounded browser row', () => {
  assert.match(checker, /assert\.equal\(evidence\.checks\.length, publicProfile \? 181 - OMITTED_CHECKS\.length \+ 2 : 181,/u);
  assert.match(checker, /openchemlib-seeded-ensemble-human-script-finite-status-selected-xyz-parity/u);
  assert.match(checker, /assertOpenChemLibEnsembleResult/u);
  assert.match(checker, /conformerCount: 2/u);
  assert.match(checker, /Candidate seed \$\{seed\} energy change/u);
  assert.match(checker, /Number\.isFinite\(item\.value\)/u);
  assert.match(checker, /selectedXYZRendered: true/u);
  assert.match(pagesWorkflow, /tests\/openchemlib-ensemble\.test\.mjs/u);
  assert.match(openChemLibWorker, /openchemlib-ensemble-core\.mjs/u);
  assert.match(openChemLibEnsembleCore, /attempt\.energyChange = attempt\.minimizedEnergy - attempt\.initialEnergy/u);
  assert.match(openChemLibEnsembleCore, /nonfinite-energy-change/u);
  assert.match(openChemLibEnsembleCore, /Number\.isFinite\(attempt\.energyChange\)/u);
  assert.match(openChemLibEnsembleCore, /7=nonfinite dE/u);
  assert.match(openChemLibAdapter, /ENSEMBLE_TIMEOUT_MS = 45_000/u);
  assert.match(openChemLibAdapter, /clearTimeout\(timer\)/u);
  assert.match(openChemLibAdapter, /worker\.terminate\(\)/u);
  assert.match(openChemLibAdapter, /if \(conformerCount > 1\) request\.conformerCount/u);
  assert.match(siteBuilder, /cpSync\(path\.join\(root, 'dataviewer'\), path\.join\(dist, 'dataviewer'\), \{ recursive: true/u);
  assert.match(solverRegistry, /conformerCount/u);
  assert.match(solverReadme, /Candidates are not checked for uniqueness and may duplicate one another/u);
  assert.match(solverReadme, /not an exhaustive search, global minimum/u);
});
test('current solver browser checker covers all twenty-one candidate numeric and PNG checks', () => {
  assert.match(checker, /process\.env\.PAGES_URL/u);
  assert.match(checker, /process\.env\.EXPECTED_SOURCE_COMMIT/u);
  assert.match(checker, /https:\/\/wowo515151\.github\.io/u);
  assert.match(checker, /0\.957/u);
  assert.match(checker, /104\.5/u);
  assert.match(checker, /finalEnergy <= initialEnergy/u);
  assert.match(checker, /openchemlib-water-mmff94\.png/u);
  assert.match(checker, /actual-published-origin-read-only/u);
  assert.match(checker, /no-external-browser-requests/u);
  assert.match(checker, /AbortError/u);
  assert.match(checker, /CrystalSolvers\.run/u);
  assert.match(checker, /research-catalogue-list \.research-candidate/u);
  assert.match(checker, /sceneInk\.sceneInkPixels > 5_000/u);
  assert.match(checker, /qft-rhf-sto3g-h2\.png/u);
  assert.match(checker, /qft-h2-rhf-sto3g-matches-independent-energy-reference-and-separated-xyz/u);
  assert.match(checker, /independent H2 RHF\/STO-3G energy reference/u);
  assert.match(checker, /scf/i);
  assert.match(checker, /water-mmff94-numeric-and-independent-geometry-reference/u);
  assert.match(checker, /successful-human-result-followed-by-malformed-json-clears-output-export-and-geometry-without-clear/u);
  assert.match(checker, /successful-human-result-followed-by-adapter-contract-rejection-clears-output-export-and-geometry-without-clear/u);
  assert.match(pagesWorkflow, /tests\/solver-output-lifecycle\.test\.mjs/u);
  assert.match(pagesWorkflow, /tests\/first-party-sphere-union-area\.test\.mjs/u);
  assert.match(pagesWorkflow, /tests\/first-party-sphere-union-area-adapter\.test\.mjs/u);
  assert.match(pagesWorkflow, /tests\/first-party-sphere-union-area-result\.test\.mjs/u);
  assert.match(checker, /nmajs-path-and-triangle-match-independent-graph-spectrum-fluctuation-and-contact-references/u);
  assert.match(checker, /nmajs-gnm-path\.png/u);
  assert.match(checker, /openmm-lj-energy-force-units-script-parity-and-changed-separation/u);
  assert.match(checker, /openmm-lj-pair\.png/u);
  assert.match(checker, /lammps-analytic-pair-minimum-float32-transport-changed-input-and-human-script-parity/u);
  assert.match(checker, /lammps-curated-analytic-reference-fixture-is-frozen-and-bound/u);
  assert.match(checker, /lammps-four-curated-cases-match-frozen-analytic-references-with-human-script-and-export/u);
  assert.match(checker, /lammps-lj-pair\.png/u);
  assert.match(checker, /lammps-harmonic-valence\.png/u);
  for (const caseId of ['dihedral-cis-plus-n1', 'dihedral-trans-plus-n1', 'dihedral-orthogonal-minus-n2', 'dihedral-orthogonal-plus-n0', 'dihedral-cis-minus-n0', 'dihedral-two-components-mixed-bond']) assert.match(checker, new RegExp(`lammps-harmonic-${caseId}\\.png`, 'u'));
  assert.match(checker, /lammps-harmonic-dihedral-six-frozen-cases-and-six-key-inputs-bound/u);
  assert.match(checker, /lammps-harmonic-dihedral-six-cases-human-script-metrics-coordinates-export-and-contained-scenes/u);
  assert.match(checker, /projectedObservedScalarsAcrossBuildAndDeployedPhases: 432/u);
  assert.match(siteBuilder, /lammpsHarmonicDihedralSourceGate/u);
  assert.match(solverRegistry, /normal Chrome checks require four independent native energy values and include n=0 cases/u);
  for (const record of ['lammps-harmonic-reference-fixture-pinned-and-four-cases-bound', 'lammps-harmonic-curated-choices-show-exact-schema-and-existing-lj-choice-remains', 'lammps-harmonic-four-cases-human-script-metrics-coordinates-and-export-parity', 'lammps-harmonic-human-view-shows-centered-finite-caller-sites-without-edges', 'lammps-harmonic-invalid-topology-rejected-and-clears-stale-output', 'lammps-harmonic-accessors-and-tojson-rejected-with-zero-invocations', 'lammps-harmonic-cancel-error-clear-and-same-origin-worker-csp']) assert.match(checker, new RegExp(record, 'u'));
  assert.match(pagesWorkflow, /tests\/lammps-harmonic-valence\.test\.mjs/u);
  assert.match(checker, /webgpu-q-cpu-h2-reference-decomposition-script-parity-changed-geometry-and-scope-error/u);
  assert.match(checker, /webgpu-q-cpu-h2\.png/u);
  assert.match(checker, /openchemlib-water-mmff94\.png/u);
  assert.match(checker, /published-nmajs-manifest-and-exact-runtime-files/u);
  assert.match(checker, /published-openmm-manifest-and-exact-runtime-files/u);
  assert.match(checker, /published-webgpu-q-manifest-binds-cpu-bundle/u);
  assert.match(checker, /huckel-pi-benzene\.png/u);
  assert.match(checker, /huckel-benzene-human-and-script-match-frozen-spectrum-populations-bond-orders-and-graph/u);
  assert.match(checker, /first-party-huckel-fused-graph-reference-fixture-is-frozen-and-bound/u);
  assert.match(checker, /check\(`huckel-\$\{input\.name\}-human-script-match-frozen-metrics-coordinates-and-graph`/u);
  assert.match(checker, /\['fused-six-six-c10', 'fused-five-seven-c10'\]/u);
  assert.match(checker, /huckel-fused-six-six\.png/u);
  assert.match(checker, /huckel-fused-five-seven\.png/u);
  assert.match(checker, /huckel-open-c6-chain-matches-full-frozen-spectrum-populations-and-caller-edge-order/u);
  assert.match(checker, /huckel-square-c4-partial-frontier-degeneracy-is-rejected-without-stale-or-exportable-results/u);
  assert.match(checker, /huckel-cancellation-and-clear-remove-worker-results-and-geometry/u);
  assert.match(checker, /first-party-gnm-cube\.png/u);
  assert.match(checker, /first-party-gnm-cube-human-script-export-and-contained-labeled-3d-match-analytic-reference/u);
  assert.match(checker, /first-party-gnm-changed-cutoff-matches-24-contact-spectrum-and-fluctuation-reference/u);
  assert.match(checker, /first-party-gnm-disconnected-graph-rejects-and-clears-result-export-and-viewer/u);
  assert.match(checker, /first-party-gnm-partial-degenerate-mode-selection-rejects-without-stale-result/u);
  assert.match(checker, /first-party-gnm-cancel-and-clear-abort-worker-and-remove-result-and-geometry/u);
  assert.match(checker, /first-party-gnm-human-reference-row-selection-matches-frozen-correlations-and-preserves-fluctuation-view/u);
  assert.match(checker, /first-party-gnm-script-correlation-rows-cover-remaining-frozen-cases-and-derived-covariances/u);
  assert.match(checker, /first-party-gnm-reference-choice-clears-result-and-no-row-restores-four-field-output/u);
  assert.match(checker, /first-party-gnm-requested-zero-variance-and-invalid-reference-clear-without-manual-clear/u);
  assert.match(checker, /first-party-gnm-malformed-manual-json-disables-selector-without-rewrite/u);
  assert.match(checker, /first-party-gnm-prior-1crn-regression-matches-contact-set-full-spectrum-invariants-and-frozen-fluctuations/u);
  assert.match(checker, /first-party-anm-tetrahedron\.png/u);
  assert.match(checker, /first-party-anm-tetrahedron-human-script-export-and-contained-labeled-3d-match-frozen-reference/u);
  assert.match(checker, /ANM license notice must resolve to the project MIT license/u);
  assert.match(checker, /first-party-anm-gamma2-matches-double-spectrum-and-half-fluctuation-reference/u);
  assert.match(checker, /first-party-anm-disconnected-planar-extra-mode-and-partial-degeneracy-reject-without-stale-output/u);
  assert.match(checker, /first-party-anm-cancel-and-clear-remove-worker-result-and-geometry/u);
  assert.match(checker, /first-party-anm-mass-weighted-reference-cases-and-tolerances-are-bound/u);
  assert.match(checker, /first-party-anm-five-mass-weighted-human-script-export-cases-match-frozen-reference-and-contained-3d/u);
  assert.match(checker, /19494be4185ab7532f6e03e45831703ff7c0a65c2c8a378f9ab5ebc7273b2fa1/u);
  assert.match(solverRegistry, /runFirstPartyANMVariant/u);
  assert.match(solverRegistry, /relativeMasses/u);
  assert.match(siteBuilder, /massWeightedAnmCases/);
  assert.match(siteBuilder, /firstPartyMassWeightedAnmSourceGate/u);
  assert.match(siteBuilder, /0\), 132\)/u);
  assert.match(checker, /Math\.abs\(actual\.value - expected\.value\) <= 1e-9/u);
  assert.match(checker, /<= 1e-12/u);
  assert.match(checker, /conditionalBothActorsBothPhases:528/u);

  for (const name of ['mass-anm-tetrahedron-unit-full','mass-anm-tetrahedron-uniform4-full','mass-anm-tetrahedron-heavy-apex-full','mass-anm-tetrahedron-heavy-apex-lowest-pair','mass-anm-tetrahedron-heavy-apex-spring4']) assert.match(checker, new RegExp(name, 'u'));
  for (const name of ['first-party-anm-mass-unit-full.png','first-party-anm-mass-uniform4-full.png','first-party-anm-mass-heavy-apex-full.png','first-party-anm-mass-heavy-apex-lowest-pair.png','first-party-anm-mass-heavy-apex-spring4.png']) assert.match(checker, new RegExp(name.replaceAll('.', '\\.'), 'u'));

  assert.match(checker, /first-party-distance-geometry-tetrahedron-human-script-export-and-contained-labeled-3d-match-frozen-reference/u);
  assert.match(checker, /first-party-distance-geometry-non-euclidean-rank-four-and-invalid-input-reject-without-stale-output/u);
  assert.match(checker, /first-party-distance-geometry-cancel-and-clear-abort-worker-and-remove-output-and-geometry/u);
  assert.match(checker, /first-party-distance-geometry-same-origin-worker-strict-csp-remains-clean/u);
  assert.match(checker, /first-party-proper-superposition-frozen-exact-fixtures-and-tolerances/u);
  assert.match(checker, /first-party-proper-superposition-four-human-script-positive-fixtures-export-and-contained-labeled-points/u);
  assert.match(checker, /first-party-proper-superposition-supplemental-oblique-script-case-matches-frozen-general-quaternion-reference/u);
  assert.match(checker, /first-party-proper-superposition-collinear-collapsed-and-extra-field-errors-clear-success-without-manual-clear/u);
  assert.match(checker, /first-party-proper-superposition-cancel-and-clear-remove-worker-result-export-and-geometry/u);
  assert.match(checker, /first-party-proper-superposition-same-origin-worker-strict-csp-remains-clean/u);
  assert.match(checker, /first-party-proper-superposition\.png/u);
  assert.match(checker, /first-party-weighted-proper-superposition-frozen-reference-fixture-is-bound/u);
  assert.match(checker, /first-party-proper-superposition-four-weighted-human-script-export-cases-match-frozen-reference/u);
  assert.match(checker, /first-party-proper-superposition-weighted-invalid-and-nonunique-inputs-clear-success-without-manual-clear/u);
  assert.match(siteBuilder, /firstPartyWeightedProperSuperpositionFixtureSha256/u);
  assert.match(siteBuilder, /b7d45d107dd895e7e8255cc619913b0f7319725eac6e57eb40df1fe82c2da3d2/u);
  assert.match(checker, /assert\.equal\(evidence\.checks\.length, publicProfile \? 181 - OMITTED_CHECKS\.length \+ 2 : 181,/u);
  assert.match(checker, /first-party-mass-inertia-six-frozen-fixtures-and-post-inspection-diagnostic-are-bound/u);
  assert.match(checker, /first-party-mass-inertia-six-human-script-export-fixtures-and-contained-labeled-points/u);
  assert.match(checker, /first-party-mass-inertia-small-transverse-diagnostic-matches-componentwise-frozen-reference/u);
  assert.match(checker, /first-party-mass-inertia-invalid-input-clears-successful-results-and-geometry/u);
  assert.match(checker, /first-party-mass-inertia-cancel-and-clear-abort-worker-and-remove-output-and-geometry/u);
  assert.match(checker, /first-party-mass-inertia-same-origin-worker-strict-csp-remains-clean/u);
  assert.match(checker, /first-party-mass-inertia\.png/u);
  assert.match(checker, /first-party-point-charge-coulomb\.png/u);
  assert.match(checker, /first-party-point-charge-coulomb-frozen-fixture-binding/u);
  assert.match(checker, /first-party-point-charge-coulomb-four-curated-cases-human-script-export-and-contained-default-scene/u);
  assert.match(checker, /first-party-point-charge-coulomb-32-site-139-metric-contract-bound/u);
  assert.match(checker, /first-party-point-charge-coulomb-success-then-too-close-pair-clears-output-export-and-geometry/u);
  assert.match(checker, /first-party-point-charge-coulomb-cancel-and-clear-abort-worker-and-remove-result/u);
  assert.match(checker, /first-party-point-charge-coulomb-script-accessors-and-tojson-rejected-without-invocation/u);
  assert.match(checker, /first-party-point-charge-coulomb-same-origin-worker-strict-csp-remains-clean/u);
  assert.match(checker, /first-party-point-charge-coulomb-probe-frozen-fixture-binding/u);
  assert.match(checker, /first-party-point-charge-coulomb-four-probe-cases-human-script-export-and-contained-scene/u);
  assert.match(checker, /first-party-point-charge-coulomb-probe-maximum-count-and-success-then-invalid-clear/u);
  assert.match(siteBuilder, /first-party-coulomb-field-probes-reference\.json/u);
  assert.match(siteBuilder, /f0cbb43bf31680b3a81a081858fd46ce97b88b6c23a19a5b34eeac15a5dd102b/u);
  assert.match(checker, /conditionalBothActorsBothPhases: 624/u);
  assert.match(checker, /actualHumanAndScriptMetricValuesPerPhase: 216/u);
  assert.match(checker, /first-party-coulomb-field-probes\.png/u);
  assert.match(checker, /first-party-debye-point-scattering\.png/u);
  assert.match(checker, /first-party-debye-point-scattering-frozen-reference-fixture-is-bound/u);
  assert.match(checker, /first-party-debye-q-response-reference\.json/u);
  assert.match(checker, /40fc70ecab6a4b1d97e27cdc82c47d085553ca759842049dd7fc41c1525978bb/u);
  assert.match(checker, /first-party-debye-point-scattering-equal-line-triplet-q-response-human-script-export/u);
  assert.match(checker, /first-party-debye-point-scattering-signed-line-triplet-q-response-human-script-export/u);
  assert.match(checker, /first-party-debye-point-scattering-four-curated-cases-human-script-export-and-contained-default-scene/u);
  assert.match(checker, /first-party-debye-point-scattering-32-site-64-q-input-respects-131-metric-budget/u);
  assert.match(checker, /first-party-debye-point-scattering-invalid-q-after-success-clears-output-export-and-geometry/u);
  assert.match(checker, /first-party-debye-point-scattering-cancel-and-clear-remove-worker-result-and-geometry/u);
  assert.match(checker, /first-party-debye-point-scattering-accessors-and-tojson-rejected-without-invocation/u);
  assert.match(checker, /first-party-debye-point-scattering-same-origin-worker-strict-csp-remains-clean/u);
  assert.match(solverRegistry, /id: 'first-party-pair-distance-histogram'/u);
  assert.match(solverRegistry, /run: runFirstPartyPairDistanceHistogram/u);
  assert.match(pairHistogramContract, /MAX_POINTS = 32/u);
  assert.match(pairHistogramContract, /MAX_EDGE_COUNT = 33/u);
  assert.match(pairHistogramCore, /Math\.hypot\(dx, dy, dz\)/u);
  assert.match(pairHistogramCore, /no chemistry.*RDF\/g\(r\).*physical PDF/iu);
  assert.match(pairHistogramAdapter, /startBrowserHistogram/u);
  assert.match(pairHistogramPool, /new Worker\(new URL\('\.\/first-party-pair-distance-histogram-worker\.mjs', import\.meta\.url\)/u);
  assert.match(pairHistogramValidation, /validateSolverResult/u);
  assert.match(pairHistogramValidation, /deriveExpectedRequest/u);
  assert.match(pairHistogramValidation, /assertPairResultMatchesRequest/u);
  assert.match(adapterContractSource, /PAIR_MEASUREMENT_EXACT_KEYS = Object\.freeze/u);
  assert.match(adapterContractSource, /count < 2 \|\| count > 32/u);
  assert.match(adapterContractSource, /Pair measurement must agree with maximum-pair provenance/u);
  for (const field of ['firstIndex', 'secondIndex', 'firstLabel', 'secondLabel', 'distanceAngstrom', 'meaning']) {
    assert.match(adapterContractSource, new RegExp(`'${field}'`, 'u'));
  }
  assert.match(solverApp, /renderNetwork\(result\.network, result\.pairMeasurement \?\? null, result\.forceVectors \?\? null, forceView\.enabled\)/u);
  assert.match(solverApp, /pairMeasurement\.distanceAngstrom > 0/u);
  assert.match(solverIndex, /id="viewer-status" role="status" aria-live="polite"/u);
  assert.match(solverIndex, /id="geometry-note" class="help" aria-live="polite" aria-atomic="true"/u);
  assert.match(pairHistogramWorker, /message\.requestId !== 1/u);
  assert.match(checker, /positiveEigenvaluesAbsoluteAngstrom2/u);
  assert.match(checker, /8a36548a096718208f1e391cec4910e740bf1ab132091f75bd963d9a4c33ffe4/u);
  assert.match(checker, /loadCuratedExample/u);
  assert.match(checker, /CrystalSolvers\.getExample/u);
  assert.match(checker, /chooser-cancel-path/u);
  assert.match(checker, /humanScriptParity: true/u);
  assert.match(solverApp, /curated-example-picker/u);
  assert.match(solverApp, /updateGnmCorrelationControl/u);
  assert.match(solverApp, /setGnmCorrelationReference/u);
  assert.match(solverApp, /el\.input\.addEventListener\('input'/u);
  assert.match(solverApp, /el\.gnmCorrelationReference\.addEventListener\('change'/u);
  assert.match(solverApp, /INVALID_GNM_REFERENCE_OPTION/u);
  assert.match(solverApp, /clearOutput\('Correlation reference changed/u);
  assert.match(solverApp, /Signed selected-mode correlations appear in numeric results only; the 3D view continues to show relative fluctuations/u);
  assert.match(solverApp, /el\.gnmCorrelationControl\.hidden = solverId !== 'first-party-gnm'/u);
  assert.match(solverApp, /Selector unavailable: enter valid JSON/u);
  assert.match(solverApp, /correlationReferenceSite/u);
  assert.match(solverIndex, /id="gnm-correlation-control"[^>]*hidden/u);
  assert.match(solverIndex, /value="">No correlation row/u);
  assert.match(solverIndex, /does not change the 3D fluctuation colors/u);
  assert.match(solverRegistry, /optional reference-site choice adds a normalized scalar correlation row/u);
  assert.match(solverRegistry, /network colors remain relative fluctuations/u);
  assert.match(solverApp, /getExample: getCuratedExample/u);
  assert.match(solverApp, /Archived history · not a current route/u);
  assert.match(solverApp, /typeof candidate\.archivedAtUTC === 'string'/u);
  assert.doesNotMatch(solverApp, /archivedCandidates\.length > 8/u);
  assert.match(checker, /research-state\.archived/u);
  assert.match(checker, /archived history must never be presented as a current implemented route/u);
  assert.match(checker, /clear script-visible result state/u);
  assert.match(checker, /No numeric results yet/u);
  assert.match(pagesWorkflow, /tests\/solver-curated-examples\.test\.mjs/u);
  assert.match(pagesWorkflow, /tests\/openmm-lj-curated-fixture\.test\.mjs/u);
  assert.match(pagesWorkflow, /tests\/first-party-distance-geometry\.test\.mjs/u);
  assert.match(pagesWorkflow, /tests\/first-party-proper-superposition\.test\.mjs/u);
  assert.match(pagesWorkflow, /tests\/first-party-mass-inertia\.test\.mjs/u);
  assert.match(pagesWorkflow, /tests\/first-party-point-charge-coulomb\.test\.mjs/u);
  assert.match(pagesWorkflow, /tests\/first-party-debye-point-scattering\.test\.mjs/u);
  assert.match(siteBuilder, /first-party-proper-rigid-superposition-reference\.json/u);
  assert.match(siteBuilder, /first-party-proper-rigid-superposition-oblique-reference\.json/u);
  assert.match(siteBuilder, /first-party-proper-superposition/iu);
  assert.match(siteBuilder, /first-party-mass-inertia-reference\.json/u);
  assert.match(siteBuilder, /first-party-point-charge-coulomb-reference\.json/u);
  assert.match(siteBuilder, /first-party-debye-point-scattering-reference\.json/u);
  assert.match(siteBuilder, /candidates\?\.length, 30/u);
  assert.match(siteBuilder, /first-party-pair-distance-histogram-reference\.json/u);

  assert.match(siteBuilder, /f4ed5a6cde02a644cc48c4da0be6263d8707a6e8cb40c8b6b45cb24dd32f9581/u);
  assert.match(siteBuilder, /230a832790474ab0318de757c3978953788a2af17208beabbe3ad750f6398003/u);
  assert.match(siteBuilder, /first-party-mass-inertia-small-transverse-reference\.json/u);
  assert.match(siteBuilder, /6500293ecb83b2f1db069be4a829685366b7ec221a11f41347e4478a881f93e0/u);
  assert.match(siteBuilder, /openmm-lj-curated-reference\.json/u);
  assert.match(siteBuilder, /e369866f9c6ac5fccad987d3bf1672cdf01b13472f187927f3aba8f6fee2bd7d/u);
  assert.match(siteBuilder, /lammps-lj-curated-reference\.json/u);
  assert.match(siteBuilder, /fa97bc574efdcfcfbb516a5b39a12640ad4e055edfbb3f2aa3a32075852181e0/u);
  assert.match(checker, /openmm-lj-curated-fixture-is-bound/u);
  assert.match(checker, /openmm-lj-four-curated-cases-match-frozen-reference-with-human-script-and-export/u);
  assert.match(checker, /assert\.equal\(evidence\.checks\.length, publicProfile \? 181 - OMITTED_CHECKS\.length \+ 2 : 181,/u);
  assert.match(pagesWorkflow, /tests\/lammps-lj-curated-fixture\.test\.mjs/u);
  assert.match(pagesWorkflow, /tests\/first-party-gnm-correlation\.test\.mjs/u);
  assert.match(checker, /published-research-directory-separates-twenty-one-candidate-routes-from-nine-current-deferred-candidates/u);
  assert.match(checker, /candidateCount: 30, implementedCount: routeCount, researchOnlyCount: 0, skippedCount/u);
  assert.match(checker, /archivedCandidateCount: 7/u);
  assert.match(checker, /adapterRouteCount: routeCount/u);
  assert.match(siteBuilder, /Twenty-one routes are included in this candidate: seven upstream FOSS engines and fourteen previously qualified first-party legacy techniques/u);
  assert.match(solverIndex, /Research catalogue · 30 source candidates; 21 candidate routes/u);
  assert.match(solverIndex, /Of the 30 current candidates, 21 are included in this integration candidate registry: seven upstream FOSS engines and fourteen previously qualified first-party legacy techniques/u,
    'the static intro separates upstream FOSS engines, retained legacy routes, and skipped prototypes');
  assert.match(checker, /alphafold2-gnps-browser/u);
  assert.match(checker, /all-twenty-one-candidate-solver-routes-zero-page-console-external-http-and-csp-errors/u);
  assert.match(checker, /assert\.equal\(await page\.locator\('#directory \.solver-card'\)\.count\(\), routeCount\)/u);
  assert.match(checker, /first-party-coulomb-matrix-spectrum-curated-plus-24-site-human-script-export-and-centered-xyz/u);
  assert.match(checker, /JSON\.parse\(readFileSync\(exportPath, 'utf8'\)\), human/u);
  assert.match(checker, /maximum accepted centered XYZ extent is bounded/u);
  assert.match(checker, /capture\('first-party-coulomb-matrix-spectrum-ordinary\.png'/u,
    'ordinary hydrogen-pair screenshot retains strict scene-ink capture');
  assert.match(checker, /captureDiagnostic\('first-party-coulomb-matrix-spectrum\.png'/u,
    '24-site extreme-span screenshot remains an unqualified diagnostic');
  assert.match(checker, /visualFitDisposition: 'extreme-coordinate visual fit\/visibility unverified'/u);
  assert.match(checker, /first-party-coulomb-matrix-spectrum-invalid-cancel-clear-and-same-origin-worker-csp/u);
  assert.match(checker, /first-party-coulomb-matrix-spectrum\.png/u);
  assert.match(checker, /first-party-signed-torsion-geometry-frozen-six-case-reference-bound/u);
  assert.match(checker, /first-party-signed-torsion-geometry-six-cases-human-script-metrics-coordinates-and-export-parity/u);
  assert.match(checker, /first-party-signed-torsion-geometry-same-origin-versioned-worker-strict-csp/u);
  assert.match(checker, /page\.on\('worker', worker/u);
  assert.match(checker, /worker\.url\(\)/u);
  assert.match(checker, /signedTorsionWorkerUrlOverflow/u);
  assert.match(checker, /first-party-signed-torsion-geometry\.png/u);
  assert.match(siteBuilder, /first-party-signed-torsion-geometry-reference\.json/u);
  assert.match(siteBuilder, /d6ddbe62a0ade9bfc3bd3cc473a0deb32574478b211ef99d8dc2c5a0d58e7a56/u);
  assert.match(pagesWorkflow, /tests\/first-party-signed-torsion-geometry\.test\.mjs/u);
  assert.match(solverRegistry, /id: 'first-party-signed-torsion-geometry'/u);
  assert.match(solverRegistry, /No atom identity, atom matching, connectivity, energy, force/u);
  assert.match(checker, /729f70f4059ad2b1a4f65917de302507404dd018f25e62931ef8215d38a1354a/u);
  assert.match(checker, /c34df0b43d1f9933d20e1e3ed1cf677e3aa99425e1eb02c90cfe7d85de2bb413/u);
  assert.match(checker, /7b733a200d93f72a1d8caac544d7d885e82762cac697bf3cfe39ea681865114d/u);
  assert.match(checker, /7eb7010c75245975a308371a6315303c15c95428a4ddfb1b8f5ddd3f7a5483ac/u);
  assert.match(siteBuilder, /firstPartyHuckelFusedGraphFixture/u);
  assert.match(siteBuilder, /huckel-fused-graph-reference\.json/u);
  assert.match(siteBuilder, /db99fdbf12d6fd2aa6b406122244af857ebd8a743d59573e428e25ff38418b31/u);
  assert.match(checker, /first-party-huckel-license-resolves-to-exact-project-license-bytes/u);
  assert.match(siteBuilder, /assert\.deepEqual\(readFileSync\(path\.join\(dist, 'LICENSE'\)\), projectLicenseBytes/u);
  assert.match(siteBuilder, /publishedPath: 'LICENSE'[\s\S]*?exactCopy: true/u);
  assert.match(siteBuilder, /firstPartyGnmVerificationFixtures/u);
  assert.match(siteBuilder, /first-party-gnm-correlation-reference-v2\.json/u);
  assert.match(siteBuilder, /31d2fd78c30b4639d5a385d7c4290e006000d4cea3eb954da47d7133afaa259b/u);
  assert.match(siteBuilder, /firstPartyGnmCorrelationVerification/u);
  assert.match(siteBuilder, /firstPartyAnmVerificationFixture/u);
  assert.match(siteBuilder, /firstPartyDistanceGeometryFixture/u);
  assert.match(siteBuilder, /first-party-distance-geometry-reference\.json/u);
  assert.match(siteBuilder, /91c84fb9700f0a151305a8c60eda1948cacd6145d5351fd3ff9297d397cbf4f1/u);
  assert.match(siteBuilder, /first-party-gnm-1crn-reference\.json/u);
  assert.match(solverApp, /entry\.licenseUrl === '\.\.\/\.\.\/LICENSE'/u);
});

test('linear rigid-rotor prototype source gates retain analytic inputs while the public route stays inactive', () => {
  const fixtureBytes = readFileSync(new URL('./fixtures/first-party-linear-rigid-rotor-reference.json', import.meta.url));
  assert.equal(createHash('sha256').update(fixtureBytes).digest('hex'),
    '49cba91e166156e235cc19abd4f13f4e216de3e11d4046d6a093b02eb01dfa94');
  assert.equal(fixtureBytes.length, 2515);
  const fixture = JSON.parse(fixtureBytes.toString('utf8'));
  assert.deepEqual(fixture.cases.map(item => item.name),
    ['two-one-dalton-sites','symmetric-three-site-linear','translated-unequal-diatomic-linear']);
  assert.match(siteBuilder, /firstPartyLinearRigidRotorFixturePath = 'tests\/fixtures\/first-party-linear-rigid-rotor-reference\.json'/u);
  assert.match(siteBuilder, /firstPartyLinearRigidRotorSourceGate: \{ sourceOnly: true/u);
  assert.match(siteBuilder, /publicBundleCopy: false, hostedRuntimeQualification: false/u);
  assert.match(siteBuilder, /first-party-linear-rigid-rotor-reference\.json/u);
  assert.match(checker, /HELD_SPEC_EXCLUDED_CHECK_IDS = new Set\(\[/u);
  assert.match(checker, /first-party-linear-rigid-rotor-reference-fixture-frozen-and-three-inputs-bound/u);
  assert.doesNotMatch(checker, /check\('first-party-linear-rigid-rotor/u, 'prototype checks remain held rather than passed');
  assert.doesNotMatch(checker, /capture\('first-party-linear-rigid-rotor\.png'/u, 'the held prototype has no browser screenshot');
  assert.match(siteBuilder, /HELD_SOURCE_PROTOTYPE_FILES[\s\S]*first-party-linear-rigid-rotor-adapter\.mjs/u);
  assert.doesNotMatch(solverRegistry, /id: 'first-party-linear-rigid-rotor'/u, 'prototype is not registered as a route');
  assert.match(checker, /sceneInk\.sceneInkPixels > 5_000/u, 'active routes retain the existing strict ordinary-image threshold');
  const rotorContract = readFileSync(new URL('../dataviewer/solvers/adapters/first-party-linear-rigid-rotor-contract.mjs', import.meta.url), 'utf8');
  const resultContract = readFileSync(new URL('../dataviewer/solvers/adapter-contract.mjs', import.meta.url), 'utf8');
  const adapter = readFileSync(new URL('../dataviewer/solvers/adapters/first-party-linear-rigid-rotor-adapter.mjs', import.meta.url), 'utf8');
  const worker = readFileSync(new URL('../dataviewer/solvers/adapters/first-party-linear-rigid-rotor-worker.mjs', import.meta.url), 'utf8');
  assert.match(rotorContract, /validateFirstPartyMassInertiaInput/u, 'the original mass-properties input contract is reused');
  assert.match(rotorContract, /ownDataDescriptors/u, 'rotor JSON data is inspected through own descriptors');
  assert.match(rotorContract, /snapshotArray/u, 'nested arrays are copied from bounded own data descriptors');
  assert.match(rotorContract, /Number\.isSafeInteger\(maximumJ\) \|\| maximumJ < 1 \|\| maximumJ > 20/u);
  assert.match(rotorContract, /JSON\.stringify\(snapshot\)/u);
  assert.doesNotMatch(rotorContract, /JSON\.stringify\(value\)/u, 'untrusted accessor-bearing input is never stringified directly');
  assert.match(resultContract, /function rotorRelativeEqual\(actual, expected\)/u);
  assert.match(resultContract, /scale = Math\.max\(Math\.abs\(actual\), Math\.abs\(expected\)\)/u);
  assert.doesNotMatch(resultContract, /rotorRelativeEqual[\s\S]{0,180}Math\.max\(1,/u,
    'rotor cross-checks do not use an absolute max-one floor');
  assert.match(adapter, /TIMEOUT_MS = 30_000/u);
  assert.match(adapter, /REQUEST_BINDING_RELATIVE_TOLERANCE = 1e-12/u);
  assert.match(adapter, /if \(actual === 0 \|\| expected === 0\) return actual === expected/u,
    'request cross-checks handle exact zero without an absolute tolerance floor');
  assert.match(adapter, /symmetricEigenDecomposition\(normalizedTensor, 3\)/u);
  assert.match(adapter, /total supplied mass must match the validated request/u);
  assert.match(adapter, /inertia and eigensystem must match the validated request/u);
  assert.match(adapter, /validateRotorResult\(message\.result, request\)/u);
  assert.match(adapter, /maximumJ must match the validated request/u);
  assert.match(adapter, /expected\.centeredCoordinates/u);
  assert.match(adapter, /expectedRelativeMasses/u);
  assert.match(adapter, /type: 'module'/u);
  assert.match(adapter, /terminateOnce/u);
  assert.match(worker, /requestAccepted/u);
  assert.match(readFileSync(new URL('./first-party-linear-rigid-rotor-integration.test.mjs', import.meta.url), 'utf8'), /uniform-half-mass/u);
  assert.match(readFileSync(new URL('./first-party-linear-rigid-rotor-integration.test.mjs', import.meta.url), 'utf8'), /wrong-moment-true-mass/u);
  assert.match(solverIndex, /id="rotor-output"[^>]*aria-labelledby/u);
  assert.match(solverIndex, /not allowed or observable spectral lines/u);
  assert.match(solverApp, /renderRotorTables\(result\.rotor \?\? null\)/u);
  assert.match(solverApp, /clearRotorTables\(\)/u);
  assert.match(pagesWorkflow, /tests\/first-party-linear-rigid-rotor\.test\.mjs tests\/first-party-linear-rigid-rotor-integration\.test\.mjs/u);
});

test('cell reciprocal-plane source gates preserve the frozen mathematical contract, same-origin worker, and narrow scene', () => {
  const fixtureBytes = readFileSync(new URL('./fixtures/first-party-cell-reciprocal-plane-reference.json', import.meta.url));
  assert.equal(fixtureBytes.length, 8441);
  assert.equal(createHash('sha256').update(fixtureBytes).digest('hex'),
    '88ae07969ba511ebeb4a55662f6f0aed07839d7f77610f613586ccf7d7ed0f0a');
  const fixture = JSON.parse(fixtureBytes.toString('utf8'));
  assert.deepEqual(fixture.cases.map(item => item.id), ['cubic-2A-111', 'orthorhombic-2-3-4A-210', 'skew-2-1-2-3A-111']);
  assert.match(siteBuilder, /firstPartyCellReciprocalPlaneFixturePath = 'tests\/fixtures\/first-party-cell-reciprocal-plane-reference\.json'/u);
  assert.match(siteBuilder, /accepted phase-1 frozen cell-geometry fixture changed/u);
  const checker = readFileSync(new URL('../scripts/check-browser-solvers.mjs', import.meta.url), 'utf8');
  assert.match(checker, /HELD_SPEC_EXCLUDED_CHECK_IDS = new Set\(\[/u);
  assert.match(checker, /first-party-cell-reciprocal-plane-three-frozen-inputs-exactly-bound/u);
  assert.doesNotMatch(checker, /check\('first-party-cell-reciprocal-plane/u, 'held prototype checks are not passed browser checks');
  assert.doesNotMatch(checker, /await openSolver\('first-party-cell-reciprocal-plane-geometry'/u);
  assert.doesNotMatch(checker, /capture\('first-party-cell-reciprocal-plane-geometry\.png'/u);
  assert.match(checker, /assert\.equal\(evidence\.checks\.length, publicProfile \? 181 - OMITTED_CHECKS\.length \+ 2 : 181,/u);
  assert.match(siteBuilder, /HELD_SOURCE_PROTOTYPE_FILES[\s\S]*first-party-cell-reciprocal-plane-adapter\.mjs/u);
  const contract = readFileSync(new URL('../dataviewer/solvers/adapters/first-party-cell-reciprocal-plane-contract.mjs', import.meta.url), 'utf8');
  const adapter = readFileSync(new URL('../dataviewer/solvers/adapters/first-party-cell-reciprocal-plane-adapter.mjs', import.meta.url), 'utf8');
  const worker = readFileSync(new URL('../dataviewer/solvers/adapters/first-party-cell-reciprocal-plane-worker.mjs', import.meta.url), 'utf8');
  assert.match(contract, /maximumFractionalSites: 12/u);
  assert.match(contract, /gcd\(gcd\(indices\[0\], indices\[1\]\), indices\[2\]\) !== 1/u);
  assert.match(contract, /scaledDeterminant <= 0/u, 'only right-handed primitive bases are admitted');
  assert.match(adapter, /TIMEOUT_MS = 30_000/u);
  assert.match(adapter, /exactExpectedResult\(message\.result, expected\)/u);
  assert.match(adapter, /new URL\('\.\/first-party-cell-reciprocal-plane-worker\.mjs', import\.meta\.url\)/u);
  assert.match(adapter, /worker\?\.terminate\(\)/u);
  assert.match(worker, /calculateFirstPartyCellReciprocalPlane/u);
  assert.match(worker, /requestId !== 1/u);
  const genericContract = readFileSync(new URL('../dataviewer/solvers/adapter-contract.mjs', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../dataviewer/solvers/app.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(genericContract, /cellReciprocalPlane|first-party-cell-reciprocal-plane/u,
    'the route reuses the existing generic result contract without adding a schema field');
  assert.doesNotMatch(genericContract, /fractionalPhaseSum|first-party-fractional-phase-sum/u,
    'phase-sum output uses the same generic result contract without a route-specific field');
  assert.doesNotMatch(app, /first-party-cell-reciprocal-plane/u, 'existing shared viewer and app lifecycle remain unmodified');
  assert.doesNotMatch(app, /first-party-fractional-phase-sum/u, 'phase-sum uses the unchanged shared viewer and lifecycle');
  assert.match(pagesWorkflow, /tests\/first-party-cell-reciprocal-plane-geometry\.test\.mjs tests\/first-party-cell-reciprocal-plane-integration\.test\.mjs/u);
  assert.match(solverIndex, /Research catalogue · 30 source candidates; 21 candidate routes/u);
  assert.match(solverIndex, /seven upstream FOSS engines and fourteen previously qualified first-party legacy techniques/u);
  assert.match(siteBuilder, /only the twenty-one reviewed registered browser routes are integrated in this candidate/u);
  const readme = readFileSync(new URL('../dataviewer/solvers/README.md', import.meta.url), 'utf8');
  const cellDocs = readme.slice(readme.indexOf('## First-party cell reciprocal-plane geometry'), readme.indexOf('## RDKit.js supplied-structure descriptor candidate (held)'));
  assert.match(cellDocs, /exactly the JSON fields.*no `name` field/u);
  assert.match(cellDocs, /direct basis vectors.*reciprocal basis is `B=A⁻ᵀ`.*reciprocal basis vectors.*`aᵢ·bⱼ = δᵢⱼ`/u);
  assert.match(checker, /HELD_SPEC_EXCLUDED_CHECK_IDS = new Set\(\[/u);
  assert.match(checker, /recordHeldSpecExcludedCheck/u);
  assert.match(checker, /first-party-fractional-phase-sum-five-frozen-inputs-exactly-bound/u);
  assert.doesNotMatch(checker, /check\('first-party-(?:linear-rigid-rotor|cell-reciprocal-plane|fractional-phase-sum)/u,
    'held prototype qualification identifiers do not appear as passed browser checks');
  assert.doesNotMatch(checker, /await openSolver\('first-party-(?:linear-rigid-rotor|cell-reciprocal-plane-geometry|fractional-phase-sum)'/u,
    'the browser checker does not open the held prototype routes');
  assert.match(checker, /sceneInk\.sceneInkPixels > 5_000/u, 'strict scene gates remain for active routes');
  assert.match(siteBuilder, /first-party-fractional-phase-sum-reference\.json/u);
  assert.match(siteBuilder, /5fa58c8428060de8588fe95ec7859f5dc0c0c681e2b456ce53095e7e3ed601c9/u);
  assert.match(pagesWorkflow, /tests\/first-party-fractional-phase-sum\.test\.mjs tests\/first-party-fractional-phase-sum-integration\.test\.mjs tests\/first-party-fractional-phase-sum-checker-predicate\.test\.mjs/u);
});

test('normal Pages checks the public profile before and after deployment', () => {
  assert.equal((pagesWorkflow.match(/node scripts\/check-public-full-profile-browser\.mjs/gu) || []).length, 2);
  assert.match(publicProfileSource, /WITHHELD_IDS = Object\.freeze\(\['molstar-tmalign', 'webgpu-q-cpu-h2'\]\)/u);
  assert.match(checker, /public-rights-withheld-routes-unavailable-without-substitution/u);
  assert.match(pagesWorkflow, /Qualify admitted solver routes before deployment[\s\S]*?node scripts\/check-browser-solvers\.mjs/u);
  assert.match(pagesWorkflow, /EXPECTED_SOURCE_COMMIT: \$\{\{ github\.sha \}\}/u);
  assert.match(pagesWorkflow, /dataviewer-evidence\/public-profile-browser\.json/u);
  assert.match(pagesWorkflow, /DATAVIEWER_PUBLIC_RIGHTS_PROFILE: al-only-v1/u);
  assert.match(pagesWorkflow, /stage-qft-rhf-runtime\.py/u);
  assert.match(pagesWorkflow, /stage-public-solver-runtimes\.mjs/u);
  assert.match(pagesWorkflow, /tests\/solver-second-pass\.test\.mjs/u);
  assert.match(pagesWorkflow, /tests\/huckel-pi\.test\.mjs tests\/first-party-symmetric-eigen\.test\.mjs tests\/first-party-gnm\.test\.mjs tests\/first-party-gnm-correlation\.test\.mjs tests\/first-party-anm\.test\.mjs/u);
  assert.match(pagesWorkflow, /dataviewer-evidence\/solver-runtime-stage\.json/u);
  assert.match(siteBuilder, /publishQftRHFSTO3GRuntime/u);
  assert.ok(pagesWorkflow.indexOf('Build the R1 workbench and package the DataViewer portal')
    < pagesWorkflow.indexOf('Check emitted public viewer selection and withheld routes'));
  assert.ok(pagesWorkflow.indexOf('Stage exact pinned secondary browser solver runtimes on the hosted runner')
    < pagesWorkflow.indexOf('Build the R1 workbench and package the DataViewer portal'));
  assert.ok(pagesWorkflow.indexOf('Verify published public viewer selection')
    < pagesWorkflow.indexOf('Retain actual-origin JSON evidence'));
  assert.match(siteBuilder, /This stored-field library contains acquired source data[\s\S]*?Separate runnable browser adapters/u);
  assert.match(siteBuilder, /solverCatalogue: \{ path: 'dataviewer\/solvers\/catalogue\.json'/u);
});

test('mass-weighted ANM checker selectors match unique solver-page IDs', () => {
  const start = checker.indexOf('const massAnmActorEvidence = [];');
  const end = checker.indexOf('const distanceCases =', start);
  assert.ok(start >= 0 && end > start, 'mass-weighted ANM loop must be bounded in the checker source');
  const block = checker.slice(start, end);
  const selectorIds = [...block.matchAll(/#([A-Za-z][A-Za-z0-9_-]*)/gu)].map(match => match[1]);
  const selectedIds = [...new Set(selectorIds)].sort();
  const htmlIds = [...solverIndex.matchAll(/\bid=["']([^"']+)["']/gu)].map(match => match[1]);
  assert.ok(selectedIds.length > 0, 'mass-weighted ANM block must inspect real DOM ids');
  assert.equal(selectedIds.length, 6, 'the bounded ANM UI check covers its six expected DOM ids');
  assert.equal(htmlIds.length, new Set(htmlIds).size, 'solver page DOM ids must be unique');
  for (const id of selectedIds) assert.ok(htmlIds.includes(id), `checker selector #${id} must exist in solver index.html`);
  assert.deepEqual(selectedIds, ['export-button', 'geometry-note', 'reset-camera', 'viewer-host', 'viewer-overlay', 'viewer-status']);
});

test('OpenMM angle fixture report state stays owned by the actual checker helper', () => {
  const helperStart = checker.indexOf('function check(name, details = {}) {');
  const helperEnd = checker.indexOf('function finite(value, label) {', helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart, 'extract the actual bounded check helper');
  const helperSource = checker.slice(helperStart, helperEnd);

  const callMarker = "  check('openmm-harmonic-angle-reference-fixture-and-four-inputs-are-bound', {";
  const callStart = checker.indexOf(callMarker, helperEnd);
  const callEndMarker = '\n  });';
  const callEnd = checker.indexOf(callEndMarker, callStart);
  assert.ok(callStart > helperEnd && callEnd > callStart, 'extract the actual OpenMM angle fixture check call');
  const fixtureCall = checker.slice(callStart, callEnd + callEndMarker.length);

  const fixtureSha256 = createHash('sha256').update(openmmAngleFixtureBytes).digest('hex');
  assert.equal(fixtureSha256, '798c0fb4a655fa4a1028542fefe0cb9e5af24f6bb9b29bf13423359f0dce226f');
  assert.equal(openmmAngleFixtureBytes.length, 50025);
  assert.equal(openmmAngleFixture.cases.length, 4);

  const evidence = { checks: [] };
  let saveCalls = 0;
  const sandbox = {
    assert, evidence, save: () => { saveCalls += 1; },
    openmmAngleFixture, openmmAngleFixtureBytes, openmmAngleFixtureSha256: fixtureSha256,
  };
  runInNewContext(`${helperSource}\n${fixtureCall}`, sandbox, { timeout: 100 });
  assert.equal(evidence.checks.length, 1);
  const row = evidence.checks[0];
  assert.equal(row.name, 'openmm-harmonic-angle-reference-fixture-and-four-inputs-are-bound');
  assert.equal(row.state, 'passed');
  assert.equal(row.referenceFixtureState, openmmAngleFixture.state);
  assert.equal(row.sha256, fixtureSha256);
  assert.equal(row.bytes, 50025);
  assert.equal(JSON.stringify(row.caseIds), JSON.stringify([
    'angle-equilibrium-right', 'angle-widened-sixty', 'angle-compressed-sixty', 'angle-stiffness-doubled-sixty',
  ]));
  assert.equal(JSON.stringify(row.referenceComparisonsPerActorPhase), JSON.stringify(openmmAngleFixture.totals.referenceComparisonsPerActorPhase));
  assert.equal(JSON.stringify(row.conditionalReferenceComparisonsBothActorsBothPhases), JSON.stringify(openmmAngleFixture.totals.conditionalReferenceComparisonsBothActorsBothPhases));
  assert.equal(JSON.stringify(row.separateDiagnosticComponentsPerActorPhase), JSON.stringify(openmmAngleFixture.totals.separateDiagnosticRequirements));
  assert.equal(JSON.stringify(row.tolerances), JSON.stringify(openmmAngleFixture.tolerances));
  assert.equal(saveCalls, 1);

  for (const details of ["{ name: 'spoof' }", "{ state: 'spoof' }"]) {
    const controlEvidence = { checks: [] };
    const controlSandbox = { assert, evidence: controlEvidence, save: () => assert.fail('rejected detail must not save') };
    assert.throws(() => runInNewContext(`${helperSource}\ncheck('reserved-field-control', ${details});`, controlSandbox, { timeout: 100 }),
      /check detail fields cannot replace report identity\/state/u);
    assert.equal(controlEvidence.checks.length, 0);
  }
});

test('weighted proper checker helper accepts normalized point networks and rejects coloring or numeric drift', () => {
  const helperStart = checker.indexOf('  const weightedProperClose = (actual, expected, label) =>');
  const helperEnd = checker.indexOf("  await openSolver('first-party-proper-superposition');", helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart, 'extract only the pure weighted checker assertions');
  const checkerHelpers = checker.slice(helperStart, helperEnd);
  const statusPattern = checker.match(/assert\.match\(status,\s*\/([^/]+)\/i,/u)?.[1];
  assert.ok(statusPattern, 'extract the actual weighted-input status pattern from the checker');

  const adapterModuleBody = adapterContractVmSource.replaceAll('export ', '');
  const inputModuleBody = properInputContractSource.replaceAll('export ', '');
  const fixtureText = weightedProperFixtureBytes.toString('utf8');
  const testBody = `
    const normalize = (() => { ${adapterModuleBody}\n return validateSolverResult; })();
    const validateInput = (() => { ${inputModuleBody}\n return validateFirstPartyProperSuperpositionInput; })();
    ${checkerHelpers}
    const fixture = JSON.parse(fixtureText);
    const item = fixture.cases[0];
    const raw = { summary: 'Original fixture result for normalizer compatibility only.',
      metrics: item.binary64Expected.metrics,
      network: { label: 'fixture compatibility input', nodeCoordinatesAngstrom: item.binary64Expected.alignedSourceCoordinatesAngstrom,
        nodeLabels: item.input.siteLabels, edges: [], nodeValues: null }, structure: null,
      provenance: { engine: 'Original first-party compatibility check', method: 'normalizer contract check only' } };
    const normalized = normalize(raw);
    assert.equal(Object.hasOwn(normalized.network, 'nodeValues'), true);
    assert.equal(normalized.network.nodeValues, null);
    assertWeightedProperResult(normalized, item, 'normalized frozen fixture');

    const coloredRaw = { ...raw, network: { ...raw.network, nodeValues: Array(item.input.siteLabels.length).fill(1) } };
    const colored = normalize(coloredRaw);
    assert.throws(() => assertWeightedProperResult(colored, item, 'colored control'), /normalized point network carries no node coloring/u);

    const changedMetrics = raw.metrics.map(metric => ({ ...metric }));
    changedMetrics[0].value += 5e-9;
    const changed = normalize({ ...raw, metrics: changedMetrics });
    assert.throws(() => assertWeightedProperResult(changed, item, 'numeric drift control'), /frozen absolute tolerance/u);

    const invalidInput = JSON.parse(JSON.stringify(item.input));
    invalidInput.relativeWeights[0] = 0;
    let validationMessage = '';
    try { validateInput(invalidInput); } catch (error) { validationMessage = String(error.message); }
    assert.match(validationMessage, /relative weight per pair/u);
    assert.ok(new RegExp(statusPattern, 'i').test(validationMessage), 'actual contract error must match the actual checker status pattern');
  `;
  runInNewContext(testBody, { assert, fixtureText, statusPattern }, { timeout: 100 });
});

test('Coulomb probe browser assertion helper matches the actual normalized original core', () => {
  const helperStart = checker.indexOf('  const assertCoulombProbe = (result, fixtureCase, actor) =>');
  const helperEnd = checker.indexOf('  const coulombProbeObservations = {};', helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart, 'extract only the pure Coulomb probe assertions');
  const checkerHelper = checker.slice(helperStart, helperEnd);
  assert.equal(checkerHelper.includes('await import'), false);
  assert.equal(checkerHelper.includes('chromium'), false);
  assert.equal(checkerHelper.includes('page.'), false);
  const statusPattern = checker.match(/assert\.match\(invalidStatus,\s*\/([^/]+)\/u\)/u)?.[1];
  assert.ok(statusPattern, 'extract the exact invalid-probe status matcher');
  const fixtureText = JSON.stringify(coulombProbeFixture);
  const contractBody = pointChargeContractSource.replace(/^import .*;\r?\n/gmu, '').replace(/^export /gmu, '');
  const coreBody = pointChargeCoreSource.replace(/^import .*;\r?\n/gmu, '').replace(/^export /gmu, '');
  const normalizerBody = adapterContractVmSource.replace(/^export /gmu, '');
  const testBody = `
    const fixture = JSON.parse(fixtureText);
    const validateInput = (() => { ${contractBody}\n return validateFirstPartyPointChargeCoulombInput; })();
    const calculate = (() => { const validateFirstPartyPointChargeCoulombInput = validateInput; ${coreBody}\n return calculateFirstPartyPointChargeCoulomb; })();
    const normalize = (() => { ${normalizerBody}\n return validateSolverResult; })();
    const finite = (value, label) => assert.ok(Number.isFinite(value), label);
    ${checkerHelper}
    for (const fixtureCase of fixture.cases) {
      const result = normalize(calculate(fixtureCase.input));
      assertCoulombProbe(result, fixtureCase, 'normalized original core');
    }
    const good = normalize(calculate(fixture.cases[0].input));
    const colored = { ...good, network: { ...good.network, nodeValues: [1, 1, 1, 1] } };
    assert.throws(() => assertCoulombProbe(colored, fixture.cases[0], 'colored mutation'), new RegExp('no charge/color field', 'u'));
    const metricChanged = JSON.parse(JSON.stringify(good));
    metricChanged.metrics[19].value += 1e-5;
    assert.throws(() => assertCoulombProbe(metricChanged, fixture.cases[0], 'metric mutation'), /differs from frozen analytic reference/u);
    const coordinateChanged = JSON.parse(JSON.stringify(good));
    coordinateChanged.network.nodeCoordinatesAngstrom[0][0] += 0.1;
    assert.throws(() => assertCoulombProbe(coordinateChanged, fixture.cases[0], 'coordinate mutation'), new RegExp('centered coordinate 0/0', 'u'));
    const invalid = JSON.parse(JSON.stringify(fixture.cases[0].input));
    invalid.probeCoordinatesReduced[0] = [...invalid.coordinatesReduced[0]];
    let actualStatus = '';
    try { calculate(invalid); } catch (error) { actualStatus = 'FIRST_PARTY_POINT_CHARGE_COULOMB_INPUT_OR_MODEL_REJECTED (calculation): ' + error.name + ': ' + error.message; }
    assert.match(actualStatus, new RegExp(statusPattern, 'u'));
  `;
  runInNewContext(testBody, { assert, fixtureText, statusPattern, adapterContractSource, pointChargeContractSource, pointChargeCoreSource }, { timeout: 200 });
});


const graphAutomorphismContractSource = readFileSync(new URL('../dataviewer/solvers/adapters/first-party-graph-automorphism-contract.mjs', import.meta.url), 'utf8');
const graphAutomorphismCoreSource = readFileSync(new URL('../dataviewer/solvers/adapters/first-party-graph-automorphism-core.mjs', import.meta.url), 'utf8');
const graphAutomorphismFixtureBytes = readFileSync(new URL('./fixtures/first-party-graph-automorphism-reference.json', import.meta.url));

test('graph automorphism source fixture, route, and three checker records remain bounded', () => {
  assert.match(siteBuilder, /firstPartyGraphAutomorphismFixturePath = 'tests\/fixtures\/first-party-graph-automorphism-reference\.json'/u);
  assert.match(siteBuilder, /firstPartyGraphAutomorphismSourceGate: \{/u);
  assert.match(checker, /first-party-graph-automorphism-reference-fixture-frozen-and-bound/u);
  assert.match(checker, /first-party-graph-automorphism-four-cases-human-script-export-and-centered-geometry-match-reference/u);
  assert.match(checker, /first-party-graph-automorphism-bounded-enumeration-disconnected-validity-and-error-clear/u);
  assert.match(checker, /currentCuratedTotal, 108/u);
  assert.match(checker, /assert\.equal\(evidence\.checks\.length, publicProfile \? 181 - OMITTED_CHECKS\.length \+ 2 : 181,/u);
  assert.match(solverRegistry, /runFirstPartyGraphAutomorphism/u);
  assert.match(solverRegistry, /id: 'first-party-graph-automorphism'/u);
  assert.match(pagesWorkflow, /tests\/first-party-graph-automorphism\.test\.mjs/u);
  assert.equal(createHash('sha256').update(graphAutomorphismFixtureBytes).digest('hex'), '55389de6eb09f46cb69e0a7935070266512f31ad364b904855a7dbc47c6c7291');
  assert.equal(graphAutomorphismFixtureBytes.length, 19764);
});

test('graph automorphism pure assertion helper agrees with normalized core and rejects mutations', () => {
  const helperStart = checker.indexOf('  const assertGraphAutomorphism = (result, fixtureCase, actor) =>');
  const helperEnd = checker.indexOf('  // GRAPH_AUTOMORPHISM_PURE_ASSERTION_HELPER_END', helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart);
  const checkerHelper = checker.slice(helperStart, helperEnd);
  assert.equal(checkerHelper.includes('chromium'), false);
  assert.equal(checkerHelper.includes('page.'), false);
  const testBody = [
    'const fixture = JSON.parse(fixtureText);',
    'const validate = (() => { ' + graphAutomorphismContractSource.replace(/^export /gmu, '') + ' return validateFirstPartyGraphAutomorphismInput; })();',
    'const calculate = (() => { const validateFirstPartyGraphAutomorphismInput = validate; ' + graphAutomorphismCoreSource.replace(/^import .*;\r?\n/gmu, '').replace(/^export /gmu, '') + ' return calculateFirstPartyGraphAutomorphism; })();',
    'const normalize = (() => { ' + adapterContractVmSource.replace(/^export /gmu, '') + ' return validateSolverResult; })();',
    'const finite = (value, label) => assert.ok(Number.isFinite(value), label);', checkerHelper,
    'for (const fixtureCase of fixture.cases) assertGraphAutomorphism(normalize(calculate(fixtureCase.input)), fixtureCase, "VM positive");',
    'const good = normalize(calculate(fixture.cases[2].input));',
    'const changed = JSON.parse(JSON.stringify(good)); changed.metrics[3].value += 1; assert.throws(() => assertGraphAutomorphism(changed, fixture.cases[2], "metric mutation"), /exact integer metric/u);',
    'const changedEdges = JSON.parse(JSON.stringify(good)); changedEdges.network.edges = []; assert.throws(() => assertGraphAutomorphism(changedEdges, fixture.cases[2], "edge mutation"), /explicit edges/u);',
  ].join('\n');
  runInNewContext(testBody, { assert, fixtureText: graphAutomorphismFixtureBytes.toString('utf8'), adapterContractSource, graphAutomorphismContractSource, graphAutomorphismCoreSource }, { timeout: 200 });
});

const morseContractSource = readFileSync(new URL('../dataviewer/solvers/adapters/first-party-morse-bond-graph-contract.mjs', import.meta.url), 'utf8');
const morseCoreSource = readFileSync(new URL('../dataviewer/solvers/adapters/first-party-morse-bond-graph-core.mjs', import.meta.url), 'utf8');
const morseFixtureBytes = readFileSync(new URL('./fixtures/first-party-morse-bond-graph-reference.json', import.meta.url));

test('Debye q-response source fixture and exact binary64 references remain bound', () => {
  const bytes = readFileSync(new URL('./fixtures/first-party-debye-q-response-reference.json', import.meta.url));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), '40fc70ecab6a4b1d97e27cdc82c47d085553ca759842049dd7fc41c1525978bb');
  const fixture = JSON.parse(bytes.toString('utf8'));
  assert.equal(fixture.rootReference.sha256, '7b624a935f295757fed5a9a502a8ac4034a6ae6d7b9805d791f3f89f5eb01530');
  assert.deepEqual(fixture.cases.map(item => item.id), ['debye-equal-line-triplet-q-response', 'debye-signed-line-triplet-q-response']);
  assert.deepEqual(fixture.cases.map(item => item.qBinary64Identities), [['0x0.0p+0','0x1.921fb54442d18p+0','0x1.921fb54442d18p+1','0x1.921fb54442d18p+2'], ['0x0.0p+0','0x1.921fb54442d18p+0','0x1.921fb54442d18p+1','0x1.921fb54442d18p+2']]);
  assert.match(checker, /assert\.equal\(currentCuratedTotal, 108\)/u);
  assert.match(checker, /assert\.equal\(evidence\.checks\.length, publicProfile \? 181 - OMITTED_CHECKS\.length \+ 2 : 181/u);
  assert.doesNotMatch(siteBuilder, /first-party-debye-q-response-reference\.json/u);
});

test('Morse source bindings and bounded UI projection remain exact', () => {
  assert.match(siteBuilder, /firstPartyMorseBondGraphFixturePath = 'tests\/fixtures\/first-party-morse-bond-graph-reference\.json'/u);
  assert.match(siteBuilder, /54b79e005231f84fe0c23318bedf4a9d75123f3decde31e34d87ec56ffbbbc4c/u);
  assert.match(siteBuilder, /firstPartyMorseBondGraphSourceGate: \{\s*sourceOnly: true/u);
  assert.match(siteBuilder, /assert\.equal\(firstPartyMorseBondGraphFixture\.countSummary\.conditionalComparisonsBothActorsBothPhases, 484\)/u);
  assert.match(siteBuilder, /conditionalComparisonsBothActorsBothPhases: firstPartyMorseBondGraphFixture\.countSummary\.conditionalComparisonsBothActorsBothPhases/u);
  assert.match(siteBuilder, /only the twenty-one reviewed registered browser routes are integrated in this candidate/u);
  assert.match(siteBuilder, /Twenty-one routes are included in this candidate: seven upstream FOSS engines and fourteen previously qualified first-party legacy techniques/u);
  assert.match(checker, /first-party-morse-bond-graph-frozen-fixture-binding/u);
  assert.match(checker, /first-party-morse-bond-graph-four-cases-human-script-export-and-contained-scene/u);
  assert.match(checker, /first-party-morse-bond-graph-maximum-count-and-success-then-invalid-clear/u);
  assert.match(checker, /first-party-morse-bond-graph\.png/u);
  assert.match(checker, /all-twenty-one-candidate-solver-routes-zero-page-console-external-http-and-csp-errors/u);
  assert.match(checker, /assert\.equal\(evidence\.checks\.length, publicProfile \? 181 - OMITTED_CHECKS\.length \+ 2 : 181,/u);
  assert.match(checker, /MAX_JSON = 1_000_000/u);
  assert.match(checker, /MAX_PNG = 8 \* 1024 \* 1024/u);
  assert.ok(checker.includes("document.querySelectorAll('#research-catalogue-list .research-candidate').length === 30"));
  assert.match(checker, /const routeCount = publicProfile \? 19 : 21/u);
  assert.match(checker, /const skippedCount = publicProfile \? 11 : 9/u);
  assert.ok(checker.includes("page.locator('#research-catalogue-title').textContent(), new RegExp("));
  assert.match(checker, /30 candidates · \$\{routeCount\} runnable here/u);
  assert.match(checker, /research-state\.implemented'\)\.count\(\), routeCount/u);
  assert.match(checker, /#directory \.solver-card'\)\.count\(\), routeCount/u);
  assert.match(checker, /morseFixtureIds = \['morse-equilibrium-pair', 'morse-stretched-pair', 'morse-compressed-pair', 'morse-three-four-five-triangle'\]/u);
  assert.match(checker, /currentCuratedTotal, 108/u);
  assert.match(checker, /Morse bonds: 3-4-5 triangle/u);
  assert.match(solverRegistry, /firstPartyMorseBondGraphExamples = \[/u);
  assert.match(solverRegistry, /id: 'first-party-morse-bond-graph'/u);
  assert.match(solverRegistry, /inputExample: firstPartyMorseBondGraphExamples\[3\]\.input/u);
  assert.match(solverRegistry, /run: runFirstPartyMorseBondGraph/u);
  assert.match(pagesWorkflow, /tests\/first-party-morse-bond-graph\.test\.mjs/u);
  assert.match(morseContractSource, /MIN_BONDED_SEPARATION_ANGSTROM = 0\.1/u);
  assert.match(morseContractSource, /Morse bond graph bonded separation must be at least/u);
  assert.match(morseContractSource, /Morse bond graph edges must be unique regardless of endpoint order/u);
  assert.match(morseContractSource, /Morse bond graph edge indices must be distinct and within the supplied site list/u);
  assert.match(morseContractSource, /EXPONENT_MIN = -8/u);
  assert.match(morseContractSource, /EXPONENT_MAX = 40/u);
  assert.match(morseContractSource, /Morse bond graph exponent x must be within/u);
  assert.match(morseCoreSource, /calculateFirstPartyMorseBondGraph/u);
});

test('Coulomb-spectrum source-only fixture and bounded browser qualification are accurately scoped', () => {
  assert.match(siteBuilder, /firstPartyCoulombMatrixSpectrumFixturePath = 'tests\/fixtures\/first-party-coulomb-matrix-spectrum-reference\.json'/u);
  assert.match(siteBuilder, /fa55020b365649a3967bb5bf55f8f65d2979eb775663002ad398be85f5e39f00/u);
  assert.match(siteBuilder, /firstPartyCoulombMatrixSpectrumSourceGate = \{ sourceOnly: true/u);
  assert.match(checker, /first-party-coulomb-matrix-spectrum-source-only-analytic-fixture-bound/u);
  assert.match(checker, /first-party-coulomb-matrix-spectrum-curated-plus-24-site-human-script-export-and-centered-xyz/u);
  assert.match(checker, /first-party-coulomb-matrix-spectrum-invalid-cancel-clear-and-same-origin-worker-csp/u);
  assert.match(checker, /sameOrigin: true, versionBoundToExpectedCommit: true, cspViolations: 0/u);
  assert.match(pagesWorkflow, /tests\/first-party-coulomb-matrix-spectrum\.test\.mjs/u);
  assert.match(workflow, /tests\/first-party-coulomb-matrix-spectrum\.test\.mjs/u);
  assert.match(solverRegistry, /checkedAt: '2026-12-09'/u);
  assert.match(coulombSpectrumContractSource, /JSON\.stringify\(sanitized\)/u);
  assert.match(coulombSpectrumContractSource, /MAX_INPUT_CHARS = 32_000/u);
  assert.match(adapterContractSource, /MAX_INPUT_CHARS = 64_000/u);
  assert.match(solverRegistry, /sanitized canonical JSON payload is capped at 32,000 characters.*raw JSON text at 64,000/u);
  assert.match(solverReadme, /canonical JSON serialization at 32,000 characters.*raw JSON text at 64,000 characters/u);
  const coulombSpectrumCandidate = researchCatalogue.candidates.find(item => item.id === 'first-party-coulomb-matrix-spectrum');
  assert.ok(coulombSpectrumCandidate);
  assert.match(coulombSpectrumCandidate.proofStatus, /Source 905f4bba and run 180 passed packaged and published Chrome/u);
  assert.match(coulombSpectrumCandidate.proofStatus, /trace 1, Frobenius norm 1, and eigenvalues 0 and 1/u);
  assert.match(coulombSpectrumCandidate.proofStatus, /not molecular energy, force, optimization, unique identity, chirality, or accuracy prediction/u);
});

// Isolated VM regression for the actual proposed contract/core/shared normalizer
// and the exact pure checker assertion helper. The frozen JSON is passed as text
// then parsed INSIDE the VM realm. This proposal avoids nested template literals
// and nested regular-expression construction when assembling testBody.
test('Morse browser assertion helper matches the actual normalized original core', () => {
  const helperStart = checker.indexOf('  const assertMorseBondGraph = (result, fixtureCase, actor) =>');
  const helperEnd = checker.indexOf('  // MORSE_PURE_ASSERTION_HELPER_END', helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart, 'extract only the pure Morse result assertion helper');
  const checkerHelper = checker.slice(helperStart, helperEnd);
  assert.equal(checkerHelper.includes('await import'), false);
  assert.equal(checkerHelper.includes('chromium'), false);
  assert.equal(checkerHelper.includes('page.'), false);
  assert.equal(createHash('sha256').update(morseFixtureBytes).digest('hex'), '54b79e005231f84fe0c23318bedf4a9d75123f3decde31e34d87ec56ffbbbc4c');
  assert.equal(morseFixtureBytes.length, 60236);
  const fixtureText = morseFixtureBytes.toString('utf8');
  const contractBody = morseContractSource.replace(/^import .*;\r?\n/gmu, '').replace(/^export /gmu, '');
  const coreBody = morseCoreSource.replace(/^import .*;\r?\n/gmu, '').replace(/^export /gmu, '');
  const normalizerBody = adapterContractVmSource.replace(/^export /gmu, '');
  const testBody = [
    'const fixture = JSON.parse(fixtureText);',
    'const validateInput = (() => { ' + contractBody + ' return validateFirstPartyMorseBondGraphInput; })();',
    'const calculate = (() => { const validateFirstPartyMorseBondGraphInput = validateInput; ' + coreBody + ' return calculateFirstPartyMorseBondGraph; })();',
    'const normalize = (() => { ' + normalizerBody + ' return validateSolverResult; })();',
    'const finite = (value, label) => assert.ok(Number.isFinite(value), label);',
    checkerHelper,
    'for (const fixtureCase of fixture.cases) { const result = normalize(calculate(fixtureCase.input)); assertMorseBondGraph(result, fixtureCase, "VM positive reference"); }',
    'const good = normalize(calculate(fixture.cases[3].input));',
    'const changedGraph = JSON.parse(JSON.stringify(good)); changedGraph.network.edges = []; assert.throws(() => assertMorseBondGraph(changedGraph, fixture.cases[3], "graph mutation"), /canonical explicit edges/u);',
    'const changedColor = JSON.parse(JSON.stringify(good)); changedColor.network.nodeValues = [0,0,0]; assert.throws(() => assertMorseBondGraph(changedColor, fixture.cases[3], "color mutation"), /no scalar coloring/u);',
    'const changedMetric = JSON.parse(JSON.stringify(good)); changedMetric.metrics[5].value += 1; assert.throws(() => assertMorseBondGraph(changedMetric, fixture.cases[3], "numeric mutation"), /differs from the frozen analytic development value/u);',
    'const changedCoordinate = JSON.parse(JSON.stringify(good)); changedCoordinate.network.nodeCoordinatesAngstrom[0][0] += 0.1; assert.throws(() => assertMorseBondGraph(changedCoordinate, fixture.cases[3], "coordinate mutation"), /centered coordinate/u);',
    'const invalids = [',
    '  { input: { ...fixture.cases[3].input, coordinatesAngstrom: [[0,0,0],[0.05,0,0],[0,4,0]] }, message: "Morse bond graph bonded separation must be at least 0.1 Angstrom." },',
    '  { input: { ...fixture.cases[3].input, bonds: [[0,1],[1,0],[1,2]] }, message: "Morse bond graph edges must be unique regardless of endpoint order." },',
    '  { input: { ...fixture.cases[3].input, bonds: [[0,1],[0,2],[1,3]] }, message: "Morse bond graph edge indices must be distinct and within the supplied site list." },',
    '  { input: { ...fixture.cases[0].input, coordinatesAngstrom: [[0,0,0],[0.99,0,0]], rangeInverseAngstrom: 4, equilibriumDistanceAngstrom: 3 }, message: "Morse bond graph exponent x must be within [-8, 40]." },',
    '];',
    'for (const item of invalids) { let message = ""; try { validateInput(item.input); } catch (error) { message = String(error.message); } assert.equal(message, item.message); }',
  ].join('\n');
  runInNewContext(testBody, { assert, fixtureText, adapterContractSource, morseContractSource, morseCoreSource }, { timeout: 500 });
});



test('OpenChemLib structural assertion helper rejects mutations using synthetic contract data only', () => {
  const finiteStart = checker.indexOf('function finite(value, label) {');
  const rationalStart = checker.indexOf('function rationalNumber(value) {', finiteStart);
  const parserStart = checker.indexOf('function parseXyz(text) {', rationalStart);
  const helperStart = checker.indexOf('function assertOpenChemLibVarietyResult(result, fixtureCase) {', parserStart);
  const helperEnd = checker.indexOf('// OPEN_CHEMLIB_VARIETY_ASSERTION_HELPER_END', helperStart);
  assert.ok(finiteStart >= 0 && rationalStart > finiteStart && parserStart > rationalStart
    && helperStart > parserStart && helperEnd > helperStart, 'extract the real finite, XYZ, and OCL assertion helpers only');
  const testBody = checker.slice(finiteStart, rationalStart) + checker.slice(parserStart, helperStart)
    + checker.slice(helperStart, helperEnd) + String.raw`
    const fixture = JSON.parse(fixtureText);
    const fixtureCase = fixture.cases[0];
    function synthetic() { return { summary:'MMFF94 minimization converged', metrics:[
      {label:'Initial MMFF94 total energy',value:0,units:'kcal/mol'},
      {label:'Minimized MMFF94 total energy',value:-1,units:'kcal/mol'},
      {label:'Energy change',value:-1,units:'kcal/mol'},
      {label:'Minimizer return code',value:0,units:'code'},
      {label:'Explicit atom count',value:fixtureCase.expectedExplicitAtoms,units:'atoms'}],
      structure:{format:'xyz',label:'Minimized MMFF94 geometry (XYZ)',data:'5\nsynthetic\nC 0 0 0\nH 1 0 0\nH 0 1 0\nH 0 0 1\nH -1 0 0\n'}, provenance:{forceFieldTable:'MMFF94',method:'MMFF94 molecular mechanics geometry minimization'} }; }
    const valid = synthetic(); assert.equal(assertOpenChemLibVarietyResult(valid, fixtureCase).atomCount, 5);
    const badCount = synthetic(); badCount.metrics[4].value++; assert.throws(() => assertOpenChemLibVarietyResult(badCount, fixtureCase));
    const badEnergy = synthetic(); badEnergy.metrics[1].value = 1; assert.throws(() => assertOpenChemLibVarietyResult(badEnergy, fixtureCase));
    const badDelta = synthetic(); badDelta.metrics[2].value = -0.5; assert.throws(() => assertOpenChemLibVarietyResult(badDelta, fixtureCase));
    const badUnit = synthetic(); badUnit.metrics[0].units = 'Eh'; assert.throws(() => assertOpenChemLibVarietyResult(badUnit, fixtureCase));
    const badLabel = synthetic(); badLabel.metrics[0].label = 'Other energy'; assert.throws(() => assertOpenChemLibVarietyResult(badLabel, fixtureCase));
    const badFormula = synthetic(); badFormula.structure.data = badFormula.structure.data.replace('C 0 0 0','N 0 0 0'); assert.throws(() => assertOpenChemLibVarietyResult(badFormula, fixtureCase));
    const nonfinite = synthetic(); nonfinite.metrics[0].value = Infinity; assert.throws(() => assertOpenChemLibVarietyResult(nonfinite, fixtureCase));
    const badCoordinate = synthetic(); badCoordinate.structure.data = badCoordinate.structure.data.replace('H 1 0 0','H NaN 0 0'); assert.throws(() => assertOpenChemLibVarietyResult(badCoordinate, fixtureCase));
    const badRows = synthetic(); badRows.structure.data = badRows.structure.data.replace('H -1 0 0\n',''); assert.throws(() => assertOpenChemLibVarietyResult(badRows, fixtureCase));
    const variantCase = fixture.cases[4];
    const variantRows = ['C 0 0 0','C 1 0 0','C 2 0 0','C 3 0 0','C 4 0 0','C 5 0 0','N 0 1 0','H 0 2 0','H 1 2 0','H 2 2 0','H 3 2 0','H 4 2 0','H 5 2 0','H 6 2 0'];
    const variant = { summary:'MMFF94s minimization converged', metrics:[
      {label:'Initial MMFF94s total energy',value:0,units:'kcal/mol'},
      {label:'Minimized MMFF94s total energy',value:-1,units:'kcal/mol'},
      {label:'Energy change',value:-1,units:'kcal/mol'},
      {label:'Minimizer return code',value:0,units:'code'},
      {label:'Explicit atom count',value:14,units:'atoms'}],
      structure:{format:'xyz',label:'Minimized MMFF94s geometry (XYZ)',data:'14\nsynthetic\n'+variantRows.join('\n')+'\n'},
      provenance:{forceFieldTable:'MMFF94s',method:'MMFF94s molecular mechanics geometry minimization'} };
    assert.equal(assertOpenChemLibVarietyResult(variant, variantCase).forceFieldTable, 'MMFF94s');
    const badVariantProvenance = { ...variant, provenance:{forceFieldTable:'MMFF94'} };
    assert.throws(() => assertOpenChemLibVarietyResult(badVariantProvenance, variantCase));
    const badVariantMethod = { ...variant, provenance:{...variant.provenance,method:'MMFF94 molecular mechanics geometry minimization'} };
    assert.throws(() => assertOpenChemLibVarietyResult(badVariantMethod, variantCase));
    const raisedVariant = { ...variant, metrics:variant.metrics.map(item => ({...item})) };
    raisedVariant.metrics[1].value = 1; raisedVariant.metrics[2].value = 1;
    assert.throws(() => assertOpenChemLibVarietyResult(raisedVariant, variantCase));
  `;
  runInNewContext(testBody, { assert, fixtureText: openChemLibVarietyFixtureBytes.toString('utf8') }, { timeout: 300 });
});

test('RDKit source proposal stays bounded, same-origin, fail-closed, and explicitly unqualified', () => {
  assert.equal(createHash('sha256').update(rdkitFixtureBytes).digest('hex'), '57354a3e1087813f7995f2937be883f463e4f94782743c9ba9eaafb033e8d37f');
  assert.equal(rdkitFixtureBytes.length, 4616);
  assert.deepEqual(rdkitFixture.cases.map(item => [item.id, item.atomCount, item.bondCount, item.expectedAverageMolecularWeightDa]), [
    ['rdkit-water-v2000', 3, 2, 18.015], ['rdkit-methane-v2000', 5, 4, 16.043], ['rdkit-ethene-v2000', 6, 5, 28.054],
  ]);
  assert.equal(rdkitFixture.tolerances.averageMolecularWeightDaAbsolute, 0.001);
  assert.match(rdkitDescriptorContract, /MAX_MOL_BLOCK_BYTES = 12_000/u);
  assert.match(rdkitDescriptorContract, /MAX_ATOMS = 24/u);
  assert.match(rdkitDescriptorContract, /MAX_BONDS = 32/u);
  assert.match(rdkitDescriptorContract, /getPrototypeOf\(object\)/u);
  assert.match(rdkitDescriptorContract, /unknown|unsupported/u);
  assert.match(rdkitDescriptorAdapter, /validateRDKitDescriptorInput\(input\)/u);
  assert.match(rdkitDescriptorAdapter, /bindRDKitWorkerVersion\(new URL\('\.\/rdkit-descriptors-worker\.js', import\.meta\.url\)\)/u);
  assert.match(rdkitDescriptorAdapter, /AbortError/u);
  assert.match(rdkitDescriptorAdapter, /TimeoutError/u);
  assert.match(rdkitDescriptorAdapter, /active\)/u);
  assert.doesNotMatch(rdkitDescriptorAdapter, /\bfetch\s*\(/u);
  assert.match(rdkitDescriptorWorker, /JSON\.stringify\(\{ removeHs: false \}\)/u);
  assert.match(rdkitDescriptorWorker, /Supplied V2000 atom records/u);
  assert.match(rdkitDescriptorWorker, /JSON\.parse\(molecule\.get_descriptors\(\)\)/u);
  assert.match(rdkitDescriptorWorker, /finally\s*\{\s*try \{ molecule\?\.delete/u);
  assert.match(rdkitDescriptorWorker, /assertRDKitWorkerVersionToken\(workerUrl\)/u);
  assert.match(rdkitDescriptorWorker, /wasmUrl\.searchParams\.set\('engine', PACKAGE_VERSION\)/u);
  assert.match(rdkitDescriptorWorker, /globalThis\.initRDKitModule/u);
  assert.doesNotMatch(rdkitDescriptorWorker, /addEventListener\s*\(/u, 'the imported handler factory must not register a second listener');
  assert.doesNotMatch(rdkitDescriptorWorker, /\bfetch\s*\(/u);
  assert.match(rdkitDescriptorBootstrap, /importScripts\(wrapperUrl\.href\)/u);
  assert.match(rdkitDescriptorBootstrap, /await import\(handlerUrl\.href\)/u);
  assert.match(rdkitDescriptorBootstrap, /requestAccepted/u);
  assert.match(rdkitDescriptorBootstrap, /duplicateErrorSent/u);
  assert.match(rdkitDescriptorBootstrap, /workerUrl\.searchParams\.get\('v'\)/u);
  assert.match(rdkitDescriptorBootstrap, /workerUrl\.searchParams\.get\('engine'\)/u);
  assert.match(rdkitDescriptorBootstrap, /wrapperUrl\.origin !== origin/u);
  assert.match(rdkitDescriptorBootstrap, /handlerUrl\.origin !== origin/u);
  assert.doesNotMatch(rdkitDescriptorBootstrap, /\beval\s*\(|new Blob|blob:/iu);

  assert.deepEqual(rdkitPackageManifest.packages.map(item => item.name), ['openchemlib']);
  assert.equal(rdkitHeldSpecification.status, 'held-not-active');
  const rdkit = rdkitHeldSpecification.packageSpecification;
  assert.equal(rdkit.name, '@rdkit/rdkit');
  assert.equal(rdkit.version, '2026.9.3');
  assert.equal(rdkit.url, 'https://registry.npmjs.org/@rdkit/rdkit/-/rdkit-2026.9.3.tgz');
  assert.equal(rdkit.integrity, 'sha512-95tRQOv/ouVdi132vuLJGiTFhBWkfCM3bTANHWd6l7cBroilbkNfrfpaKiSMuiELy2i98TF1gRnlBTaedbXXqw==');
  assert.deepEqual(rdkit.requiredMembers, ['package/dist/RDKit_minimal.d.ts']);
  assert.match(rdkitPackageStage, /only the existing unscoped packages and the one reviewed RDKit package are accepted/u);
  assert.match(rdkitPackageStage, /license notice or stop for separate license review/u);
  assert.match(rdkitPackageStage, /redirect: 'error'/u);
  assert.match(rdkitPackageStage, /assertHostedEnvironment\(\)/u);

  assert.doesNotMatch(solverRegistry, /id: 'rdkitjs-structural-descriptors'/u, 'RDKit prototype is not an active registry route');
  assert.match(solverReadme, /candidate is skipped and is not an active route/u);
  assert.match(solverReadme, /exact notice can be reviewed/u);
  const rdkitCandidate = researchCatalogue.candidates.find(item => item.id === 'rdkitjs-structural-descriptors');
  assert.equal(rdkitCandidate.execution, 'local-browser');
  assert.equal(rdkitCandidate.implementationStatus, 'skipped');
  assert.match(rdkitCandidate.reason, /quarantined.*exact license notice.*package redistribution, route activation, and browser scoring remain disabled/u);
  assert.match(rdkitCandidate.proofStatus,
    /run 189.*selected license member missing.*four checked alternate member spellings/u);
  assert.match(siteBuilder, /rdkitDescriptorSourceGate/u);
  assert.match(siteBuilder, /candidateCount, 29|candidates\?\.length, 30/u);
  assert.match(checker, /heldChecks: \[\]/u);
  assert.match(checker, /recordHeldRDKitCheck/u);
  assert.match(checker, /state: 'held'/u);
  assert.match(checker, /rdkitjs-three-v2000-human-script-mass-count-and-supplied-geometry/u);
  assert.match(checker, /rdkitjs-invalid-cancel-clear-and-same-origin-worker-wasm-csp/u);
  assert.doesNotMatch(checker, /await openSolver\('rdkitjs-structural-descriptors'\)/u);
  assert.match(pagesWorkflow, /tests\/rdkit-descriptors-contract\.test\.mjs/u);
  assert.match(pagesWorkflow, /tests\/rdkit-descriptors-worker\.test\.mjs/u);
  assert.match(pagesWorkflow, /tests\/rdkit-descriptors-bootstrap\.test\.mjs/u);
  assert.match(pagesWorkflow, /tests\/rdkit-descriptors-adapter\.test\.mjs/u);
  assert.match(pagesWorkflow, /Qualify admitted solver routes before deployment/u);
  assert.match(pagesWorkflow, /Qualify admitted solver routes on the published site/u);
});

test('OpenChemLib adds two bounded table rows using fixture IDs', () => {
  assert.match(checker, /check\(`openchemlib-\$\{fixtureCase\.id\}-human-script-export-and-bounded-xyz`/u);
  assert.deepEqual(openChemLibVarietyFixture.cases.map(item => item.id), ['ocl-methane','ocl-ethane','ocl-cyclopropane','ocl-benzene','ocl-aniline-mmff94s','ocl-aniline-mmff94s-plus']);
  assert.match(checker, /assert\.equal\(evidence\.checks\.length, publicProfile \? 181 - OMITTED_CHECKS\.length \+ 2 : 181,/u);
  assert.match(checker, /currentCuratedTotal, 108/u);
  assert.deepEqual(openChemLibVarietyFixture.cases.slice(4).map(item => item.input), [
    { smiles:'Nc1ccccc1', maxIterations:1000, forceFieldTable:'MMFF94s' },
    { smiles:'Nc1ccccc1', maxIterations:1000, forceFieldTable:'MMFF94s+' },
  ]);
  assert.equal(Object.hasOwn(openChemLibVarietyFixture.cases[4], 'expectedEnergyKcalMol'), false);
  assert.equal(Object.hasOwn(openChemLibVarietyFixture.cases[5], 'expectedEnergyKcalMol'), false);
});

test('OpenChemLib validates table selection before worker construction and initialization', () => {
  const adapterValidation = openChemLibAdapter.indexOf('validateOpenChemLibRequest(input)');
  const adapterWorker = openChemLibAdapter.indexOf('new Worker(');
  const workerValidation = openChemLibWorker.indexOf('if (!FORCE_FIELD_TABLES.includes(forceFieldTable))');
  const workerInitialize = openChemLibWorker.indexOf('await initialize()');
  assert.ok(adapterValidation >= 0 && adapterValidation < adapterWorker, 'invalid table must reject before adapter creates a worker');
  assert.ok(workerValidation >= 0 && workerValidation < workerInitialize, 'worker must reject invalid table before loading resources');
  assert.match(openChemLibWorker, /runOpenChemLibSingle/u);
  assert.match(openChemLibSingle, /new OCL\.ForceFieldMMFF94\(molecule, forceFieldTable\)/u);
  assert.match(openChemLibInput, /\['MMFF94', 'MMFF94s', 'MMFF94s\+'\]\.includes\(forceFieldTable\)/u);
  assert.match(openChemLibInput, /return \{ smiles, maxIterations, conformerCount, forceFieldTable \}/u);
  assert.match(openChemLibAdapter, /worker\.postMessage\(request\)/u);
});

test('solver PNG evidence retains the current allowlist without inactive prototype screenshots', () => {
const imageAllowlistText = checker.match(/const IMAGE_NAMES = new Set\(\[([^\]]*)\]\);/u)?.[1];
assert.ok(imageAllowlistText, 'the solver screenshot allowlist remains a literal fixed set');
const imageNames = Array.from(imageAllowlistText.matchAll(/'([^']+)'/gu), match => match[1]);
assert.deepEqual(imageNames, [
  'openchemlib-water-mmff94.png', 'qft-rhf-sto3g-h2.png', 'nmajs-gnm-path.png', 'openmm-lj-pair.png', 'lammps-lj-pair.png',
  'webgpu-q-cpu-h2.png', 'huckel-pi-benzene.png', 'huckel-fused-six-six.png', 'huckel-fused-five-seven.png',
  'first-party-gnm-cube.png', 'first-party-anm-tetrahedron.png', 'first-party-distance-geometry-tetrahedron.png',
  'first-party-proper-superposition.png', 'first-party-mass-inertia.png', 'first-party-point-charge-coulomb.png',
  'first-party-coulomb-field-probes.png', 'first-party-debye-point-scattering.png', 'first-party-pair-distance-histogram.png', 'first-party-signed-torsion-geometry.png',
  'lammps-harmonic-valence.png', 'lammps-harmonic-dihedral-cis-plus-n1.png', 'lammps-harmonic-dihedral-trans-plus-n1.png',
  'lammps-harmonic-dihedral-orthogonal-minus-n2.png', 'lammps-harmonic-dihedral-orthogonal-plus-n0.png',
  'lammps-harmonic-dihedral-cis-minus-n0.png', 'lammps-harmonic-dihedral-two-components-mixed-bond.png',
  'first-party-anm-mass-unit-full.png', 'first-party-anm-mass-uniform4-full.png', 'first-party-anm-mass-heavy-apex-full.png',
  'first-party-anm-mass-heavy-apex-lowest-pair.png', 'first-party-anm-mass-heavy-apex-spring4.png',
  'first-party-morse-bond-graph.png', 'first-party-graph-automorphism.png', 'openchemlib-benzene-mmff94.png', 'nmajs-gnm-star.png', 'nmajs-gnm-mode-profile.png',
  'first-party-sphere-union-area-overlap.png', 'first-party-sphere-union-area-max-bounds.png',
  'first-party-coulomb-matrix-spectrum-ordinary.png',
  'first-party-coulomb-matrix-spectrum.png', 'molstar-tmalign-ca-overlay.png',
]);
assert.deepEqual(imageNames.slice(-3), [
  'first-party-coulomb-matrix-spectrum-ordinary.png',
  'first-party-coulomb-matrix-spectrum.png',
  'molstar-tmalign-ca-overlay.png',
]);
assert.equal(imageNames.length, 41);
});

test('ordinary solver screenshots retain strict ink while extreme-span captures stay unqualified diagnostics', () => {
  const helperStart = checker.indexOf('// WORKFLOW_IMAGE_CAPTURE_HELPERS_BEGIN');
  const helperEnd = checker.indexOf('// WORKFLOW_IMAGE_CAPTURE_HELPERS_END', helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart, 'extract only the owned PNG capture helpers');
  const helpers = checker.slice(helperStart, helperEnd);
  const png = Buffer.from([0, 80, 78, 71]);
  const contextFor = (sceneInkPixels, fullFrameSceneInkPixels) => {
    const evidence = { images: [] };
    let saves = 0;
    const context = {
      assert, Buffer, evidence, IMAGE_NAMES: new Set([
        'first-party-coulomb-matrix-spectrum-ordinary.png',
        'first-party-sphere-union-area-max-bounds.png',
      ]), MAX_PNG: 100, IMAGE_DIR: 'images',
      path: { join: (...parts) => parts.join('/') },
      sha256: () => '0'.repeat(64), mkdirSync: () => {}, writeFileSync: () => {}, save: () => { saves += 1; },
      spherePaletteFootprintMetrics: () => null,
      sceneInkMetrics: (_bytes, options) => ({ width: 1269, height: 559,
        sceneInkPixels: options.region.left === 0 ? fullFrameSceneInkPixels : sceneInkPixels }),
    };
    return { context, evidence, saved: () => saves };
  };

  const lowOrdinary = contextFor(1669, 3537);
  assert.throws(() => runInNewContext(helpers + "\ncapture('first-party-coulomb-matrix-spectrum-ordinary.png', png);",
    { ...lowOrdinary.context, png }, { timeout: 100 }), /requiredGreaterThan=5000/u,
  'an ordinary low-ink screenshot must still fail the strict threshold');

  const ordinary = contextFor(5001, 5001);
  runInNewContext(helpers + "\nglobalThis.result = capture('first-party-coulomb-matrix-spectrum-ordinary.png', png);",
    { ...ordinary.context, png }, { timeout: 100 });
  assert.equal(ordinary.evidence.images[0].sceneInk.sceneInkPixels, 5001);
  assert.equal(Object.hasOwn(ordinary.evidence.images[0], 'visualWarning'), false);
  assert.equal(ordinary.saved(), 1);

  const extreme = contextFor(1669, 3537);
  runInNewContext(helpers + "\nglobalThis.result = captureDiagnostic('first-party-sphere-union-area-max-bounds.png', png);",
    { ...extreme.context, png }, { timeout: 100 });
  const row = extreme.evidence.images[0];
  assert.equal(row.sceneInk.sceneInkPixels, 1669);
  assert.equal(row.fullFrameSceneInkPixels, 3537);
  assert.equal(row.visualDisposition, 'unqualified-extreme-coordinate-diagnostic');
  assert.equal(row.visualWarning, 'extreme-coordinate visual fit/visibility unverified');
  assert.equal(row.sceneInkThresholdApplied, false);
  assert.equal(extreme.saved(), 1);

  const blankExtreme = contextFor(0, 0);
  runInNewContext(helpers + "\nglobalThis.result = captureDiagnostic('first-party-sphere-union-area-max-bounds.png', png);",
    { ...blankExtreme.context, png }, { timeout: 100 });
  assert.equal(blankExtreme.evidence.images[0].sceneInk.sceneInkPixels, 0);
  assert.equal(blankExtreme.evidence.images[0].visualDisposition, 'unqualified-extreme-coordinate-diagnostic');
  assert.equal(blankExtreme.evidence.images[0].visualWarning, 'extreme-coordinate visual fit/visibility unverified');

  const highInkExtreme = contextFor(9000, 9000);
  runInNewContext(helpers + "\nglobalThis.result = captureDiagnostic('first-party-sphere-union-area-max-bounds.png', png);",
    { ...highInkExtreme.context, png }, { timeout: 100 });
  assert.equal(highInkExtreme.evidence.images[0].sceneInk.sceneInkPixels, 9000);
  assert.equal(highInkExtreme.evidence.images[0].visualDisposition, 'unqualified-extreme-coordinate-diagnostic');
  assert.equal(highInkExtreme.evidence.images[0].sceneInkThresholdApplied, false);
  assert.equal(highInkExtreme.saved(), 1);
  assert.deepEqual(Array.from(checker.matchAll(/\bcheck\('([^']+)'/gu), match => match[1]).filter(name => name.includes('display-diagnostic-unqualified')),
    ['first-party-sphere-union-area-maximum-bounds-display-diagnostic-unqualified']);
});

test('retained route families preserve the historical checker ID digest and held checks stay separate', () => {
  const ids = Array.from(checker.matchAll(/\bcheck\((?:'([^']+)'|publicProfile \? '([^']+)' : '([^']+)')/gu), match => match[1] ?? match[3]);
  const added = new Set([
    'first-party-morse-bond-graph-frozen-fixture-binding',
    'first-party-debye-point-scattering-equal-line-triplet-q-response-human-script-export',
    'first-party-debye-point-scattering-signed-line-triplet-q-response-human-script-export',
    'first-party-debye-point-scattering-tetrahedron-self-pair-interference-human-script-export',
    'first-party-morse-bond-graph-four-cases-human-script-export-and-contained-scene',
    'first-party-morse-bond-graph-maximum-count-and-success-then-invalid-clear',
    'first-party-graph-automorphism-reference-fixture-frozen-and-bound',
    'first-party-graph-automorphism-four-cases-human-script-export-and-centered-geometry-match-reference',
    'first-party-graph-automorphism-bounded-enumeration-disconnected-validity-and-error-clear',
    'first-party-pair-distance-histogram-frozen-hand-reference-fixture-bound',
    'first-party-pair-distance-histogram-four-hand-cases-human-script-export-and-default-scene',
    'first-party-pair-distance-histogram-32-point-32-bin-42-metric-bound',
    'first-party-pair-distance-histogram-invalid-input-after-success-clears-output-metrics-export-and-geometry',
    'first-party-pair-distance-histogram-cancel-and-clear-remove-worker-result-and-geometry',
    'first-party-pair-distance-histogram-accessors-and-tojson-rejected-without-invocation',
    'first-party-pair-distance-histogram-same-origin-versioned-worker-strict-csp',
    'first-party-sphere-union-area-source-only-analytic-fixture-bound',
    'first-party-sphere-union-area-single-and-three-curated-human-script-export-parity',
    'first-party-sphere-union-area-maximum-bounds-display-diagnostic-unqualified',
    'first-party-sphere-union-area-invalid-abort-clear-and-same-origin-worker-csp',
    'first-party-coulomb-matrix-spectrum-source-only-analytic-fixture-bound',
    'first-party-coulomb-matrix-spectrum-curated-plus-24-site-human-script-export-and-centered-xyz',
    'first-party-coulomb-matrix-spectrum-invalid-cancel-clear-and-same-origin-worker-csp',
    'openchemlib-seeded-ensemble-human-script-finite-status-selected-xyz-parity',
    'molstar-tmalign-exact-assets-present-on-same-origin',
    'molstar-tmalign-1crn-known-rigid-motion-human-script-numeric-and-ca-overlay',
    'molstar-tmalign-explicitly-synthetic-four-point-self-control',
  ]);
  assert.deepEqual(Array.from(checker.matchAll(/'((?:first-party-linear-rigid-rotor|first-party-cell-reciprocal-plane|first-party-fractional-phase-sum)[^']+)'/gu), match => match[1]), [
    'first-party-linear-rigid-rotor-reference-fixture-frozen-and-three-inputs-bound',
    'first-party-linear-rigid-rotor-three-cases-match-frozen-values-human-script-tables-export-and-contained-scene',
    'first-party-linear-rigid-rotor-invalid-cancel-and-clear-remove-tables-export-and-geometry',
    'first-party-linear-rigid-rotor-same-origin-module-worker-and-strict-CSP-clean',
    'first-party-cell-reciprocal-plane-three-frozen-inputs-exactly-bound',
    'first-party-cell-reciprocal-plane-three-cases-human-script-api-raw-export-and-geometry-match-frozen-references',
    'first-party-cell-reciprocal-plane-success-invalid-and-clear-remove-all-output-and-geometry',
    'first-party-cell-reciprocal-plane-same-origin-module-worker-and-strict-CSP-clean',
    'first-party-fractional-phase-sum-five-frozen-inputs-exactly-bound',
    'first-party-fractional-phase-sum-five-cases-human-script-api-raw-export-and-scene-match-frozen-references',
    'first-party-fractional-phase-sum-cancel-invalid-after-success-clear-and-replacement',
    'first-party-fractional-phase-sum-same-origin-module-worker-strict-CSP-clean',
  ], 'all twelve omitted prototype checks remain explicit and held outside the passed-check inventory');
  assert.deepEqual(Array.from(checker.matchAll(/recordHeldRDKitCheck\('([^']+)'\)/gu), match => match[1]), [
    'rdkitjs-three-v2000-human-script-mass-count-and-supplied-geometry',
    'rdkitjs-invalid-cancel-clear-and-same-origin-worker-wasm-csp',
  ], 'license-held browser checks are recorded separately from passed checks');
  assert.deepEqual(ids.filter(id => added.has(id)).sort(), [...added].sort());
  // Normalize the intentional historical route-ID renames for comparison only.
  const prior = ids.filter(id => !added.has(id) && !['public-profile-release-catalogue-runtime-and-withholding-bound', 'public-rights-withheld-routes-unavailable-without-substitution', 'nmajs-returned-mode-profile-human-script-p4-components-and-aggregate-restoration'].includes(id)).map(id => {
    if (id === 'first-party-debye-point-scattering-32-site-64-q-input-respects-131-metric-budget') {
      return 'first-party-debye-point-scattering-32-site-64-q-input-respects-66-metric-budget';
    }
    if (id === 'all-twenty-one-candidate-solver-routes-zero-page-console-external-http-and-csp-errors') {
      return 'all-fifteen-solver-routes-zero-page-console-external-http-and-csp-errors';
    }
    if (id === 'published-research-directory-separates-twenty-one-candidate-routes-from-nine-current-deferred-candidates') {
      return 'published-research-directory-separates-fifteen-integrated-routes-from-five-current-deferred-candidates';
    }
    return id;
  });
  assert.equal(prior.length, 135);
  assert.equal(createHash('sha256').update(prior.join('\n')).digest('hex'),
    '241cda1d5be61d8760a491517c9127e08b341fd2ab4e3f0ce1e644c8fd29ecdf');
});

test('hosted browser failure annotation is bounded and workflow-command escaped', () => {
  const helperStart = checker.indexOf('function escapeWorkflowCommandField(value, maximum) {');
  const helperEnd = checker.indexOf('// WORKFLOW_FAILURE_ANNOTATION_HELPERS_END', helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart, 'extract only the bounded failure annotation helpers');
  const helper = checker.slice(helperStart, helperEnd);
  let stderr = '';
  const testBody = helper + String.raw`
    emitFailureAnnotation({
      phase: 'phase%0A::warning::fake',
      subcheck: 'subcheck\r\nsecond-line',
      name: 'TypeError',
      message: 'bounded failure%0A::error title=forged::fake\r\nnext',
    }, [{ name: 'first completed check' }]);
  `;
  runInNewContext(testBody, {
    process: { env: { GITHUB_ACTIONS: 'true' }, stderr: { write(value) { stderr += value; } } },
  }, { timeout: 200 });
  assert.equal(stderr, '::error title=Packaged browser solver check failed::phase=phase%250A::warning::fake; subcheck=subcheck%0D%0Asecond-line; name=TypeError; message=bounded failure%250A::error title=forged::fake%0D%0Anext; completedChecks=1; lastPassed=first completed check\n');
  assert.equal(stderr.slice(0, -1).includes('\r'), false, 'untrusted carriage returns stay escaped');
  assert.equal(stderr.slice(0, -1).includes('\n'), false, 'untrusted newlines cannot create another workflow command');
  assert.ok(!stderr.includes('pageState') && !stderr.includes('raw-output') && !stderr.includes('input-json'),
    'the annotation must not include page state, results, or inputs');
  let localStderr = '';
  runInNewContext(helper + String.raw`emitFailureAnnotation({ phase: 'x', subcheck: 'y', name: 'Error', message: 'z' }, []);`, {
    process: { env: { GITHUB_ACTIONS: 'false' }, stderr: { write(value) { localStderr += value; } } },
  }, { timeout: 200 });
  assert.equal(localStderr, '', 'local execution adds no workflow annotation');
  const bounded = runInNewContext(helper + String.raw`buildFailureAnnotation({
    phase: 'p'.repeat(100), subcheck: 's'.repeat(140), name: 'n'.repeat(100), message: 'm'.repeat(700),
  }, []);`, {}, { timeout: 200 });
  assert.match(bounded, /phase=p{80}; subcheck=s{120}; name=n{80}; message=m{600}; completedChecks=0; lastPassed=none/u);
});

test('research catalogue accepts bounded expansion while preserving size and record checks', async () => {
  const start = solverApp.indexOf('async function loadResearchCatalogue() {');
  const end = solverApp.indexOf('\nfunction renderEvidence(entry) {', start);
  assert.ok(start >= 0 && end > start, 'extract the actual research catalogue loader only');
  let loader = solverApp.slice(start, end).trim();
  loader = loader.replace("new URL('./catalogue.json', import.meta.url)", "new URL('./catalogue.json', 'https://example.test/dataviewer/solvers/app.mjs')");
  assert.ok(!loader.includes('import.meta'), 'the isolated loader has no module-only dependency');
  const active = researchCatalogue.candidates.filter(candidate => candidate.implementationStatus === 'implemented');
  const responseFor = async bytes => ({
    ok: true, status: 200,
    body: { getReader() {
      let sent = false;
      return {
        async read() { if (sent) return { done: true }; sent = true; return { done: false, value: bytes }; },
        async cancel() {}, releaseLock() {},
      };
    } },
  });
  const run = async (catalogue, registryIds = active.map(candidate => candidate.id)) => {
    const bytes = new TextEncoder().encode(JSON.stringify(catalogue));
    const state = { summary: '', research: [], archived: [] };
    const sandbox = {
      URL, TextDecoder, Uint8Array,
      fetch: async () => responseFor(bytes),
      publicSolverList: () => registryIds.map(id => ({ id })),
      catalogueCard: candidate => ({ candidate, classList: { add() {} }, append() {} }),
      document: { createElement: () => ({ className: '', textContent: '' }) },
      el: {
        researchSummary: { set textContent(value) { state.summary = value; } },
        researchList: { replaceChildren(...children) { state.research = children; } },
        archivedResearchList: { replaceChildren(...children) { state.archived = children; } },
      },
    };
    await runInNewContext(`${loader}\nloadResearchCatalogue()`, sandbox, { timeout: 500 });
    return state;
  };
  const expanded = count => {
    const catalogue = structuredClone(researchCatalogue);
    while (catalogue.candidates.length < count) {
      const index = catalogue.candidates.length;
      catalogue.candidates.push({
        ...catalogue.candidates[0], id: `bounded-probe-${index}`,
        name: `Bounded probe ${index}`, implementationStatus: 'research-only',
      });
    }
    return catalogue;
  };
  const actual = await run(researchCatalogue);
  assert.match(actual.summary, new RegExp(`${researchCatalogue.candidates.length} candidates · ${active.length} runnable here`, 'u'));
  assert.equal(actual.research.length, researchCatalogue.candidates.length);
  const limit64 = await run(expanded(64));
  assert.match(limit64.summary, new RegExp(`64 candidates · ${active.length} runnable here`, 'u'));
  assert.equal(limit64.research.length, 64);
  const overLimit65 = await run(expanded(65));
  assert.equal(overLimit65.summary, 'Research catalogue unavailable');
  assert.match(overLimit65.research[0].textContent, /Catalogue schema or candidate count is invalid\./u);
  const minimum10 = structuredClone(researchCatalogue);
  minimum10.candidates = minimum10.candidates.slice(0, 10).map(candidate => ({ ...candidate, implementationStatus: 'research-only' }));
  const minimumAccepted = await run(minimum10, []);
  assert.equal(minimumAccepted.research.length, 10);
  assert.match(minimumAccepted.summary, /10 candidates · 0 runnable here/u);
  const belowMinimum = structuredClone(minimum10);
  belowMinimum.candidates.length = 9;
  const minimum9 = await run(belowMinimum, []);
  assert.equal(minimum9.summary, 'Research catalogue unavailable');
  assert.match(minimum9.research[0].textContent, /Catalogue schema or candidate count is invalid\./u);
  const registryMismatch = await run(researchCatalogue, []);
  assert.equal(registryMismatch.summary, 'Research catalogue unavailable');
  assert.match(registryMismatch.research[0].textContent, /Runnable catalogue entries do not match the evidence-backed solver registry\./u);
  const tooLarge = structuredClone(researchCatalogue);
  tooLarge.candidates[0].reason = 'x'.repeat(129_000);
  const byteLimit = await run(tooLarge);
  assert.match(byteLimit.research[0].textContent, /Catalogue exceeds the 128 KB display limit\./u);
  const invalid = structuredClone(researchCatalogue);
  invalid.candidates[0].primaryLinks = [];
  const invalidRecord = await run(invalid);
  assert.match(invalidRecord.research[0].textContent, /Catalogue contains an invalid candidate record\./u);
});


test('nmaJS analytical variety source fixture and three chooser cases are bound', () => {
  assert.equal(nmajsVarietyFixture.schema, 'crystaldeveloper.nmajs-gnm-analytical-variety-reference.v1');
  assert.deepEqual(nmajsVarietyFixture.cases.map(item => item.id), ['nmajs-gnm-two-node-pair', 'nmajs-gnm-four-node-path', 'nmajs-gnm-three-leaf-star']);
  const nmajsRegistryStart = solverRegistry.indexOf("id: 'nmajs-gnm'");
  const nmajsRegistryEnd = solverRegistry.indexOf("id: 'openmm-lj-pair'", nmajsRegistryStart);
  assert.ok(nmajsRegistryStart >= 0 && nmajsRegistryEnd > nmajsRegistryStart);
  const nmajsRegistry = solverRegistry.slice(nmajsRegistryStart, nmajsRegistryEnd);
  const nmajsExamplePositions = ['nmajs-gnm-two-node-pair','nmajs-gnm-four-node-path','nmajs-gnm-three-leaf-star'].map(id => nmajsRegistry.indexOf(`id: '${id}'`));
  assert.ok(nmajsExamplePositions.every(position => position >= 0));
  assert.ok(nmajsExamplePositions[0] < nmajsExamplePositions[1] && nmajsExamplePositions[1] < nmajsExamplePositions[2]);
  assert.match(checker, /nmajs-gnm-analytical-variety-reference\.json/u);
  assert.match(checker, /assert\.equal\(evidence\.checks\.length, publicProfile \? 181 - OMITTED_CHECKS\.length \+ 2 : 181,/u);
  assert.match(checker, /nmajs-gnm-star\.png/u);
  assert.match(checker, /nmajs-returned-mode-profile-human-script-p4-components-and-aggregate-restoration/u);
  assert.match(checker, /nmajs-gnm-mode-profile\.png/u);
  assert.equal(nmajsVarietyFixture.claims.independentPhysicalMolecularValidation, false);
  assert.equal(nmajsVarietyFixture.claims.eigenvectorBasisOrSignOracle, false);
  assert.equal(nmajsModeFixture.runtimeObserved, false);
  assert.equal(nmajsModeFixture.solverQualifiedByFixture, false);
  assert.equal(nmajsModeFixture.aggregateReference.relativeFluctuations[0], 0.875);
  assert.match(nmajsModeFixture.warning, /absolute components of a returned basis vector/u);
});




