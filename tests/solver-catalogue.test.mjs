import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { getSolver, publicSolverList, solverRegistry } from '../dataviewer/solvers/registry.mjs';
import { validateAdapter } from '../dataviewer/solvers/adapter-contract.mjs';
assert.equal(process.version, 'v24.22.3', 'the owned catalogue regression runs on the pinned installed Node runtime');
console.log(`Observed solver catalogue test runtime: ${process.version}`);
const weightedReference = JSON.parse(readFileSync(new URL('./fixtures/first-party-weighted-proper-superposition-reference.json', import.meta.url), 'utf8'));
const debyeQ = JSON.parse(readFileSync(new URL('./fixtures/first-party-debye-q-response-reference.json', import.meta.url), 'utf8'));
const pairHistogram = JSON.parse(readFileSync(new URL('./fixtures/first-party-pair-distance-histogram-reference.json', import.meta.url), 'utf8'));
const pairHistogramChooserCases = JSON.parse(JSON.stringify(pairHistogram.cases));

const catalogueText = readFileSync(new URL('../dataviewer/solvers/catalogue.json', import.meta.url), 'utf8');
const catalogue = JSON.parse(catalogueText);
const solverIndexHtml = readFileSync(new URL('../dataviewer/solvers/index.html', import.meta.url), 'utf8');
const siteBuilderText = readFileSync(new URL('../scripts/build-dataviewer-site.mjs', import.meta.url), 'utf8');
const specExcludedCandidates = [
  'first-party-linear-rigid-rotor', 'first-party-cell-reciprocal-plane-geometry', 'first-party-fractional-phase-sum',
];

test('every registered adapter has reviewed source evidence and empty graph evidence is rejected', () => {
  for (const adapter of solverRegistry) {
    assert.equal(validateAdapter(adapter), adapter, `${adapter.id} must satisfy the adapter evidence gate`);
  }
  const graph = solverRegistry.find(adapter => adapter.id === 'first-party-graph-automorphism');
  assert.ok(graph);
  assert.deepEqual(graph.evidence.map(({ title, url, checkedAt }) => ({ title, url, checkedAt })), [
    { title: 'SageMath graph automorphism groups and vertex partitions', url: 'https://doc.sagemath.org/html/en/reference/graphs/sage/graphs/generic_graph.html#sage.graphs.generic_graph.GenericGraph.automorphism_group', checkedAt: '2026-12-08' },
    { title: 'Original graph automorphism model and limits at source 730b18e', url: 'https://github.com/wowo515151/crystal-developer/blob/730b18e3f31353e26d50241e7d1920260be74ecd/dataviewer/solvers/README.md#first-party-class-preserving-graph-automorphisms', checkedAt: '2026-12-08' },
  ]);
  assert.throws(() => validateAdapter({ ...graph, evidence: [] }), {
    name: 'TypeError', message: 'Adapter requires reviewed source evidence.',
  });
  const coulombSpectrum = solverRegistry.find(adapter => adapter.id === 'first-party-coulomb-matrix-spectrum');
  assert.ok(coulombSpectrum);
  assert.equal(coulombSpectrum.evidence[0].checkedAt, '2026-12-09', 'accepted Source 905/run 180 evidence check date');
});

test('source-only rigid-rotor build fixture pin matches the retained reference bytes', () => {
  const fixtureBytes = readFileSync(new URL('./fixtures/first-party-linear-rigid-rotor-reference.json', import.meta.url));
  const sha256 = createHash('sha256').update(fixtureBytes).digest('hex');
  const sourceHashPin = siteBuilderText.match(/assert\.equal\(firstPartyLinearRigidRotorFixtureSha256, '([a-f0-9]{64})'\)/u)?.[1];
  const sourceBytePin = siteBuilderText.match(/assert\.equal\(firstPartyLinearRigidRotorFixtureBytes\.length, (\d+)\)/u)?.[1];
  assert.ok(sourceHashPin, 'build retains an exact source-only rotor fixture hash pin');
  assert.ok(sourceBytePin, 'build retains an exact source-only rotor fixture byte pin');
  assert.equal(sha256, sourceHashPin);
  assert.equal(fixtureBytes.length, Number(sourceBytePin));
});

test('inactive prototype executable families are excluded by the exact reviewed copy inventory', () => {
  const inventoryBody = siteBuilderText.match(/const HELD_SOURCE_PROTOTYPE_FILES = Object\.freeze\(\[([\s\S]*?)\n\]\);/u)?.[1];
  assert.ok(inventoryBody, 'site builder declares an explicit prototype exclusion list');
  const excludedPaths = Array.from(inventoryBody.matchAll(/'([^']+)'/gu), match => match[1]);
  assert.deepEqual(excludedPaths, [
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
  assert.equal(excludedPaths.length, 14);
  for (const relative of excludedPaths) assert.equal(existsSync(new URL(`../dataviewer/${relative}`, import.meta.url)), true);
  assert.match(siteBuilderText, /heldSourcePrototypeSet\.has\(relativePosix\)/u,
    'the explicit exclusions are applied to the recursive publication copy');
});

test('published catalogue distinguishes twenty-one candidate routes, deferred candidates, and archived history', () => {
  assert.equal(catalogue.schema, 1);
  assert.equal(catalogue.candidates.length, 30);
  const ids = catalogue.candidates.map(candidate => candidate.id);
  assert.equal(new Set(ids).size, 30);
  const implemented = catalogue.candidates.filter(candidate => candidate.implementationStatus === 'implemented');
  assert.deepEqual(publicSolverList().map(entry => entry.id).sort(), implemented.map(candidate => candidate.id).sort(),
    'runnable registry and catalogue must contain the same twenty-one candidate routes');
  assert.deepEqual(implemented.map(candidate => candidate.id), [
    'openchemlib-mmff94', 'lammps-lj-pair', 'qft-rhf-sto3g', 'nmajs-gnm', 'openmm-lj-pair', 'webgpu-q-cpu-h2', 'huckel-pi', 'molstar-tmalign', 'first-party-gnm', 'first-party-anm', 'first-party-distance-geometry', 'first-party-proper-superposition', 'first-party-mass-inertia', 'first-party-point-charge-coulomb', 'first-party-debye-point-scattering', 'first-party-pair-distance-histogram', 'first-party-signed-torsion-geometry', 'first-party-morse-bond-graph', 'first-party-graph-automorphism', 'first-party-sphere-union-area', 'first-party-coulomb-matrix-spectrum',
  ]);
  const curatedTotal = solverRegistry.reduce((sum, route) => sum + (route.curatedExamples ?? []).length, 0);
  assert.equal(curatedTotal, 108,
    'Molstar contributes one primary example and the three inactive candidate prototypes remain excluded');
  const rdkitCandidate = catalogue.candidates.find(candidate => candidate.id === 'rdkitjs-structural-descriptors');
  assert.ok(rdkitCandidate);
  assert.equal(rdkitCandidate.implementationStatus, 'skipped');
  assert.match(rdkitCandidate.proofStatus, /run 189.*selected license member missing.*four checked alternate member spellings/u);
  assert.match(rdkitCandidate.reason, /quarantined.*exact license notice.*disabled/u);
  assert.equal(getSolver('rdkitjs-structural-descriptors'), null, 'the held candidate has no active registry route');
  for (const id of specExcludedCandidates) {
    const candidate = catalogue.candidates.find(item => item.id === id);
    assert.equal(candidate.implementationStatus, 'skipped');
    assert.equal(candidate.execution, 'local-browser-javascript', 'the retained prototype modality stays truthful');
    assert.match(candidate.reason, /human-reviewed Spec.*FOSS solvers and not custom solvers.*inactive prototype/u);
    assert.equal(getSolver(id), null, `${id} remains absent from the active registry`);
    assert.equal(publicSolverList().some(item => item.id === id), false, `${id} is absent from the public route list`);
  }
  const coulombSpectrum = implemented.find(candidate => candidate.id === 'first-party-coulomb-matrix-spectrum');
  assert.ok(coulombSpectrum);
  assert.match(coulombSpectrum.proofStatus, /Source 905f4bba and run 180 passed packaged and published Chrome plus root-scoped release acceptance on 9 December 2026.*For the exact two-site H2 input.*trace 1.*Frobenius norm 1.*eigenvalues 0 and 1.*two visible atoms.*not molecular energy, force, optimization, unique identity, chirality, or accuracy prediction/u);
  assert.match(coulombSpectrum.reason, /sorted eigenvalue representation.*not a molecular energy.*unique identity.*accuracy prediction/u);
  const coulombSpectrumRoute = getSolver('first-party-coulomb-matrix-spectrum');
  assert.equal(typeof coulombSpectrumRoute.run, 'function');
  assert.deepEqual(Object.keys(coulombSpectrumRoute.inputExample).sort(), ['atomicNumbers', 'coordinatesBohr', 'name', 'siteLabels']);
  assert.equal(coulombSpectrumRoute.curatedExamples.length, 2);
  assert.match(coulombSpectrumRoute.limits.join(' '), /2–24 sites.*atomic numbers 1–18.*±100 bohr.*0\.25 bohr/u);
  assert.match(coulombSpectrumRoute.limits.join(' '), /descriptor units, not energy units/u);
  const openmmRoute = getSolver('openmm-lj-pair');
  assert.equal(implemented.find(candidate => candidate.id === 'openmm-lj-pair').name, 'OpenMM 8.2 LJ, harmonic-bond, and harmonic-angle modes');
  assert.equal(openmmRoute.curatedExamples.length, 12);
  assert.deepEqual(openmmRoute.curatedExamples.slice(4, 8).map(item => item.id), [
    'bond-equilibrium', 'bond-stretched', 'bond-compressed', 'bond-stiffness-doubled',
  ]);
  assert.ok(openmmRoute.curatedExamples.slice(4, 8).every(item => item.input.mode === 'harmonic-bond'));
  assert.match(implemented.find(candidate => candidate.id === 'openmm-lj-pair').reason,
    /three exact input schemas.*generic three-site harmonic angle.*harmonic-angle mode passed normal packaged\/published Chrome checks under controlled-static-v1.*Frozen scalar reference expectations and separate diagnostic force components remain source-enforced.*raw CI replay is absent.*does not parameterize atoms or molecules, infer chemical bonds, minimize geometry, or establish broader molecular accuracy/u);
  assert.deepEqual(openmmRoute.curatedExamples.slice(8).map(item => item.id), [
    'angle-equilibrium-right', 'angle-widened-sixty', 'angle-compressed-sixty', 'angle-stiffness-doubled-sixty',
  ]);
  assert.ok(openmmRoute.curatedExamples.slice(8).every(item => item.input.mode === 'harmonic-angle'));
  assert.match(implemented.find(candidate => candidate.id === 'openmm-lj-pair').proofStatus, /harmonic-angle mode passed normal packaged\/published Chrome checks under controlled-static-v1.*Frozen scalar reference expectations and separate diagnostic force components remain source-enforced.*raw CI replay is absent.*earlier local core capture gap remains.*does not parameterize atoms or molecules or establish broader molecular accuracy/u);
  assert.ok(implemented.every(candidate => candidate.execution.startsWith('local-browser')));
  assert.match(implemented[0].proofStatus, /The existing default MMFF94 route passed a packaged hosted Chrome pilot; bounded conformer-ensemble behavior is proposed and awaits packaged and published browser verification.*MMFF94s and MMFF94s\+ selections have no table accuracy ranking/u);
  assert.match(implemented.find(candidate => candidate.id === 'lammps-lj-pair').proofStatus, /private hosted Chrome run passed analytic two-site energy/iu);
  assert.match(implemented.find(candidate => candidate.id === 'qft-rhf-sto3g').proofStatus, /pinned hosted Chrome RHF\/STO-3G H2 case matched/u);
  const huckel = implemented.find(candidate => candidate.id === 'huckel-pi');
  assert.match(huckel.proofStatus, /First-party closed-shell implementation with frozen cycle and path analytical fixtures/u);
  assert.match(huckel.reason, /first-party closed-shell π-only Hückel model/u);
  assert.match(huckel.reason, /not ab initio, SCF/u);
  const gnm = implemented.find(candidate => candidate.id === 'first-party-gnm');
  assert.match(gnm.reason, /separate original first-party graph technique/u);
  assert.match(gnm.reason, /not an nmaJS modification or fallback/u);
  assert.match(gnm.reason, /relative, uncalibrated graph fluctuations/u);
  assert.match(gnm.reason, /network and matrix techniques share a symmetric eigensolver helper/iu);
  assert.match(gnm.reason, /does not predict B-factors.*atomistic energies.*molecular dynamics/u);
  assert.equal(gnm.primaryLinks.length, 3);
  const gnmRoute = getSolver('first-party-gnm');
  assert.equal(typeof gnmRoute.run, 'function');
  assert.deepEqual(Object.keys(gnmRoute.inputExample).sort(), ['coordinatesAngstrom', 'cutoffAngstrom', 'modeCount', 'name']);
  const anm = implemented.find(candidate => candidate.id === 'first-party-anm');
  assert.match(anm.reason, /separate original first-party ANM technique/u);
  assert.match(anm.reason, /network and matrix techniques share a symmetric eigensolver helper/iu);
  assert.match(anm.reason, /arbitrary model spring-scale units.*relative, uncalibrated fluctuation traces/u);
  assert.match(anm.proofStatus, /normal hosted Chrome release checks the frozen analytical tetrahedron spectrum and relative fluctuation traces/u);
  assert.equal(anm.primaryLinks.length, 3);
  const anmRoute = getSolver('first-party-anm');
  assert.equal(typeof anmRoute.run, 'function');
  assert.deepEqual(Object.keys(anmRoute.inputExample).sort(), ['coordinatesAngstrom', 'cutoffAngstrom', 'modeCount', 'name', 'springScale']);
  const distance = implemented.find(candidate => candidate.id === 'first-party-distance-geometry');
  assert.match(distance.reason, /original first-party classical multidimensional scaling technique/u);
  assert.match(distance.reason, /no atom identity, chemical bonds, energy, missing distances, chirality/u);
  assert.match(distance.reason, /network and matrix techniques share the symmetric eigensolver helper/iu);
  const distanceRoute = getSolver('first-party-distance-geometry');
  assert.equal(typeof distanceRoute.run, 'function');
  assert.deepEqual(Object.keys(distanceRoute.inputExample).sort(), ['name', 'siteLabels', 'squaredDistancesAngstrom2']);
  const superposition = implemented.find(candidate => candidate.id === 'first-party-proper-superposition');
  assert.match(superposition.proofStatus, /frozen exact analytic references.*Chrome verification remains required/u);
  assert.match(superposition.reason, /fixed scale 1/u);
  assert.match(superposition.reason, /does not infer atom matching, bonds, molecular energy/u);
  assert.ok(superposition.primaryLinks.some(link => link.url === 'https://doi.org/10.1364/JOSAA.4.000629'));
  const superpositionRoute = getSolver('first-party-proper-superposition');
  assert.equal(typeof superpositionRoute.run, 'function');
  assert.deepEqual(Object.keys(superpositionRoute.inputExample).sort(), ['name', 'siteLabels', 'sourceCoordinatesAngstrom', 'targetCoordinatesAngstrom']);
  assert.equal(superpositionRoute.curatedExamples.length, 8);
  assert.deepEqual(superpositionRoute.curatedExamples.slice(0, 4).map(item => item.id), ['tetra-proper-rotation-translation','tetra-scale-fixed-at-one','anisotropic-tetra-reflection-proper-only','planar-noncollinear-triangle']);
  assert.deepEqual(superpositionRoute.curatedExamples.slice(4).map(item => item.id), weightedReference.cases.map(item => item.id));
  for (const [index, item] of weightedReference.cases.entries()) {
    assert.deepEqual(superpositionRoute.curatedExamples[index + 4].input, item.input);
    assert.deepEqual(Object.keys(item.input).sort(), ['name','relativeWeights','siteLabels','sourceCoordinatesAngstrom','targetCoordinatesAngstrom']);
    assert.equal(item.input.relativeWeights.length, item.input.siteLabels.length);
    assert.ok(item.input.relativeWeights.every(value => Number.isFinite(value) && value >= 1e-4 && value <= 1e4));
  }
  assert.deepEqual(Object.keys(superpositionRoute.inputExample).sort(), ['name','siteLabels','sourceCoordinatesAngstrom','targetCoordinatesAngstrom']);
  assert.match(superposition.reason, /optional dense relativeWeights.*dimensionless caller priorities.*weighted RMSD/u);
  assert.match(superposition.proofStatus, /relative-weight extension.*four frozen analytic cases.*own packaged and published-origin Chrome checks/u);
  assert.match(superposition.proofStatus, /Chrome verification remains required before this route is accepted/u);
  assert.doesNotMatch(superposition.proofStatus, /Chrome (?:pilot|verification) passed/u);
  const massInertia = implemented.find(candidate => candidate.id === 'first-party-mass-inertia');
  assert.match(massInertia.reason, /Original first-party point-mass center-of-mass, inertia-tensor/u);
  assert.match(massInertia.reason, /does not infer atom identity, chemistry, bonds, energy, motion/u);
  assert.match(massInertia.proofStatus, /six frozen analytic fixtures/u);
  assert.match(massInertia.proofStatus, /Chrome verification is required before acceptance/u);
  const massInertiaRoute = getSolver('first-party-mass-inertia');
  assert.equal(typeof massInertiaRoute.run, 'function');
  assert.deepEqual(Object.keys(massInertiaRoute.inputExample).sort(), ['coordinatesAngstrom', 'massesDalton', 'name', 'siteLabels']);
  assert.equal(massInertiaRoute.curatedExamples.length, 6);
  const pointCharge = implemented.find(candidate => candidate.id === 'first-party-point-charge-coulomb');
  assert.match(pointCharge.reason, /original first-party static point-charge calculation/u);
  assert.match(pointCharge.reason, /no physical molecular energy or accuracy claim/u);
  assert.match(pointCharge.proofStatus, /four frozen rational analytical cases/u);
  assert.match(pointCharge.proofStatus, /Four additional frozen query-probe references require the normal hosted checks/u);
  assert.ok(pointCharge.primaryLinks.some(link => link.url === 'https://openstax.org/books/university-physics-volume-2/pages/5-3-coulombs-law'));
  assert.ok(pointCharge.primaryLinks.some(link => link.url === 'https://openstax.org/books/university-physics-volume-2/pages/7-1-electric-potential-energy'));
  const pointChargeRoute = getSolver('first-party-point-charge-coulomb');
  assert.equal(typeof pointChargeRoute.run, 'function');
  assert.deepEqual(Object.keys(pointChargeRoute.inputExample).sort(), ['chargesReduced', 'coordinatesReduced', 'name', 'siteLabels']);
  assert.equal(pointChargeRoute.curatedExamples.length, 8);
  assert.deepEqual(pointChargeRoute.curatedExamples.slice(4).map(item => item.id), [
    'probe-equal-pair-midpoint-and-off-axis', 'probe-dipole-midpoint-and-equator',
    'probe-oblique-three-dimensional', 'probe-oblique-double-length',
  ]);
  assert.ok(pointChargeRoute.curatedExamples.slice(4).every(item => Object.keys(item.input).length === 6
    && Object.hasOwn(item.input, 'probeCoordinatesReduced') && Object.hasOwn(item.input, 'probeLabels')));
  assert.deepEqual(Object.keys(pointChargeRoute.inputExample).sort(), ['chargesReduced', 'coordinatesReduced', 'name', 'siteLabels']);
  assert.match(pointChargeRoute.limits.join(' '), /source-probe.*probe-probe separation.*0\.001 reduced length/u);
  assert.match(pointChargeRoute.limits.join(' '), /uncharged query points.*do not enter source interactions/u);
  const debye = implemented.find(candidate => candidate.id === 'first-party-debye-point-scattering');
  assert.match(debye.proofStatus, /four frozen interval-rigorous analytical reference cases/u);
  assert.match(debye.reason, /no form-factor, material, solvent, experimental, or molecular-accuracy claim/u);
  assert.ok(debye.primaryLinks.some(link => link.url === 'https://journals.iucr.org/j/issues/2025/04/00/yr5152/index.html'));
  const debyeRoute = getSolver('first-party-debye-point-scattering');
  assert.equal(typeof debyeRoute.run, 'function');
  assert.deepEqual(Object.keys(debyeRoute.inputExample).sort(), ['coordinatesReduced', 'name', 'qValuesReduced', 'siteLabels', 'weightsReduced']);
  assert.equal(debyeRoute.curatedExamples.length, 7);
  assert.deepEqual(debyeRoute.curatedExamples.slice(0, 4).map(item => item.id), [
    'equal_pair_3_4_5', 'signed_pair_zero_forward', 'signed_triangle_3_4_5', 'rotated_scaled_translated_weight_scaled_triangle',
  ]);
  assert.deepEqual(debyeRoute.curatedExamples.slice(4, 6).map(item => item.id), debyeQ.cases.map(item => item.id));
  assert.deepEqual(debyeRoute.curatedExamples.slice(4, 6).map(item => item.input), debyeQ.cases.map(item => item.input));
  assert.equal(debyeRoute.curatedExamples[6].id, 'debye-equal-tetrahedron-decomposition');
  assert.deepEqual(debyeRoute.curatedExamples[6].input, {
    name: 'debye-equal-tetrahedron-decomposition',
    coordinatesReduced: [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]],
    weightsReduced: [1, 1, 1, 1], qValuesReduced: [0, 1.1107207345395915, 1.666081101809387],
    siteLabels: ['A', 'B', 'C', 'D'],
  });
  assert.match(debyeRoute.limits.join(' '), /3\+2Q numeric metrics.*131/u);
  assert.deepEqual(debyeRoute.inputExample, debyeRoute.curatedExamples[0].input);
  assert.match(debye.proofStatus, /browser verification is required before acceptance/u);
  const histogram = implemented.find(candidate => candidate.id === 'first-party-pair-distance-histogram');
  assert.ok(histogram);
  assert.match(histogram.proofStatus, /Chrome verification remains required before route acceptance/u);
  assert.doesNotMatch(histogram.proofStatus, /Chrome (?:pilot|verification) passed/u);
  assert.match(histogram.reason, /raw unweighted pair counts only.*RDF\/g\(r\).*physical PDF/u);
  assert.ok(histogram.primaryLinks.some(link => link.url === 'https://docs.lammps.org/compute_rdf.html'));
  const histogramRoute = getSolver('first-party-pair-distance-histogram');
  assert.equal(typeof histogramRoute.run, 'function');
  assert.deepEqual(Object.keys(histogramRoute.inputExample).sort(), ['binEdgesAngstrom','coordinatesAngstrom','name','siteLabels']);
  assert.deepEqual(histogramRoute.curatedExamples.map(item => item.id), pairHistogramChooserCases.map(item => item.id));
  assert.deepEqual(histogramRoute.curatedExamples.map(item => item.input), pairHistogramChooserCases.map(item => item.input));
  assert.deepEqual(histogramRoute.inputExample, histogramRoute.curatedExamples[0].input);
  assert.match(histogramRoute.limits.join(' '), /2–32 points.*1–32 caller-defined bins/u);
  assert.match(histogramRoute.limits.join(' '), /no epsilon.*roundoff near edges/u);
  const sphereUnion = implemented.find(candidate => candidate.id === 'first-party-sphere-union-area');
  assert.ok(sphereUnion);
  assert.match(sphereUnion.proofStatus, /Source 905f4bba and run 180 passed packaged and published Chrome plus root-scoped release acceptance on 9 December 2026.*Ordinary representative rendering and bounded numeric\/worker checks are qualified; extreme-span and full-range visibility remain unverified.*not physical SASA, a global-error bound, or experimental accuracy/u);
  assert.doesNotMatch(sphereUnion.proofStatus, /Chrome (?:pilot|verification) passed/u);
  assert.match(sphereUnion.reason, /caller-defined expanded spheres.*not a union-surface mesh/u);
  const sphereUnionRoute = getSolver('first-party-sphere-union-area');
  assert.equal(typeof sphereUnionRoute.run, 'function');
  assert.deepEqual(Object.keys(sphereUnionRoute.inputExample).sort(), ['coordinatesAngstrom', 'name', 'siteLabels', 'sphereRadiiAngstrom']);
  assert.deepEqual(sphereUnionRoute.curatedExamples.map(item => item.id), ['disjoint-spheres', 'equal-partial-overlap-x-axis', 'unequal-concentric-containment']);
  assert.equal(sphereUnionRoute.curatedExamples.length, 3);
  assert.match(sphereUnionRoute.limits.join(' '), /1–24.*±1000 Å.*0.05–50 Å.*0–5 Å/u);
  assert.match(sphereUnionRoute.limits.join(' '), /not an exposed union-surface mesh/u);
  const signedTorsion = implemented.find(candidate => candidate.id === 'first-party-signed-torsion-geometry');
  assert.match(signedTorsion.reason, /original first-party geometric signed-dihedral descriptor/u);
  assert.match(signedTorsion.reason, /without inferring atom identity, bonds, energies, forces, chemical chirality, or biological meaning/u);
  assert.match(signedTorsion.proofStatus, /six frozen analytic development cases.*Chrome verification remains required before route acceptance/u);
  const signedTorsionRoute = getSolver('first-party-signed-torsion-geometry');
  assert.equal(typeof signedTorsionRoute.run, 'function');
  assert.deepEqual(Object.keys(signedTorsionRoute.inputExample).sort(), ['coordinatesAngstrom', 'name', 'siteLabels', 'torsions']);
  assert.equal(signedTorsionRoute.curatedExamples.length, 6);
  const morse = implemented.find(candidate => candidate.id === 'first-party-morse-bond-graph');
  assert.equal(morse.execution, 'local-browser-javascript');
  assert.match(morse.proofStatus, /four frozen analytic development reference cases.*Chrome verification is required before route acceptance/u);
  assert.doesNotMatch(morse.proofStatus, /Chrome (?:pilot|verification) passed/u);
  assert.match(morse.reason, /original first-party static Morse bond graph model/u);
  assert.match(morse.reason, /does not infer atoms.*connectivity.*molecular accuracy/u);
  assert.equal(morse.primaryLinks.some(item => item.url === 'https://docs.lammps.org/bond_morse.html'), true);
  const morseRoute = getSolver('first-party-morse-bond-graph');
  assert.equal(typeof morseRoute.run, 'function');
  assert.deepEqual(Object.keys(morseRoute.inputExample).sort(), [
    'bonds', 'coordinatesAngstrom', 'dissociationEnergyKjMol', 'equilibriumDistanceAngstrom',
    'name', 'rangeInverseAngstrom', 'siteLabels',
  ]);
  assert.equal(morseRoute.curatedExamples.length, 4);
  assert.equal(morseRoute.curatedExamples[3].id, 'morse-three-four-five-triangle');
  assert.deepEqual(morseRoute.inputExample, morseRoute.curatedExamples[3].input);
  const graphCandidate = implemented.find(candidate => candidate.id === 'first-party-graph-automorphism');
  assert.ok(graphCandidate);
  assert.deepEqual(graphCandidate.primaryLinks, [{ label: 'Crystal Developer README · graph automorphism model scope', url: 'https://github.com/wowo515151/crystal-developer/blob/main/dataviewer/solvers/README.md#first-party-class-preserving-graph-automorphisms' }]);
  assert.match(graphCandidate.reason, /original first-party finite descriptor.*class-preserving automorphisms.*caller-supplied simple undirected graph/u);
  assert.match(graphCandidate.reason, /does not infer atom identity.*point-group symmetry.*molecular accuracy/u);
  assert.match(graphCandidate.proofStatus, /four frozen exact finite references.*Chrome verification is required before route acceptance/u);
  assert.doesNotMatch(graphCandidate.proofStatus, /Chrome (?:pilot|verification) passed/u);
  const graphRoute = getSolver('first-party-graph-automorphism');
  assert.equal(typeof graphRoute.run, 'function');
  assert.deepEqual(Object.keys(graphRoute.inputExample).sort(), ['coordinatesAngstrom','edges','name','siteLabels','vertexClasses']);
  assert.equal(graphRoute.curatedExamples.length, 4);
  assert.deepEqual(graphRoute.curatedExamples.map(item => item.id), ['path3-uncolored','triangle-uncolored','cycle4-uncolored','cycle4-alternating-classes']);
  assert.equal(graphRoute.inputExample.name, 'cycle4-uncolored');
  const webgpu = implemented.find(candidate => candidate.id === 'webgpu-q-cpu-h2');
  assert.ok(webgpu.primaryLinks.some(link => link.url === 'https://webgpu-q.vercel.app/'));
  assert.ok(webgpu.primaryLinks.some(link => link.url === 'https://github.com/abgnydn/webgpu-q'));
  assert.equal(webgpu.history.previousCandidate.id, 'webgpu-q');
  assert.match(webgpu.reason, /general webgpu-q entry was a broader route deferral/u);
  assert.ok(catalogue.scope.includes('Thirty current candidate entries have primary-source or root-reviewed method evidence'));
  assert.ok(catalogue.scope.includes('Twenty-one routes are included in this integration candidate registry'));
  assert.ok(catalogue.scope.includes('seven upstream FOSS engines and fourteen previously qualified first-party techniques'));
  const molstar = getSolver('molstar-tmalign');
  assert.ok(molstar, 'the candidate upstream FOSS route is separate from legacy first-party alignment');
  assert.equal(molstar.curatedExamples.length, 1);
  assert.equal(molstar.curatedExamples[0].id, '1crn-ca-rigid-z90-translation');
  assert.equal(molstar.curatedExamples[0].input.referenceCoordinatesAngstrom.length, 46);
  assert.equal(molstar.curatedExamples[0].input.movingCoordinatesAngstrom.length, 46);
  assert.equal(molstar.evidence.length, 2);
  assert.match(molstar.limits.join(' '), /sequenceIdentity is omitted because no sequences are submitted/u);
  assert.ok(getSolver('first-party-proper-superposition'), 'existing custom rigid superposition remains its separate legacy route');
  assert.ok(catalogue.scope.includes('Candidate entries are not distinct external libraries'));
  assert.ok(catalogue.scope.includes('Upstream browser capability is not project integration or independent scientific qualification'));
  assert.equal(catalogue.archivedCandidates.length, 7);
  const archivedAlphaFold = catalogue.archivedCandidates[0];
  assert.equal(archivedAlphaFold.id, 'alphafold3-server');
  assert.equal(archivedAlphaFold.archivedAtUTC.slice(0, 10), '2026-12-06');
  assert.match(archivedAlphaFold.archivedReason, /no verified automation or authorized integration path/u);
  assert.match(archivedAlphaFold.reason, /Strict output-use conditions and the absence of a supported public client API/u);
  assert.match(archivedAlphaFold.proofStatus, /Official remote-service documentation only/u);
  assert.ok(archivedAlphaFold.primaryLinks.some(link => link.url.includes('alphafold-server-your-gateway-to-alphafold-3')));
  assert.equal(catalogue.candidates.some(candidate => candidate.id === 'alphafold3-server'), false);
  const archivedTera = catalogue.archivedCandidates.find(candidate => candidate.id === 'terachem-cloud-tws');
  assert.ok(archivedTera);
  assert.equal(archivedTera.name, 'TeraChem Cloud via TWS');
  assert.equal(archivedTera.reason, 'The commercial remote GPU interface has no established public API/CORS contract; terms and user-input handling need review.');
  assert.deepEqual(archivedTera.primaryLinks, [{ label: 'TWS guide', url: 'https://tws.dev.mtzlab.com/guide.html' }]);
  assert.match(archivedTera.archivedReason, /reprioritization/u);
  assert.equal(catalogue.candidates.some(candidate => candidate.id === 'terachem-cloud-tws'), false);
  const archivedGamess = catalogue.archivedCandidates.find(candidate => candidate.id === 'chemcompute-gamess');
  assert.ok(archivedGamess);
  assert.equal(archivedGamess.name, 'GAMESS via ChemCompute');
  assert.ok(archivedGamess.primaryLinks.some(link => link.url === 'https://chemcompute.org/gamess'));
  assert.match(archivedGamess.archivedReason, /No supported automation API or project authorization/u);
  assert.match(archivedGamess.archivedAtUTC, /^2026-12-07T00:13:37Z$/u);
  assert.equal(catalogue.candidates.some(candidate => candidate.id === 'chemcompute-gamess'), false);
  const archivedPsi4 = catalogue.archivedCandidates.find(candidate => candidate.id === 'chemcompute-psi4');
  assert.equal(archivedPsi4.name, 'Psi4 via ChemCompute');
  assert.equal(archivedPsi4.reason, 'The page documents browser job submission, but no public request schema or authorized integration path is established.');
  assert.ok(archivedPsi4.primaryLinks.some(link => link.url === 'https://chemcompute.org/psi4'));
  assert.match(archivedPsi4.archivedAtUTC, /^2026-12-07T\d{2}:\d{2}:\d{2}Z$/u);
  assert.match(archivedPsi4.archivedReason, /No supported automation API or project authorization/u);
  assert.equal(catalogue.candidates.some(candidate => candidate.id === 'chemcompute-psi4'), false);
  const archivedPySCF = catalogue.archivedCandidates.find(candidate => candidate.id === 'chemcompute-pyscf');
  assert.ok(archivedPySCF);
  assert.equal(archivedPySCF.name, 'PySCF via ChemCompute');
  assert.equal(archivedPySCF.reason, 'The browser service supports remote PySCF jobs, but external API access, service terms, quotas, and outputs remain unverified.');
  assert.deepEqual(archivedPySCF.primaryLinks, [{ label: 'ChemCompute PySCF job page', url: 'https://chemcompute.org/pyscf' }]);
  assert.match(archivedPySCF.archivedAtUTC, /^2026-12-07T\d{2}:\d{2}:\d{2}Z$/u);
  assert.match(archivedPySCF.archivedReason, /catalogue reprioritization.*original remote-service assessment.*service was not accessed/u);
  assert.equal(catalogue.candidates.some(candidate => candidate.id === 'chemcompute-pyscf'), false);
  assert.ok(solverIndexHtml.indexOf('<details id="archived-research-candidates">')
    > solverIndexHtml.indexOf('</details>', solverIndexHtml.indexOf('<details id="research-catalogue-details">')),
  'archived history should be displayed outside the current candidate list');
  assert.match(solverIndexHtml, /id="archived-research-candidate-list"/u);
  assert.match(readFileSync(new URL('../dataviewer/solvers/app.mjs', import.meta.url), 'utf8'), /archivedCandidates\.map\(candidate =>/u);
  assert.equal(catalogue.archivedCandidates.filter(candidate => candidate.implementationStatus === 'skipped').length, 7,
    'archive retains the full original candidate record separately');
  assert.equal(catalogue.candidates.filter(candidate => candidate.implementationStatus === 'research-only').length, 0);
  assert.ok(catalogue.candidates.some(candidate => candidate.implementationStatus === 'skipped'));
  assert.equal(catalogue.candidates.filter(candidate => candidate.implementationStatus === 'skipped').length, 9);
  assert.deepEqual(catalogue.candidates.filter(candidate => candidate.implementationStatus === 'skipped').map(candidate => candidate.id), [
    'iqcp', 'gansu-lite', 'occ-gfn2-xtb',
    'gromacs-visual-dynamics', 'jsmol-jmol-mmff94', 'rdkitjs-structural-descriptors',
    'first-party-linear-rigid-rotor', 'first-party-cell-reciprocal-plane-geometry', 'first-party-fractional-phase-sum',
  ], 'all unarchived current scientific deferrals remain present, including the license-held RDKit candidate');
  const skippedCandidates = catalogue.candidates.filter(candidate => candidate.implementationStatus === 'skipped');
  const skippedLocalBrowserCandidates = skippedCandidates.filter(candidate => candidate.execution === 'local-browser');
  assert.deepEqual(skippedLocalBrowserCandidates.map(candidate => candidate.id), ['rdkitjs-structural-descriptors'],
    'only the license-held RDKit candidate uses the exact local-browser execution modality while skipped');
  assert.equal(rdkitCandidate.execution, 'local-browser');
  assert.equal(rdkitCandidate.implementationStatus, 'skipped');
  assert.match(rdkitCandidate.reason, /quarantined.*exact license notice.*package redistribution, route activation, and browser scoring remain disabled/u);
  assert.ok(skippedCandidates.filter(candidate => candidate.id !== 'rdkitjs-structural-descriptors')
    .every(candidate => candidate.execution !== 'local-browser'), 'other skipped candidates do not inherit the exact RDKit-only exception');
  const archivedDebyeCandidate = catalogue.archivedCandidates.find(candidate => candidate.id === 'alphafold2-gnps-browser');
  assert.equal(archivedDebyeCandidate.name, 'AlphaFold2 WebGPU/WASM (GNPS app)');
  assert.equal(archivedDebyeCandidate.archivedAtUTC, '2026-12-07T06:55:03Z');
  assert.equal(archivedDebyeCandidate.execution, 'mixed-local-and-remote');
  assert.equal(archivedDebyeCandidate.implementationStatus, 'skipped');
  assert.equal(archivedDebyeCandidate.proofStatus, 'Upstream browser documentation only; not independently run here.');
  assert.deepEqual(archivedDebyeCandidate.primaryLinks, [{ label: 'GNPS Protein Fold app', url: 'https://apps.gnps2.org/protein_fold' }]);
  assert.match(archivedDebyeCandidate.archivedReason, /original first-party Debye point-scattering technique.*optional remote MSA transfer.*no app, service, model, or source was accessed/u);
  assert.match(archivedDebyeCandidate.reason, /model-weight rights, large resource requirements/u);
});

test('catalogue references only bounded HTTPS primary links and excludes private project paths', () => {
  for (const candidate of [...catalogue.candidates, ...catalogue.archivedCandidates]) {
    assert.ok(candidate.name && candidate.domain && candidate.reason && candidate.proofStatus);
    assert.ok(Array.isArray(candidate.primaryLinks) && candidate.primaryLinks.length > 0);
    for (const link of candidate.primaryLinks) {
      assert.equal(new URL(link.url).protocol, 'https:');
      assert.ok(link.label);
    }
  }
  assert.doesNotMatch(catalogueText, /management\\|C:\\Users|\.runtime|\.source|file:\/\//iu);
});
